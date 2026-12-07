// Port of crm_domain/test_campaign_identity.py (SourceIdentityTests). The CampaignTests fixture is copied from
// test_campaigns.test.ts (importing a test file would run its tests twice).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { CampaignReportView, ConnectionsView, PublishView, ResetProgressView, ResetView, ResetsView, recognizable } from './campaigns.js'
import { source_references } from './campaign_identity.js'
import { ValueError, restore_missing } from './campaign_identity_repair.js'
import { MetaClient } from './facebook_client.js'
import { create } from './models.js'

vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')

function register(app: App) {
  app.mount('/api/v1/crm/campaigns/connections/', ConnectionsView)
  app.mount('/api/v1/crm/campaigns/resets/', ResetsView)
  app.mount('/api/v1/crm/campaigns/reset-progress/', ResetProgressView)
  app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/', ResetView)
  app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/publish/', PublishView)
  app.mount('/api/v1/crm/campaigns/report/', CampaignReportView)
}

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

const addDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

/** CampaignTests.setUp + helpers (job, ready, publish, report), shared with test_campaign_identity.test.ts by copy. */
async function campaignFixture() {
  const t = await crmTestApp([register])
  // A clock that moves forward like the real one (rows are ordered by created_at).
  let tick = 0
  t.rt.now = () => new Date(BASE + tick++)
  const ctx = context('leader')
  const f: any = { t, ctx }
  f.team = ctx['teams'][0]['uuid']
  f.other_team = ctx['teams'][1]['uuid']
  ctx['teams'] = ctx['teams'].slice(0, 1)
  f.me = ctx['employee_uuid']
  f.second = randomUUID()
  ctx['employees'].push({ uuid: f.second, code: 'LINHTX', name: 'Linh', team_uuid: f.team })
  ctx['performance_employees'] = structuredClone(ctx['employees'])
  f.revoked = false
  t.config.transport = async (url, init) => {
    t.erp.calls.push({ url, ...init })
    return f.revoked ? { status: 403, body: { code: 'authentication_failed', detail: 'revoked' } } : { status: 200, body: structuredClone(ctx) }
  }
  vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 })
  f.connection = await t.run(() => create('CampaignConnection', { team_uuid: f.team }))
  f.account = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  f.day = addDay(new Date(BASE).toISOString().slice(0, 10), -3)
  f.job = (over: Record<string, any> = {}) => t.run(() => create('CampaignReset', {
    account_id: f.account.uuid, revision: 1, actor_uuid: f.me, date_from: f.day, date_to: f.day, currency: 'USD', timezone: f.account.timezone, ...over,
  }))
  f.ready = async ({ names = null as string[] | null, spend = '12.345678', day = null as string | null } = {}) => {
    const d = day ?? f.day
    const list = names ?? ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
    return f.job({
      status: 'ready', fetched_at: t.rt.now!(), date_from: d, date_to: d,
      payload: { catalog: list.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(list.map((_, i) => [`${i + 1}:${d}`, spend])) },
    })
  }
  f.publish = (job: any) => t.request('POST', `/api/v1/crm/campaigns/resets/${job.uuid}/publish/`, {})
  f.report = (extra: Record<string, string> = {}) => t.request('GET', '/api/v1/crm/campaigns/report/?' + new URLSearchParams({ team: f.team, from: f.day, to: f.day, ...extra }))
  f.count = async (table: string) => Number((await t.db.query(`SELECT count(*)::int AS n FROM crm_domain_${table}`)).rows[0].n)
  f.reset = async (uuid: string) => (await t.db.query('SELECT * FROM crm_domain_campaignreset WHERE uuid = $1', [uuid])).rows[0]
  return f
}

afterEach(() => { vi.restoreAllMocks() })

