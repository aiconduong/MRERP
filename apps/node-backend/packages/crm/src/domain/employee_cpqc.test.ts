// Port of crm_domain/test_employee_cpqc.py (EmployeeCpqcTests, EmployeeRefreshConcurrencyTests).
// setUp/job/ready mirror test_campaigns.CampaignTests (see test_campaigns.test.ts campaignFixture).
// patch('crm_domain.campaign_collection.collect_campaigns'/'dispatch') -> spies on campaign_collection._patch;
// override_settings(CRM_REPORT_CACHE_ENABLED=True) -> t.config.CRM_REPORT_CACHE_ENABLED.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { MetaClient } from './facebook_client.js'
import { create } from './models.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

const hooks = vi.hoisted(() => ({ automation: null as null | ((employee: unknown, team: unknown) => Promise<any>) }))
vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))
vi.mock('./automation_context.js', () => ({ automation_context: (e: unknown, t: unknown) => hooks.automation!(e, t) }))
// patch('crm_domain.employee_cpqc.scoped_rows', side_effect=...): cpqc.converted imports employee_cpqc dynamically.
const reads = vi.hoisted(() => ({ fail: null as Error | null }))
vi.mock('./employee_cpqc.js', async importOriginal => {
  const orig: any = await importOriginal()
  return { ...orig, scoped_rows: async (...args: any[]) => { if (reads.fail) throw reads.fail; return orig.scoped_rows(...args) } }
})

