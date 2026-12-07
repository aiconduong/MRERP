// Port of crm_domain/test_cpqc_trace_status.py (TraceStatusTests, setUp/job from test_campaigns.CampaignTests).
// Drives /cpqc/trace/ (cpqc.TraceView) and /cpqc/refresh/ (employee_cpqc.EmployeeRefreshView), which call
// cpqc_trace_status.source_status / refresh_permission.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { MetaClient } from './reader_client.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
// Integration: runs once the not-yet-ported dependencies exist (TODO-PORT).
const READY = has('./cpqc.ts') && has('./employee_cpqc.ts')

const NOW = new Date('2026-12-15T05:00:00Z')

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe.skipIf(!READY)('TraceStatusTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, other_team: string, me: string, second: string
  let connection: any, account: any
  let day: string
  let tick = 0

  beforeEach(async () => {
    const { TraceView } = await import('./cpqc.js')
    const { EmployeeRefreshView } = await import('./employee_cpqc.js')
    const register = (app: App) => {
      app.mount('/api/v1/crm/cpqc/trace/', TraceView)
      app.mount('/api/v1/crm/cpqc/refresh/', EmployeeRefreshView)
    }
    t = await crmTestApp([register])
    t.rt.now = () => NOW
    // CampaignTests.setUp
    ctx = context('leader')
    team = ctx['teams'][0]['uuid']; other_team = ctx['teams'][1]['uuid']
    ctx['teams'] = ctx['teams'].slice(0, 1)
    me = ctx['employee_uuid']; second = randomUUID()
    ctx['employees'].push({ uuid: second, code: 'LINHTX', name: 'Linh', team_uuid: team })
    ctx['performance_employees'] = structuredClone(ctx['employees'])
    t.config.transport = async (url, init) => { t.erp.calls.push({ url, ...init }); return { status: 200, body: structuredClone(ctx) } }
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: 'a'.repeat(64) })
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    day = new Date(NOW.getTime() - 3 * 86_400_000).toISOString().slice(0, 10)
    tick = 0
  })
  afterEach(() => { vi.restoreAllMocks() })

  const job = (overrides: Record<string, unknown> = {}) => t.run(() => create('CampaignReset', {
    account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day, currency: 'USD', timezone: account.timezone, ...overrides,
  }))

  /** timezone.now() at each call: later calls are later. */
  const fetchedAt = () => new Date(NOW.getTime() - 60_000 + (tick++) * 1000)
  const iso = (d: Date) => d.toISOString().replace('Z', '+00:00').replace('.000+', '+')

  async function set_source(spend = '0', publish = true) {
    const at = fetchedAt()
    const j = await job({ status: 'complete', fetched_at: at })
    await t.run(() => create('CampaignDay', { reset_id: j.uuid, campaign_id: '1', name: 'LINHTX Book', date: day, spend, employee_uuid: second, team_uuid: team }))
    if (publish) {
      const found = (await t.db.query('SELECT id FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2', [account.uuid, day])).rows[0]
      if (found) await t.db.query('UPDATE crm_domain_campaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, j.uuid])
      else await t.run(() => create('CampaignCoverage', { account_id: account.uuid, date: day, reset_id: j.uuid }))
    }
    return { ...j, fetched_at: at }
  }

  const trace = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ team, employee: second, date: day, ...extra })
    return t.request('GET', `/api/v1/crm/cpqc/trace/?${q}`)
  }

  it('test_zero_published_source_counts_without_positive_campaign', async () => {
    const j = await set_source()
    const response = await trace()
    expect(response.status).toBe(200)
    expect(response.json['rows']).toEqual([])
    expect(response.json['source_status']).toEqual({ scope: 'known_employee_accounts', expected: 1, published: 1, last_fetched_at: iso(j.fetched_at) })
  })

  it('test_unpublished_attempt_not_counted_or_used_as_last_fetch', async () => {
    const old = await set_source()
    await set_source('0', false)
    expect((await trace()).json['source_status']['last_fetched_at']).toBe(iso(old.fetched_at))
    await t.db.query('DELETE FROM crm_domain_campaigncoverage')
    expect((await trace()).json['source_status']['published']).toBe(0)
    expect((await trace()).json['source_status']['last_fetched_at']).toBeNull()
  })

  it('test_overlay_uses_correct_employee_and_zero_result', async () => {
    const old = await set_source('5')
    const fresh = await set_source('0', false)
    await t.run(() => create('EmployeeCampaignCoverage', { account_id: account.uuid, date: day, employee_uuid: me, reset_id: fresh.uuid }))
    expect((await trace()).json['source_status']['last_fetched_at']).toBe(iso(old.fetched_at))
    await t.run(() => create('EmployeeCampaignCoverage', { account_id: account.uuid, date: day, employee_uuid: second, reset_id: fresh.uuid }))
    expect((await trace()).json['source_status']['last_fetched_at']).toBe(iso(fresh.fetched_at))
  })

  it('test_day_account_and_team_scope', async () => {
    await set_source()
    const next = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
    expect((await trace({ date: next })).json['source_status']['published']).toBe(0)
    const other = await t.run(() => create('CampaignConnection', { team_uuid: other_team }))
    const foreign = await t.run(() => create('CampaignAccount', { connection_id: other.uuid, account_id: 'act_456' }))
    expect((await trace({ account: String(foreign.uuid) })).status).toBe(403)
    expect((await trace({ team: other_team })).status).toBe(403)
    expect((await trace({ employee: randomUUID() })).status).toBe(403)
    expect((await trace({ account: String(account.uuid) })).json['source_status']['expected']).toBe(1)
    expect((await trace({ page: '2' })).json['source_status']).toEqual((await trace()).json['source_status'])
  })

  it('test_capability_reason_and_read_only_roles', async () => {
    await set_source()
    for (const role of ['ceo', 'leader']) {
      Object.assign(ctx, { role, team_read_access: true, write_teams: ctx['teams'] })
      expect((await trace()).json['can_refresh']).toBe(true)
    }
    ctx['write_teams'] = []
    expect((await trace()).json['can_refresh']).toBe(false)
    expect((await trace()).json['refresh_unavailable_reason']).toContain('quyền xem')
    for (const role of ['viewer', 'ads', 'accountant']) {
      ctx['role'] = role
      expect((await trace()).json['can_refresh']).toBe(false)
      expect((await t.request('POST', '/api/v1/crm/cpqc/refresh/', { team, employee: second, date: day })).status).toBe(403)
    }
    ctx['role'] = 'ceo'; ctx['write_teams'] = ctx['teams']
    expect((await trace({ date: '2020-01-01' })).json['can_refresh']).toBe(false)
  })

  it('test_invalid_identity_denied_before_provenance', async () => {
    t.config.transport = async () => ({ status: 403, body: { code: 'authentication_failed', detail: 'inactive' } })
    const response = await trace()
    expect([401, 403]).toContain(response.status)
    expect(response.json).not.toHaveProperty('source_status')
  })
})