describe('SourceIdentityTests', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => { f = await campaignFixture(); t = f.t })

  const rename = () => {
    for (const employee of [...f.ctx['employees'], ...f.ctx['performance_employees']]) {
      if (employee['uuid'] === f.second) employee['code'] = 'MRE016'
    }
  }

  const seed_old_binding = async () => {
    const old = await f.ready({ names: ['LINHTX - sample'] })
    expect((await f.publish(old)).status).toBe(200)
    rename()
    return old
  }

  it('test_code_change_and_new_campaign_keep_same_uuid', async () => {
    await seed_old_binding()
    const fresh = await f.ready({ names: ['LINHTX - sample', 'LINHTX - new'] })
    expect((await f.publish(fresh)).status).toBe(200)
    const rows = (await t.db.query('SELECT employee_uuid FROM crm_domain_campaignday WHERE reset_id = $1 ORDER BY id', [fresh.uuid])).rows
    expect(rows.map((r: any) => r.employee_uuid)).toEqual([f.second, f.second])
    const refs = await t.run(() => source_references(f.ctx['performance_employees']))
    expect(recognizable('LINHTX2 - unknown', refs)).toBeNull()
    expect(recognizable('Linh - guessed', refs)).toBeNull()
  })

  it('test_alias_does_not_expose_out_of_scope_or_ambiguous_owner', async () => {
    await seed_old_binding()
    const refs = f.ctx['performance_employees']
    expect(recognizable('LINHTX - x', await t.run(() => source_references(refs.filter((e: any) => e['uuid'] !== f.second))))).toBeNull()
    const moved = structuredClone(refs)
    moved.at(-1)['team_uuid'] = f.other_team
    expect(recognizable('LINHTX - x', await t.run(() => source_references(moved)))).toBeNull()
    const first = (await t.db.query('SELECT history FROM crm_domain_campaignrecognition ORDER BY id LIMIT 1')).rows[0]
    const entry = structuredClone(first.history[0])
    entry['employee_uuid'] = randomUUID()
    await t.run(() => create('CampaignRecognition', { account_id: 'other', campaign_id: 'conflict', history: [entry] }))
    expect(recognizable('LINHTX - x', await t.run(() => source_references(refs)))).toBeNull()
  })

  it('test_explicit_current_code_wins_over_retired_alias', async () => {
    await seed_old_binding()
    const refs = structuredClone(f.ctx['performance_employees'])
    refs[0]['code'] = 'LINHTX'
    expect(recognizable('LINHTX - x', await t.run(() => source_references(refs)))!['uuid']).toBe(f.me)
  })

  it('test_repair_is_previewable_immutable_and_idempotent', async () => {
    const old = await seed_old_binding()
    // Reproduce an old snapshot with missing binding after the ERP code change.
    const row = (await t.db.query('SELECT * FROM crm_domain_campaignday WHERE reset_id = $1', [old.uuid])).rows
    expect(row.length).toBe(1)
    await t.db.query(`UPDATE crm_domain_campaignday SET employee_uuid = NULL, team_uuid = NULL, employee_code = '', employee_name = '' WHERE id = $1`, [row[0].id])
    const original = (await t.db.query('SELECT * FROM crm_domain_campaignday WHERE id = $1', [row[0].id])).rows[0]
    const args = [f.team, f.day, f.day, f.ctx['performance_employees'], f.me] as const
    expect((await t.run(() => restore_missing(...args))).rows).toBe(1)
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: old.uuid }])
    expect((await t.run(() => restore_missing(...args, { apply: true }))).rows).toBe(1)
    const cover = (await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows
    expect(cover.length).toBe(1)
    const replacement = await f.reset(cover[0].reset_id)
    expect(replacement.uuid).not.toBe(old.uuid)
    expect(replacement.fetched_at).toBe((await f.reset(old.uuid)).fetched_at)
    const fixed = (await t.db.query('SELECT * FROM crm_domain_campaignday WHERE reset_id = $1', [replacement.uuid])).rows
    expect(fixed.length).toBe(1)
    expect(String(fixed[0].employee_uuid)).toBe(f.second)
    expect(fixed[0].spend).toBe(original.spend)
    expect((await t.db.query('SELECT * FROM crm_domain_campaignday WHERE id = $1', [row[0].id])).rows[0]).toEqual(original)
    expect((await t.db.query('SELECT 1 FROM crm_domain_audit WHERE object_uuid = $1', [replacement.uuid])).rows.length).toBeGreaterThan(0)
    expect((await t.db.query('SELECT 1 FROM crm_domain_reportpublication WHERE key LIKE $1', [`%${replacement.uuid}%`])).rows.length).toBeGreaterThan(0)
    expect((await t.run(() => restore_missing(...args, { apply: true }))).rows).toBe(0)
  })

  it('test_repair_never_overrides_other_owner_or_cross_team', async () => {
    const old = await seed_old_binding()
    await t.db.query('UPDATE crm_domain_campaignday SET employee_uuid = NULL, team_uuid = NULL WHERE reset_id = $1', [old.uuid])
    const recognition = (await t.db.query('SELECT * FROM crm_domain_campaignrecognition')).rows
    expect(recognition.length).toBe(1)
    const history = [...recognition[0].history, { ...recognition[0].history[0], employee_uuid: f.me }]
    await t.db.query('UPDATE crm_domain_campaignrecognition SET history = $2 WHERE id = $1', [recognition[0].id, JSON.stringify(history)])
    expect((await t.run(() => restore_missing(f.team, f.day, f.day, f.ctx['performance_employees'], f.me, { apply: true }))).rows).toBe(0)
    const wrong = structuredClone(f.ctx['performance_employees']); wrong[0]['team_uuid'] = f.other_team
    await expect(t.run(() => restore_missing(f.team, f.day, f.day, wrong, f.me, { apply: true }))).rejects.toBeInstanceOf(ValueError)
  })
})