const { EmployeeRefreshView, publish_employee_collection, known_account_ids, overlays, scoped_rows } = await import('./employee_cpqc.js')

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const READY = has('./campaigns.ts') && has('./campaign_collection.ts')

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')
const addDay = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe.skipIf(!READY)('EmployeeCpqcTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, other_team: string, me: string, second: string, day: string
  let connection: any, account: any
  let session: 'ok' | 'permission' | 'authentication' = 'ok'
  let enqueued: string[]

  beforeEach(async () => {
    const { CollectionActionView, CollectionsView } = await import('./campaign_collection.js')
    const { CostDetailsView } = await import('./campaign_costs.js')
    const { ReportsView } = await import('./views.js')
    const register = (app: App) => {
      app.mount('/api/v1/crm/cpqc/refresh/', EmployeeRefreshView)
      app.mount('/api/v1/crm/campaigns/collections/', CollectionsView)
      app.mount('/api/v1/crm/campaigns/collections/<uuid:uuid>/action/', CollectionActionView)
      app.mount('/api/v1/crm/campaigns/cost-details/', CostDetailsView)
      app.mount('/api/v1/crm/reports/', ReportsView)
    }
    t = await crmTestApp([register])
    let tick = 0
    t.rt.now = () => new Date(BASE + tick++) // a clock that moves forward like the real one
    enqueued = []
    t.rt.enqueue = (task: string) => { enqueued.push(task) }
    ctx = context('leader')
    team = ctx['teams'][0]['uuid']; other_team = ctx['teams'][1]['uuid']
    ctx['teams'] = ctx['teams'].slice(0, 1)
    me = ctx['employee_uuid']; second = randomUUID()
    ctx['employees'].push({ uuid: second, code: 'LINHTX', name: 'Linh', team_uuid: team })
    ctx['performance_employees'] = structuredClone(ctx['employees'])
    session = 'ok'
    t.config.transport = async () => session === 'permission' ? { status: 403, body: { code: 'permission_denied', detail: 'inactive' } }
      : session === 'authentication' ? { status: 401, body: { code: 'authentication_failed', detail: 'locked' } }
        : { status: 200, body: structuredClone(ctx) }
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 } as any)
    hooks.automation = async () => structuredClone(ctx)
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'Shared QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    day = addDay(new Date(BASE).toISOString().slice(0, 10), -3)
  })
  afterEach(() => { vi.restoreAllMocks() })

  const job = (over: Record<string, any> = {}) => t.run(() => create('CampaignReset', {
    account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day, currency: 'USD', timezone: account.timezone, ...over,
  }))
  const ready = ({ names = null as string[] | null, spend = '12.345678' } = {}) => {
    const list = names ?? ['NV001 - VIT - Book', 'LINHTX_TEST_Book', 'UNKNOWN - private']
    return job({ status: 'ready', fetched_at: t.rt.now!(),
      payload: { catalog: list.map((name, i) => ({ id: String(i + 1), name, status: 'ACTIVE' })), spend: Object.fromEntries(list.map((_, i) => [`${i + 1}:${day}`, spend])) } })
  }
  const publish_ready = async (j: any) => {
    const { publish_ready: publish } = await import('./campaigns.js')
    return t.run(() => publish(j, ctx, { batch_source_revision: '' }))
  }
  async function base() {
    const j = await ready({ spend: '10' })
    await publish_ready(j)
    await t.run(() => create('CpqcPolicy', { team_uuid: team, actor_uuid: me, date_from: day, date_to: day, committed_at: t.rt.now!(), inventory_complete: true,
      rules: { mode: 'all_recognized', campaigns: [], accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }] } }))
    return j
  }
  async function target(spend = '20') {
    const j = await ready({ spend })
    const batch = await t.run(() => create('CampaignCollection', { connection_id: connection.uuid, actor_uuid: me, revision: 1, date_from: day, date_to: day,
      selective: true, telemetry: { kind: 'employee_day', employee: second } }))
    await t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: account.uuid, date_from: day, date_to: day, job_id: j.uuid }))
    return [batch, j]
  }
  async function paused_full(lease = false) {
    const j = await ready({ spend: '12' })
    const batch = await t.run(() => create('CampaignCollection', { connection_id: connection.uuid, actor_uuid: me, revision: 1, date_from: day, date_to: day,
      status: 'paused', lease_until: lease ? new Date(BASE + 60_000) : null }))
    await t.run(() => create('CampaignCollectionItem', { collection_id: batch.uuid, account_id: account.uuid, date_from: day, date_to: day, job_id: j.uuid }))
    return [batch, j]
  }
  const request_refresh = (kw: Record<string, unknown> = {}) => t.request('POST', '/api/v1/crm/cpqc/refresh/', { team, employee: second, date: day, ...kw })
  const amounts = async () => {
    const { converted } = await import('./cpqc.js')
    return (await t.run(() => converted(team, day, day, ctx['employees'], { include_unassigned: true })))[0]
  }
  const row = async (table: string, uuid: string) => (await t.db.query(`SELECT * FROM crm_domain_${table} WHERE uuid = $1`, [uuid])).rows[0]
  const count = async (sql: string, params: unknown[] = []) => (await t.db.query(sql, params)).rows.length

  it('test_request_deduplicates_and_has_no_payload', async () => {
    await base()
    const one = await request_refresh(), two = await request_refresh()
    expect(one.status, JSON.stringify(one.json)).toBe(202)
    expect(one.json['uuid']).toBe(two.json['uuid'])
    expect(await count('SELECT 1 FROM crm_domain_campaigncollection')).toBe(1)
    expect(JSON.stringify(one.json)).not.toContain('payload')
    expect((await t.db.query('SELECT date_from FROM crm_domain_campaigncollectionitem')).rows[0].date_from).toBe(day)
  })

  it('test_roles_outside_scope_and_invalid_session', async () => {
    for (const role of ['ads', 'accountant', 'staff']) {
      ctx['role'] = role
      // Python patches identity.fetch_context, so 'staff' skips the bridge role list and reaches the view check.
      const has = Set.prototype.has
      const spy = vi.spyOn(Set.prototype, 'has').mockImplementation(function (this: Set<unknown>, v: unknown) {
        return (v === 'staff' && has.call(this, 'ceo') && has.call(this, 'viewer')) || has.call(this, v)
      })
      try { expect((await request_refresh()).status).toBe(403) } finally { spy.mockRestore() }
    }
    ctx['role'] = 'leader'
    expect((await request_refresh({ team: other_team })).status).toBe(403)
    expect((await request_refresh({ employee: randomUUID() })).status).toBe(403)
    for (const s of ['permission', 'authentication'] as const) {
      session = s
      expect([401, 403]).toContain((await request_refresh()).status)
    }
  })

  it('test_background_rechecks_permission_and_pause', async () => {
    await base(); const [batch] = await target()
    hooks.automation = async () => { throw new Error('revoked') }
    await t.run(() => publish_employee_collection(batch.uuid))
    expect(await count('SELECT 1 FROM crm_domain_employeecampaigncoverage')).toBe(0)
    expect((await row('campaigncollection', batch.uuid)).status).toBe('blocked')
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'paused' WHERE uuid = $1`, [batch.uuid])
    hooks.automation = async () => structuredClone(ctx)
    await t.run(() => publish_employee_collection(batch.uuid))
    expect(await count('SELECT 1 FROM crm_domain_employeecampaigncoverage')).toBe(0)
  })

  it('test_closed_month_and_conflicting_request_are_rejected', async () => {
    expect((await request_refresh({ date: '2020-01-01' })).status).toBe(400)
    await base(); const one = await request_refresh()
    expect(one.status).toBe(202)
    const waiting = await request_refresh({ employee: me })
    expect(waiting.status).toBe(202)
    expect(waiting.json['status']).toBe('waiting')
  })

  it('test_paused_batch_allows_reload_preserves_checkpoint_and_deduplicates', async () => {
    await base(); const [paused, old] = await paused_full()
    const original = structuredClone(old.payload)
    const one = await request_refresh(), two = await request_refresh()
    expect(one.status, JSON.stringify(one.json)).toBe(202)
    expect(one.json['uuid']).toBe(two.json['uuid'])
    const oldNow = await row('campaignreset', old.uuid), pausedNow = await row('campaigncollection', paused.uuid)
    expect(oldNow.payload).toEqual(original)
    expect(oldNow.status).toBe('ready'); expect(pausedNow.status).toBe('paused')
    const current = await t.request('GET', '/api/v1/crm/campaigns/collections/?' + new URLSearchParams({ team, from: day, to: day }))
    expect(current.json['collection']['uuid']).toBe(one.json['uuid'])
    const response = await t.request('POST', `/api/v1/crm/campaigns/collections/${paused.uuid}/action/`, { action: 'resume' })
    expect(response.status).toBe(409)
  })

  it('test_known_mode_excludes_new_account_and_reports_known_scope', async () => {
    await base()
    const fresh = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_1', name: 'New', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const response = await request_refresh({ mode: 'known' })
    expect(response.json['expected']).toBe(1)
    const items = (await t.db.query('SELECT * FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [response.json['uuid']])).rows
    expect(items.find((i: any) => i.account_id === account.uuid).priority).toBe(0)
    expect(items.some((i: any) => i.account_id === fresh.uuid)).toBe(false)
    expect(response.json['remaining']).toBe(1)
    expect(response.json['known_only']).toBe(true)
    expect(response.json['reconciled']).toBe(false)
  })

  it('test_waiting_request_promotes_and_paused_waiting_stays_paused', async () => {
    const { dispatch_collections } = await import('./campaign_collection.js')
    await base()
    const first = await request_refresh()
    const next = await request_refresh({ employee: me })
    expect(next.json['status']).toBe('waiting')
    await t.run(() => dispatch_collections())
    expect((await row('campaigncollection', next.json['uuid'])).status).toBe('waiting')
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1`, [first.json['uuid']])
    await t.run(() => dispatch_collections())
    expect((await row('campaigncollection', next.json['uuid'])).status).toBe('collecting')
    const response = await t.request('POST', `/api/v1/crm/campaigns/collections/${next.json['uuid']}/action/`, { action: 'pause' })
    expect(response.status).toBe(200)
    await t.run(() => dispatch_collections())
    expect((await row('campaigncollection', next.json['uuid'])).status).toBe('paused')
  })

  it('test_no_known_source_never_falls_back_to_all_accounts', async () => {
    const response = await request_refresh()
    expect(response.status).toBe(409)
    expect(response.json['code']).toBe('no_known_sources')
    expect(enqueued).toEqual([]) // dispatch.assert_not_called()
    expect(await count('SELECT 1 FROM crm_domain_campaigncollection')).toBe(0)
  })

  it('test_legacy_run_is_retired_without_losing_published_money', async () => {
    await base(); const before = await amounts(); const [legacy, j] = await target()
    await t.db.query(`UPDATE crm_domain_campaigncollection SET telemetry = telemetry || '{"shared_scope": true}'::jsonb WHERE uuid = $1`, [legacy.uuid])
    const payload = structuredClone(j.payload)
    const response = await request_refresh()
    expect(response.status, JSON.stringify(response.json)).toBe(202)
    expect((await row('campaigncollection', legacy.uuid)).status).toBe('cancelled')
    const jobNow = await row('campaignreset', j.uuid)
    expect(jobNow.status).toBe('failed')
    expect(jobNow.payload).toEqual(payload)
    expect(await amounts()).toEqual(before)
    expect(response.json['uuid']).not.toBe(legacy.uuid)
  })

  it('test_background_discovery_adds_source_to_next_reload', async () => {
    await base()
    const fresh = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_999', name: 'Discovered', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const discovered = await ready({ names: ['LINHTX - new source'] })
    await t.db.query('UPDATE crm_domain_campaignreset SET account_id = $2 WHERE uuid = $1', [discovered.uuid, fresh.uuid])
    await publish_ready({ ...discovered, account_id: fresh.uuid })
    const response = await request_refresh()
    expect(response.json['expected']).toBe(2)
    await t.db.query('UPDATE crm_domain_campaignaccount SET available = false WHERE uuid = $1', [fresh.uuid])
    const { accounts_in_scope } = await import('./campaigns.js')
    const known = new Set(await t.run(() => known_account_ids(team, second)))
    expect((await t.run(() => accounts_in_scope(ctx, team))).filter((a: any) => known.has(a.uuid)).length).toBe(1)
  })

  it('test_background_yields_and_resumes_with_its_checkpoint', async () => {
    const { dispatch_collections } = await import('./campaign_collection.js')
    await base(); const [background, j] = await paused_full()
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'collecting' WHERE uuid = $1`, [background.uuid])
    const original = structuredClone(j.payload)
    const response = await request_refresh()
    expect(response.json['status']).toBe('collecting')
    let bg = await row('campaigncollection', background.uuid)
    expect(bg.status).toBe('paused')
    expect(bg.telemetry['resume_after_employee_reload']).toBe(true)
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1`, [response.json['uuid']])
    await t.run(() => dispatch_collections())
    bg = await row('campaigncollection', background.uuid)
    expect(bg.status).toBe('collecting')
    expect((await row('campaignreset', j.uuid)).payload).toEqual(original)
  })

  it('test_blocked_background_does_not_block_known_reload_or_lose_error', async () => {
    const { dispatch_collections } = await import('./campaign_collection.js')
    await base(); const [background] = await paused_full()
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'blocked', error_code = 'permission' WHERE uuid = $1`, [background.uuid])
    const response = await request_refresh()
    expect(response.json['status']).toBe('collecting')
    expect((await row('campaigncollection', background.uuid)).status).toBe('paused')
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete' WHERE uuid = $1`, [response.json['uuid']])
    await t.run(() => dispatch_collections())
    const bg = await row('campaigncollection', background.uuid)
    expect(bg.status).toBe('blocked')
    expect(bg.error_code).toBe('permission')
  })

  // Not in the Python suite: overlays/scoped_rows on published rows (the reference selection of
  // test_optimized_rows_equal_reference_selection without an employee overlay).
  it('scoped_rows returns the covered snapshot rows, nonzero only on request', async () => {
    const j = await base()
    const covers = (await t.db.query('SELECT * FROM crm_domain_campaigncoverage')).rows
    const extra = await t.run(() => overlays([account], day, day, covers))
    expect(extra).toEqual([])
    const rows = await t.run(() => scoped_rows(covers, extra, day, day))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r: any) => r.reset_id === j.uuid && r.reset.uuid === j.uuid)).toBe(true)
    expect(rows.map((r: any) => r.spend.toString())).toContain('10.000000')
    expect((await t.run(() => scoped_rows(covers, extra, day, day, { nonzero: true }))).length).toBe(rows.filter((r: any) => !r.spend.isZero()).length)
  })

  const cell = (employee: string) => `${employee}|${day}`
  const cost = async (employee = second) => PyDecimal.of(String((await amounts()).get(cell(employee))['ad_cost']))
  const reconcile = async (batch: any) => {
    const { reconcile_and_publish } = await import('./selective_sync.js')
    const fresh = await row('campaigncollection', batch.uuid)
    return t.run(() => reconcile_and_publish(fresh, ctx))
  }
  const money = async () => {
    const { money_check } = await import('./selective_sync.js')
    return t.run(() => money_check(team, day, day, ctx))
  }
  const info_of = async (uuid: string) => {
    const { info } = await import('./campaign_collection.js')
    return t.run(async () => info(await row('campaigncollection', uuid)))
  }
  const setStatus = (uuid: string, status: string) => t.db.query('UPDATE crm_domain_campaigncollection SET status = $2 WHERE uuid = $1', [uuid, status])
  const savePayload = (j: any) => t.db.query('UPDATE crm_domain_campaignreset SET payload = $2::jsonb WHERE uuid = $1', [j.uuid, JSON.stringify(j.payload)])
  const converted_ = async (include_traces = true) => {
    const { converted } = await import('./cpqc.js')
    return t.run(() => converted(team, day, day, ctx['employees'], { include_traces }))
  }

  it('test_only_target_changes_and_source_trace_remains_true', async () => {
    const old = await base(); const before = await amounts(); const [batch, job] = await target()
    await reconcile(batch)
    const after = await amounts()
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: old.uuid }])
    expect((await t.db.query('SELECT reset_id FROM crm_domain_employeecampaigncoverage')).rows).toEqual([{ reset_id: job.uuid }])
    expect(PyDecimal.of(String(after.get(cell(second))['ad_cost'])).eq(PyDecimal.of(20).mul(26250))).toBe(true)
    for (const [key, value] of before) if (!key.startsWith(second + '|')) expect(after.get(key)['ad_cost']).toEqual(value['ad_cost'])
    const { converted } = await import('./cpqc.js')
    const traces = (await t.run(() => converted(team, day, day, ctx['employees'])))[3]
    expect(traces.get(cell(second))![0]['snapshot']).toBe(String(job.uuid))
    expect((await money())['difference']).toBe('0.000000')
    await reconcile(batch)
    expect(await amounts()).toEqual(after)
  })

  it('test_full_newer_snapshot_supersedes_overlay', async () => {
    await base(); const [batch] = await target(); await reconcile(batch)
    await setStatus(batch.uuid, 'complete')
    const full = await ready({ spend: '30' }); await publish_ready(full)
    expect((await cost()).eq(PyDecimal.of(30).mul(26250))).toBe(true)
  })

  it('test_new_campaign_and_zero_replace_not_add', async () => {
    await base(); const [batch, job] = await target('0')
    job.payload['catalog'].push({ id: '9', name: 'LINHTX - new', status: 'ACTIVE' })
    job.payload['spend'][`9:${day}`] = '7'; await savePayload(job)
    await reconcile(batch)
    expect((await cost()).eq(PyDecimal.of(7).mul(26250))).toBe(true)
  })

  it('test_corrupt_source_rolls_back_and_does_not_emit', async () => {
    await base(); const before = await amounts()
    const events = await count('SELECT 1 FROM crm_domain_reportpublication')
    const [batch, job] = await target()
    job.payload['spend'][`999:${day}`] = '20'; await savePayload(job)
    await expect(reconcile(batch)).rejects.toThrow()
    expect(await amounts()).toEqual(before)
    expect(await count('SELECT 1 FROM crm_domain_employeecampaigncoverage')).toBe(0)
    expect(await count('SELECT 1 FROM crm_domain_reportpublication')).toBe(events)
  })

  it('test_background_completes_with_fresh_context', async () => {
    await base(); const [batch] = await target()
    await t.run(() => publish_employee_collection(batch.uuid))
    expect((await row('campaigncollection', batch.uuid)).status).toBe('complete')
  })

  it('test_legacy_missing_mode_does_not_discover_unknown_accounts', async () => {
    await base(); const [batch] = await target(); await reconcile(batch)
    await t.db.query(`UPDATE crm_domain_campaigncollection SET status = 'complete', created_at = $2 WHERE uuid = $1`, [batch.uuid, new Date(t.rt.now!().getTime() - 120_000)])
    await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_999', name: 'New source', currency: 'USD', timezone: 'Asia/Ho_Chi_Minh' }))
    const response = await request_refresh({ mode: 'missing' })
    expect(response.status, JSON.stringify(response.json)).toBe(202)
    const ids = (await t.db.query('SELECT account_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [response.json['uuid']])).rows.map((r: any) => r.account_id)
    expect(new Set(ids)).toEqual(new Set([account.uuid]))
    expect(response.json['expected']).toBe(1)
    expect(response.json['reconciled']).toBe(false)
  })

  it('test_resuming_old_snapshot_does_not_replace_new_employee_money', async () => {
    await base(); const [paused, old] = await paused_full()
    await t.db.query(`UPDATE crm_domain_campaignreset SET status = 'held' WHERE uuid = $1`, [old.uuid])
    const [tgt] = await target('20'); await reconcile(tgt)
    await setStatus(tgt.uuid, 'complete')
    const { _patch } = await import('./campaign_collection.js')
    vi.spyOn(_patch, 'dispatch').mockResolvedValue(undefined)
    const response = await t.request('POST', `/api/v1/crm/campaigns/collections/${paused.uuid}/action/`, { action: 'resume' })
    expect(response.status, JSON.stringify(response.json)).toBe(200)
    const oldNow = await row('campaignreset', old.uuid)
    expect(oldNow.status).toBe('ready')
    await publish_ready(oldNow)
    expect((await cost()).eq(PyDecimal.of(20).mul(26250))).toBe(true)
  })

  it('test_shared_refresh_publishes_all_rows_without_employee_overlay', async () => {
    await base(); const [batch, job] = await target('20')
    await t.db.query(`UPDATE crm_domain_campaigncollection SET telemetry = telemetry || $2::jsonb WHERE uuid = $1`,
      [batch.uuid, JSON.stringify({ shared_scope: true, scope_accounts: [String(account.uuid)] })])
    await reconcile(batch)
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: job.uuid }])
    expect(await count('SELECT 1 FROM crm_domain_employeecampaigncoverage')).toBe(0)
    const check = await money()
    expect(check['status']).toBe('matched')
    expect(PyDecimal.of(String(check['source'])).eq(PyDecimal.of(60).mul(26250))).toBe(true)
    expect(PyDecimal.of(String(check['unassigned'])).eq(PyDecimal.of(20).mul(26250))).toBe(true)
    await t.run(() => publish_employee_collection(batch.uuid))
    expect((await info_of(batch.uuid))['reconciled']).toBe(true)
    await t.db.query('UPDATE crm_domain_campaignconnection SET revision = revision + 1 WHERE uuid = $1', [connection.uuid])
    const after = await info_of(batch.uuid)
    expect(after['scope_changed']).toBe(true)
    expect(after['reconciled']).toBe(false)
  })

  it('test_reload_publishes_only_target_and_retains_other_sources_on_failure', async () => {
    await base(); const original = await amounts()
    const other = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_999', name: 'Other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const prior = await ready({ names: ['LINHTX - other'], spend: '3' })
    await t.db.query('UPDATE crm_domain_campaignreset SET account_id = $2 WHERE uuid = $1', [prior.uuid, other.uuid])
    await publish_ready({ ...prior, account_id: other.uuid })
    const before = await amounts()
    const response = await request_refresh()
    const uuid = response.json['uuid']
    expect(await count('SELECT 1 FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [uuid])).toBe(2)
    const fresh = await ready({ spend: '20' })
    await t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $3 WHERE collection_id = $1 AND account_id = $2', [uuid, account.uuid, fresh.uuid])
    const failed = await t.run(() => create('CampaignReset', { account_id: other.uuid, status: 'failed', revision: 1, actor_uuid: me, date_from: day, date_to: day,
      currency: 'USD', timezone: other.timezone, error_code: 'timeout' }))
    await t.db.query('UPDATE crm_domain_campaigncollectionitem SET job_id = $3 WHERE collection_id = $1 AND account_id = $2', [uuid, other.uuid, failed.uuid])
    await t.run(() => publish_employee_collection(uuid))
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage WHERE account_id = $1', [other.uuid])).rows).toEqual([{ reset_id: prior.uuid }])
    expect((await cost(me)).eq(PyDecimal.of(String(original.get(cell(me))['ad_cost'])))).toBe(true)
    const spend = (await t.db.query('SELECT spend FROM crm_domain_campaignday WHERE reset_id = $1 AND employee_uuid = $2', [fresh.uuid, second])).rows
    expect(spend.length).toBe(1)
    expect(PyDecimal.of(String(spend[0].spend)).eq('20')).toBe(true)
    expect(await amounts()).not.toEqual(before)
    const got = await info_of(uuid)
    expect(got['checked']).toBe(1)
    expect(got['reconciled']).toBe(false)
  })

  it('test_aggregate_cache_reuses_only_same_publication', async () => {
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    await base()
    const before = await converted_(false)
    reads.fail = new Error('cached')
    try { expect(await converted_(false)).toEqual(before) } finally { reads.fail = null }
    const [batch] = await target('22.089')
    await reconcile(batch)
    const after = await converted_(false)
    expect(before[2]).not.toBe(after[2])
    expect(PyDecimal.of(String(after[0].get(cell(second))['ad_cost'])).eq(PyDecimal.of('22.089').mul(26250))).toBe(true)
    const get = t.rt.cache!.get
    t.rt.cache!.get = (async () => { throw new Error('ConnectionError') }) as any
    try { expect(await converted_(false)).toEqual(after) } finally { t.rt.cache!.get = get }
  })

  it('test_compressed_trace_cache_preserves_decimal_and_invalidates', async () => {
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    await base()
    const before = await converted_()
    expect(before[3].size).toBeGreaterThan(0)
    reads.fail = new Error('cache missed')
    try { expect(await converted_()).toEqual(before) } finally { reads.fail = null }
    const [batch] = await target('22.089')
    await reconcile(batch)
    const after = await converted_()
    expect(before[2]).not.toBe(after[2])
    expect(PyDecimal.of(String(after[0].get(cell(second))['ad_cost'])).eq(PyDecimal.of('22.089').mul(PyDecimal.of('26250')))).toBe(true)
    const get = t.rt.cache!.get
    t.rt.cache!.get = (async () => 'invalid-compressed-cache') as any
    try { expect(await converted_()).toEqual(after) } finally { t.rt.cache!.get = get }
  })

  it('test_optimized_rows_equal_reference_selection', async () => {
    await base()
    const [batch] = await target('22.089')
    await reconcile(batch)
    const covers = (await t.db.query('SELECT * FROM crm_domain_campaigncoverage')).rows
    const extra = await t.run(() => overlays([account], day, day, covers))
    const baseMap = new Map(covers.map((c: any) => [`${c.account_id}|${c.date}`, c]))
    const overlay = new Map(extra.map((c: any) => [`${c.account_id}|${c.date}|${c.employee_uuid}`, c]))
    const ids = [...new Set([...covers, ...extra].map((c: any) => c.reset_id))]
    const all = (await t.db.query(`SELECT d.*, r.account_id AS reset_account FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
      WHERE d.reset_id = ANY($1::uuid[])`, [ids])).rows
    const expected = all.filter((r: any) => {
      const selected = overlay.get(`${r.reset_account}|${r.date}|${r.employee_uuid}`) ?? baseMap.get(`${r.reset_account}|${r.date}`)
      return selected && selected.reset_id === r.reset_id
    })
    const fields = ['reset_id', 'campaign_id', 'date', 'employee_uuid', 'spend', 'website_leads', 'basis']
    const str = (v: any) => v === null || v === undefined ? 'None' : String(v)
    const project = (rows: any[]) => rows.map(r => fields.map(f => f === 'spend' ? PyDecimal.of(String(r[f])).toString() : str(r[f])).join('\u0001')).sort()
    expect(project(await t.run(() => scoped_rows(covers, extra, day, day)))).toEqual(project(expected))
    expect(project(await t.run(() => scoped_rows(covers, extra, day, day, { nonzero: true }))))
      .toEqual(project(expected.filter((r: any) => !PyDecimal.of(String(r.spend)).isZero())))
  })

  it('test_target_waits_for_paused_worker_then_reads_despite_parked_ready_snapshot', async () => {
    const { step, _patch } = await import('./campaign_collection.js')
    const b = await base()
    await t.db.query('UPDATE crm_domain_campaignreset SET fetched_at = $2 WHERE uuid = $1', [b.uuid, new Date(t.rt.now!().getTime() - 3600_000)])
    const [paused, old] = await paused_full(true)
    const response = await request_refresh(); expect(response.status, JSON.stringify(response.json)).toBe(202)
    const uuid = response.json['uuid']
    const collect = vi.spyOn(_patch, 'collect_campaigns').mockResolvedValue(undefined)
    await t.run(async () => step(await row('campaigncollection', uuid)))
    expect(collect).not.toHaveBeenCalled()
    await t.db.query('UPDATE crm_domain_campaigncollection SET lease_until = NULL WHERE uuid = $1', [paused.uuid])
    await t.run(async () => step(await row('campaigncollection', uuid)))
    expect(collect).toHaveBeenCalledTimes(1)
    expect((await row('campaignreset', old.uuid)).status).toBe('held')
    const item = (await t.db.query('SELECT job_id FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [uuid])).rows
    expect(item.length).toBe(1)
    expect(item[0].job_id).not.toBeNull()
    expect(item[0].job_id).not.toBe(old.uuid)
  })

  it('test_reuse_fresh_shared_snapshot_and_reject_stale_or_changed_revision', async () => {
    const { step, _patch } = await import('./campaign_collection.js')
    const { reusable_snapshot } = await import('./employee_cpqc.js')
    const old = await base()
    const response = await request_refresh()
    const uuid = response.json['uuid']
    const batch = () => row('campaigncollection', uuid)
    expect(await t.run(async () => reusable_snapshot(await batch(), account, day))).toBeNull()
    await t.db.query('UPDATE crm_domain_campaignreset SET fetched_at = $2 WHERE uuid = $1', [old.uuid, t.rt.now!()])
    const collect = vi.spyOn(_patch, 'collect_campaigns').mockResolvedValue(undefined)
    expect(await t.run(async () => step(await batch()))).toBe(true)
    expect(collect).not.toHaveBeenCalled()
    const item = (await t.db.query('SELECT job_id, evidence FROM crm_domain_campaigncollectionitem WHERE collection_id = $1', [uuid])).rows
    expect(item.length).toBe(1)
    expect(item[0].job_id).toBe(old.uuid)
    expect(item[0].evidence['reused']).toBe(true)
    await t.db.query('UPDATE crm_domain_campaignreset SET fetched_at = $2 WHERE uuid = $1', [old.uuid, new Date(t.rt.now!().getTime() - 31 * 60_000)])
    expect(await t.run(async () => reusable_snapshot(await batch(), account, day))).toBeNull()
    await t.db.query(`UPDATE crm_domain_campaignreset SET fetched_at = $2, source_revision = 'changed' WHERE uuid = $1`, [old.uuid, t.rt.now!()])
    expect(await t.run(async () => reusable_snapshot(await batch(), account, day))).toBeNull()
  })

  it('test_retire_legacy_command_is_dry_run_and_idempotent', async () => {
    const { handle } = await import('./management/commands/retire_legacy_employee_refreshes.js')
    const { stringIO } = await import('../../../core/src/extra/crm-webcake-a-command.js')
    const old = await base()
    const before = await amounts()
    const [legacy, job] = await target()
    const output = stringIO()
    await t.run(() => handle({ stdout: output }))
    expect((await row('campaigncollection', legacy.uuid)).status).toBe('collecting')
    await t.run(() => handle({ apply: true, stdout: output }))
    expect((await row('campaigncollection', legacy.uuid)).status).toBe('cancelled')
    const jobNow = await row('campaignreset', job.uuid)
    expect(jobNow.status).toBe('failed')
    expect(Object.keys(jobNow.payload ?? {}).length).toBeGreaterThan(0)
    await t.run(() => handle({ apply: true, stdout: output }))
    expect(output.getvalue().endsWith('Retired: 0\n')).toBe(true)
    expect(await amounts()).toEqual(before)
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: old.uuid }])
  })

  it('test_ledger_default_period_includes_newer_overlay_day', async () => {
    if (day.endsWith('-01')) return // Needs a previous day in the same month
    const old = await base()
    const previous = addDay(day, -1)
    await t.db.query('UPDATE crm_domain_campaigncoverage SET date = $2 WHERE reset_id = $1', [old.uuid, previous])
    await t.db.query('UPDATE crm_domain_campaignday SET date = $2 WHERE reset_id = $1', [old.uuid, previous])
    const [batch, job] = await target('20')
    await reconcile(batch)
    const response = await t.request('GET', '/api/v1/crm/campaigns/cost-details/?' + new URLSearchParams({ team, employee: second }))
    expect(response.status, JSON.stringify(response.json)).toBe(200)
    expect(response.json['to']).toBe(day)
    expect(new Set((response.json['results'] as any[]).flatMap(r => r['snapshots']))).toContain(String(job.uuid))
  })

  it('test_statistics_cache_invalidates_on_employee_publication', async () => {
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    await base()
    const query = '/api/v1/crm/reports/?' + new URLSearchParams({ team, from: day, to: day, report_source: 'facebook_sheet' })
    const before = await t.request('GET', query)
    expect(before.status, JSON.stringify(before.json)).toBe(200)
    const [batch] = await target('20')
    await reconcile(batch)
    const after = await t.request('GET', query)
    expect(after.status, JSON.stringify(after.json)).toBe(200)
    expect(PyDecimal.of(String(after.json['metrics']['ad_cost'])).sub(PyDecimal.of(String(before.json['metrics']['ad_cost']))).eq('262500')).toBe(true)
    expect(before.json['source_signature']).not.toBe(after.json['source_signature'])
  })

  it('test_cost_ledger_uses_same_overlay_and_rejects_old_signature', async () => {
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    await base()
    const url = (extra: Record<string, string> = {}) => '/api/v1/crm/campaigns/cost-details/?' + new URLSearchParams({ team, from: day, to: day, employee: second, ...extra })
    const before = await t.request('GET', url())
    expect(before.status, JSON.stringify(before.json)).toBe(200)
    const [batch, job] = await target('22.089')
    await reconcile(batch)
    const after = await t.request('GET', url())
    expect(after.status, JSON.stringify(after.json)).toBe(200)
    const expected = await cost()
    expect(PyDecimal.of(String(after.json['totals']['cpqc'])).eq(expected)).toBe(true)
    expect(PyDecimal.of(String(after.json['totals']['spend']['USD'])).eq('22.089')).toBe(true)
    expect(before.json['source_signature']).not.toBe(after.json['source_signature'])
    expect((await t.request('GET', url({ row: before.json['results'][0]['key'], signature: before.json['source_signature'] }))).status).toBe(409)
    const r = after.json['results'][0]
    const detail = await t.request('GET', url({ row: r['key'], signature: after.json['source_signature'] }))
    expect(new Set((detail.json['results'] as any[]).map(x => x['snapshot']))).toEqual(new Set([String(job.uuid)]))
  })
})

describe('EmployeeRefreshConcurrencyTests', () => {
  // Two threads on PostgreSQL row locks; PGlite is a single connection.
  it.skip('test_simultaneous_requests_create_one_collection', () => {})
})
