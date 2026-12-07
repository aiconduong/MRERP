// Port of crm_domain/test_publication_timestamp.py (PublicationTimestampTests) and
// test_campaign_schedule.CampaignScheduleTests.test_freshness_scope_and_changes (the /reports/freshness/ endpoint).
// Both Python classes reuse CampaignTests.setUp; campaignFixture() below is the same setUp (test_campaigns.test.ts).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { MetaClient } from './facebook_client.js'
import { create } from './models.js'
import { ReportFreshnessView, latest_team_publication } from './report_freshness.js'

// The endpoint reads sales_reconciliation.version, which imports webcake_history (not ported yet): skip until it loads.
const reconciliation = await import('./sales_reconciliation.js').catch(() => null)

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')
const URL_ = '/api/v1/crm/reports/freshness/'

function register(app: App) {
  app.mount(URL_, ReportFreshnessView)
}

function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

const addDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
const ms = (v: any) => (v instanceof Date ? v.getTime() : Date.parse(String(v)))

/** CampaignTests.setUp + job() */
async function campaignFixture() {
  const t = await crmTestApp([register])
  let tick = 0
  t.rt.now = () => new Date(BASE + tick++)
  const ctx = context('leader')
  const f: any = { t, ctx }
  f.team = ctx.teams[0].uuid
  f.other_team = ctx.teams[1].uuid
  ctx.teams = ctx.teams.slice(0, 1)
  f.me = ctx.employee_uuid
  f.second = randomUUID()
  ctx.employees.push({ uuid: f.second, code: 'LINHTX', name: 'Linh', team_uuid: f.team })
  ctx.performance_employees = structuredClone(ctx.employees)
  t.config.transport = async (url, init) => {
    t.erp.calls.push({ url, ...init })
    return { status: 200, body: structuredClone(ctx) }
  }
  vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 } as any)
  f.connection = await t.run(() => create('CampaignConnection', { team_uuid: f.team }))
  f.account = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  f.day = addDay(new Date(BASE).toISOString().slice(0, 10), -3)
  f.job = (over: Record<string, any> = {}) => t.run(() => create('CampaignReset', {
    account_id: f.account.uuid, revision: 1, actor_uuid: f.me, date_from: f.day, date_to: f.day, currency: 'USD', timezone: f.account.timezone, ...over,
  }))
  return f
}

afterEach(() => { vi.restoreAllMocks() })

describe('PublicationTimestampTests', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => { f = await campaignFixture(); t = f.t })

  async function batch(changes: Record<string, any> = {}) {
    const values = {
      connection_id: f.connection.uuid, actor_uuid: f.me, revision: f.connection.revision, source_revision: f.connection.source_revision,
      date_from: f.day, date_to: f.day, status: 'complete', ...changes,
    }
    const b: any = await t.run(() => create('CampaignCollection', values))
    const job: any = await f.job({ status: 'complete' })
    await t.run(() => create('CampaignCollectionItem', { collection_id: b.uuid, account_id: f.account.uuid, date_to: f.day, job_id: job.uuid }))
    return b
  }
  const latest = (stamp: Date | null = null) => t.run(() => latest_team_publication(f.team, [f.day], { last_success_at: stamp }))

  it('test_manual_completion_newer_than_schedule_is_visible', async () => {
    const b = await batch()
    const updated = ms(b.updated_at)
    expect(ms(await latest(new Date(updated - 3_600_000)))).toBe(updated)
    expect(ms(await latest())).toBe(updated)
    const later = new Date(updated + 3_600_000)
    expect(ms(await latest(later))).toBe(later.getTime())
  })

  it('test_ready_or_employee_or_old_revision_does_not_claim_team_success', async () => {
    for (const changes of [{ status: 'ready' }, { telemetry: { kind: 'employee_day' } }, { revision: 99 }, { source_revision: 'old' }, { selective: true },
      { date_from: addDay(f.day, -2), date_to: addDay(f.day, -1) }]) {
      const b = await batch(changes)
      expect(await latest(), JSON.stringify(changes)).toBeNull()
      await t.db.query('DELETE FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [b.uuid])
      await t.db.query('DELETE FROM crm_domain_campaigncollection WHERE uuid = $1', [b.uuid])
    }
  })

  it('test_partial_account_or_incomplete_job_does_not_claim_team_success', async () => {
    const b = await batch()
    const extra: any = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_extra', name: 'Extra', currency: 'USD', timezone: 'Asia/Shanghai' }))
    expect(await latest()).toBeNull()
    await t.db.query('DELETE FROM crm_domain_campaignaccount WHERE uuid = $1', [extra.uuid])
    await t.db.query(`UPDATE crm_domain_campaignreset SET status = 'ready' WHERE uuid = (SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1)`, [b.uuid])
    expect(await latest()).toBeNull()
  })

  it.skipIf(!reconciliation)('test_endpoint_remains_scoped_and_does_not_expose_source_details', async () => {
    const b = await batch()
    const params = { team: f.team, from: f.day, to: f.day }
    const response = await t.request('GET', URL_ + '?' + new URLSearchParams(params))
    expect(response.status, response.text).toBe(200)
    expect(response.json.published_at).not.toBeNull()
    expect(response.text).not.toContain('act_123')
    expect(response.text).not.toContain(String(b.uuid))
    expect((await t.request('GET', URL_ + '?' + new URLSearchParams({ ...params, team: f.other_team }))).status).toBe(403)
  })
})

describe('CampaignScheduleTests (freshness)', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => { f = await campaignFixture(); t = f.t })

  it.skipIf(!reconciliation)('test_freshness_scope_and_changes', async () => {
    const params = { team: f.team, from: f.day, to: f.day }
    const get = (p: Record<string, string>) => t.request('GET', URL_ + '?' + new URLSearchParams(p))
    const a = await get(params)
    expect(a.status, a.text).toBe(200)
    expect(a.json.version).toBe((await get(params)).json.version)
    const job: any = await f.job({ status: 'complete' })
    await t.run(() => create('CampaignCoverage', { account_id: f.account.uuid, date: f.day, reset_id: job.uuid }))
    const b = await get(params)
    expect(a.json.version).not.toBe(b.json.version)
    expect(b.json.data_through).toBe(f.day)
    expect((await get({ ...params, team: f.other_team })).status).toBe(403)
    expect(b.text).not.toContain('act_123')
  })
})
