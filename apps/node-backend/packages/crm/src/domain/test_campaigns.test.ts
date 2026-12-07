// Port of crm_domain/test_campaigns.py (CampaignTests, CampaignConcurrencyTests) and of
// crm_domain/test_combined_reader.py CombinedCollectionTests (collect_campaigns with FACEBOOK_COMBINED_READ).
// patch('crm_domain.campaigns.MetaClient') / patch.object(MetaClient, ...) -> spies on MetaClient.prototype.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { CampaignReportView, ConnectionsView, PublishView, ResetProgressView, ResetView, ResetsView, _hooks, collect_campaigns, expire, recognizable, record_cooldown } from './campaigns.js'
import { MetaClient, MetaError } from './facebook_client.js'
import { create } from './models.js'

vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')

export function register(app: App) {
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
export async function campaignFixture() {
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

describe('CampaignTests', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => { f = await campaignFixture(); t = f.t })

  it('test_exact_prefix_and_no_guess', () => {
    const refs = f.ctx['employees']
    expect(recognizable('  linhTX - VIT - item', refs)!['uuid']).toBe(f.second)
    for (const name of ['LINHTX2 - VIT', 'Linh - VIT', 'item LINHTX', 'LINHTXTEST']) expect(recognizable(name, refs)).toBeNull()
    expect(recognizable('LINHTX - x', [...refs, refs[1]])).toBeNull()
  })

  it('test_progress_resumes_exact_period_revision_and_scopes', async () => {
    const job = await f.ready(); await f.publish(job)
    const url = '/api/v1/crm/campaigns/reset-progress/'
    const query = { team: f.team, from: f.day, to: f.day }
    const get = (q: Record<string, string>) => t.request('GET', url + '?' + new URLSearchParams(q))
    const result = await get(query)
    expect(result.status).toBe(200)
    expect(result.json['accounts'][0]['job']['status']).toBe('complete')
    const since = new Date(t.rt.now!().getTime() + 1000).toISOString().replace('Z', '+00:00')
    expect((await get({ ...query, since })).json['accounts'][0]['job']).toBeNull()
    expect((await get({ ...query, since: 'invalid' })).status).toBe(400)
    expect((await get({ ...query, to: addDay(f.day, 1) })).json['accounts'][0]['job']).toBeNull()
    await t.db.query('UPDATE crm_domain_campaignconnection SET revision = revision + 1 WHERE uuid = $1', [f.connection.uuid])
    const data = (await get(query)).json['accounts'][0]
    expect(data['job']).toBeNull()
    expect(data['covered_days']).toBe(1)
    expect(data['coverage_complete']).toBe(true)
    expect((await get({ ...query, team: f.other_team })).status).toBe(403)
    f.ctx['role'] = 'accountant'
    expect((await get(query)).status).toBe(403)
  })

  it('test_rate_limit_is_persisted_and_blocks_another_account', async () => {
    const job = await f.job({ status: 'failed', error_code: 'rate_limit' })
    const retry = await t.run(() => record_cooldown(job, new MetaError('rate_limit', 900)))
    expect((retry!.getTime() - t.rt.now!().getTime()) / 1000).toBeGreaterThanOrEqual(899)
    const second = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_456', name: 'Other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const queue = vi.fn()
    t.rt.enqueue = queue
    const result = await t.request('POST', '/api/v1/crm/campaigns/resets/', { account_uuid: second.uuid, from: f.day, to: f.day })
    expect(result.status).toBe(429)
    expect(result.json['code']).toBe('rate_limit')
    expect(queue).not.toHaveBeenCalled()
  })

  it('test_ready_payload_survives_quota_wait_but_requires_publish', async () => {
    const job = await f.ready()
    await t.db.query('UPDATE crm_domain_campaignreset SET created_at = $2 WHERE uuid = $1', [job.uuid, new Date(BASE - 30 * 60_000)])
    await t.run(() => expire())
    expect((await f.reset(job.uuid)).status).toBe('ready')
    expect(await f.count('campaigncoverage')).toBe(0)
    const first = await t.run(() => record_cooldown(job, new MetaError('rate_limit')))
    const second = await t.run(() => record_cooldown(job, new MetaError('rate_limit')))
    expect((second!.getTime() - first!.getTime()) / 1000).toBeGreaterThan(119)
    expect('catalog' in (await f.reset(job.uuid)).payload).toBe(true)
  })

  it('test_account_rotation_keeps_shared_source_backoff', async () => {
    for (let i = 0; i < 3; i++) await f.job({ status: 'failed', error_code: 'rate_limit' })
    f.account = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_456', name: 'Other', currency: 'USD', timezone: 'Asia/Shanghai' }))
    const other = await f.job({ status: 'running' })
    const retry = await t.run(() => record_cooldown(other, new MetaError('rate_limit')))
    expect((retry!.getTime() - t.rt.now!().getTime()) / 1000).toBeGreaterThan(950)
  })

  it('test_scope_before_count_total_and_unassigned', async () => {
    const job = await f.ready(); expect((await f.publish(job)).status).toBe(200)
    let data = (await f.report()).json
    expect(data['count']).toBe(2)
    expect(PyDecimal.of(data['totals']['USD']).eq('24.691356')).toBe(true)
    expect(JSON.stringify(data)).not.toContain('UNKNOWN')
    f.ctx['role'] = 'ads'; f.ctx['employees'] = f.ctx['employees'].slice(0, 1)
    data = (await f.report()).json
    expect(data['count']).toBe(1)
    expect(PyDecimal.of(data['totals']['USD']).eq('12.345678')).toBe(true)
    expect(JSON.stringify(data)).not.toContain('LINHTX')
    expect((await f.report({ employee: f.second })).status).toBe(403)
    expect((await f.report({ unassigned: '1' })).status).toBe(403)
    f.ctx['role'] = 'ceo'
    expect((await f.report({ unassigned: '1' })).json['count']).toBe(1)
    expect(await f.count('adcost')).toBe(0)
  })

  it('test_foreign_team_and_uuid_blocked', async () => {
    const job = await f.ready()
    f.ctx['teams'] = [{ uuid: f.other_team }]
    for (const response of [await f.report(), await f.publish(job), await t.request('GET', `/api/v1/crm/campaigns/resets/${job.uuid}/`)]) {
      expect(response.status).toBe(403)
    }
  })

  it('test_accountant_and_revoked_actor_cannot_publish', async () => {
    const job = await f.ready()
    f.ctx['role'] = 'accountant'
    expect((await f.publish(job)).status).toBe(403)
    f.ctx['role'] = 'leader'
    f.revoked = true
    expect((await f.publish(job)).status).toBe(403)
    f.revoked = false
    expect(await f.count('campaigncoverage')).toBe(0)
  })

  it('test_idempotent_publish_and_overlapping_replacement', async () => {
    const job = await f.ready(); await f.publish(job); await f.publish(job)
    expect(await f.count('campaignday')).toBe(3)
    const next_job = await f.ready({ spend: '2' }); await f.publish(next_job)
    expect(PyDecimal.of((await f.report()).json['totals']['USD']).eq('4')).toBe(true)
    expect(await f.count('campaignday')).toBe(6)
    expect(await f.count('campaigncoverage')).toBe(1)
  })

  it('test_token_change_prevents_publish_and_keeps_old', async () => {
    const old = await f.ready(); await f.publish(old)
    const fresh = await f.ready({ spend: '900' })
    await t.db.query('UPDATE crm_domain_campaignconnection SET revision = 2 WHERE uuid = $1', [f.connection.uuid])
    expect((await f.publish(fresh)).status).toBe(409)
    expect((await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage')).rows).toEqual([{ reset_id: old.uuid }])
  })

  it('test_partial_is_not_zero_and_success_empty_is_zero', async () => {
    expect((await f.report()).json['totals']).toBeNull()
    const job = await f.ready()
    await t.db.query(`UPDATE crm_domain_campaignreset SET payload = '{"catalog": [], "spend": {}}' WHERE uuid = $1`, [job.uuid])
    await f.publish(job)
    let data = (await f.report()).json
    expect(data['count']).toBe(0); expect(data['totals']).toEqual({ USD: '0' })
    data = (await f.report({ to: addDay(f.day, 1) })).json
    expect(data['complete']).toBe(false); expect(data['totals']).toBeNull()
  })

  it('test_inventory_without_spend_has_zero', async () => {
    const job = await f.ready()
    await t.db.query(`UPDATE crm_domain_campaignreset SET payload = jsonb_set(payload, '{spend}', '{}') WHERE uuid = $1`, [job.uuid])
    await f.publish(job)
    expect(PyDecimal.of((await f.report()).json['totals']['USD']).eq(0)).toBe(true)
    expect((await f.report()).json['count']).toBe(2)
  })

  it('test_rename_does_not_transfer_history', async () => {
    const day_row = async (job: any) => (await t.db.query('SELECT * FROM crm_domain_campaignday WHERE reset_id = $1', [job.uuid])).rows
    const job = await f.ready({ names: ['NV001 - VIT'] }); await f.publish(job)
    const renamed = await f.ready({ names: ['LINHTX - VIT'] }); await f.publish(renamed)
    const rows = await day_row(renamed)
    expect(rows.length).toBe(1)
    expect(String(rows[0].employee_uuid)).toBe(String(job.actor_uuid))
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: f.account.timezone }).format(t.rt.now!())
    const same_day = await f.ready({ names: ['LINHTX - VIT'], day: today }); await f.publish(same_day)
    const same = await day_row(same_day)
    expect(same.length).toBe(1)
    expect(same[0].employee_uuid).toBeNull()
    expect(same[0].basis).toBe('review_required')
    const history = (await t.db.query('SELECT history FROM crm_domain_campaignrecognition')).rows
    expect(history.length).toBe(1)
    expect(history[0].history.at(-1)['employee_uuid']).toBe(f.second)
  })

  it('test_same_day_second_rename_remains_unallocated', async () => {
    let job = await f.ready({ names: ['NV001 - VIT'] }); await f.publish(job)
    job = await f.ready({ names: ['LINHTX - VIT'] }); await f.publish(job)
    job = await f.ready({ names: ['NV001 - VIT'] }); await f.publish(job)
    const rows = (await t.db.query('SELECT history FROM crm_domain_campaignrecognition')).rows
    expect(rows.length).toBe(1)
    const history = rows[0].history
    expect(history.at(-1)['employee_uuid']).toBe(f.me)
    expect(history.at(-2)['basis']).toBe('review_required')
  })

  it('test_employee_changed_team_cannot_read_old_costs', async () => {
    const job = await f.ready(); await f.publish(job)
    f.ctx['role'] = 'ads'; f.ctx['teams'] = [{ uuid: f.other_team }]
    expect((await f.report()).status).toBe(403)
  })

  it('test_duplicate_reset_and_other_period', async () => {
    const dispatch = vi.fn()
    t.rt.enqueue = dispatch
    const body = { account_uuid: f.account.uuid, from: f.day, to: f.day }
    const response = await t.request('POST', '/api/v1/crm/campaigns/resets/', body)
    expect(response.status).toBe(202)
    let second = await t.request('POST', '/api/v1/crm/campaigns/resets/', body)
    expect(second.json['uuid']).toBe(response.json['uuid'])
    expect(dispatch).toHaveBeenCalledTimes(1)
    second = await t.request('POST', '/api/v1/crm/campaigns/resets/', { ...body, to: addDay(f.day, 1) })
    expect(second.status).toBe(409)
    const jobs = (await t.db.query('SELECT uuid FROM crm_domain_campaignreset')).rows
    expect(jobs.length).toBe(1)
    await t.db.query(`UPDATE crm_domain_campaignreset SET status = 'failed' WHERE uuid = $1`, [jobs[0].uuid])
    expect((await t.request('POST', '/api/v1/crm/campaigns/resets/', body)).status).toBe(429)
    expect(dispatch.mock.calls.at(-1)![0]).toBe('crm_domain.collect_campaigns')
    expect(dispatch.mock.calls.at(-1)![1]).toEqual([String(jobs[0].uuid)])
  })

  it('test_queue_failure_sanitized', async () => {
    t.rt.enqueue = () => { throw new Error('private') }
    const response = await t.request('POST', '/api/v1/crm/campaigns/resets/', { account_uuid: f.account.uuid, from: f.day, to: f.day })
    expect(response.json['status']).toBe('failed'); expect(JSON.stringify(response.json)).not.toContain('private')
  })

  it('test_abandoned_worker_expires', async () => {
    const job = await f.job({ status: 'running' })
    await t.db.query('UPDATE crm_domain_campaignreset SET created_at = $2 WHERE uuid = $1', [job.uuid, new Date(BASE - 11 * 60_000)])
    await t.run(() => expire())
    const row = await f.reset(job.uuid)
    expect(row.status).toBe('failed'); expect(row.error_code).toBe('timeout')
  })

  it('test_connection_source_ceo_only_no_token', async () => {
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockImplementation(async function (this: MetaClient) { this.revision = A64; return { revision: A64 } })
    vi.spyOn(MetaClient.prototype, 'pages').mockImplementation((async function* () { yield { id: 'act_123', name: 'QA', currency: 'USD', timezone_name: 'Asia/Shanghai' } }) as any)
    const body = { team: f.team, revision: 1, account_ids: ['act_123'] }
    expect((await t.request('POST', '/api/v1/crm/campaigns/connections/', body)).status).toBe(403)
    f.ctx['role'] = 'ceo'
    expect((await t.request('POST', '/api/v1/crm/campaigns/connections/', { ...body, token: 'do-not-accept' })).status).toBe(400)
    const response = await t.request('POST', '/api/v1/crm/campaigns/connections/', body)
    expect(response.status).toBe(200)
    const connection = (await t.db.query('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [f.connection.uuid])).rows[0]
    expect(connection.source_revision).toBe(A64)
    expect(JSON.stringify(response.json)).not.toContain('token')
  })

  it('test_invalid_permissions_or_account_do_not_replace', async () => {
    f.ctx['role'] = 'ceo'
    const verify = vi.spyOn(MetaClient.prototype, 'verify_read_only')
    const pages = vi.spyOn(MetaClient.prototype, 'pages').mockImplementation((async function* () { /* empty */ }) as any)
    for (const code of ['token', 'permission', 'network']) {
      verify.mockRejectedValue(new MetaError(code))
      expect((await t.request('POST', '/api/v1/crm/campaigns/connections/', { team: f.team, revision: 1, account_ids: ['act_123'] })).status).toBe(400)
    }
    verify.mockResolvedValue({ revision: A64 })
    void pages
    expect((await t.request('POST', '/api/v1/crm/campaigns/connections/', { team: f.team, revision: 1, account_ids: ['act_999'] })).status).toBe(400)
    const connection = (await t.db.query('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [f.connection.uuid])).rows[0]
    expect(connection.revision).toBe(1)
  })

  it('test_worker_complete_duplicate_validation_and_mid_page_error', async () => {
    vi.spyOn(MetaClient.prototype, 'get').mockResolvedValue({ id: 'act_123', name: 'QA', currency: 'USD', timezone_name: 'Asia/Shanghai' })
    const row = { account_id: '123', campaign_id: '1', campaign_name: 'NV001 - VIT', date_start: f.day, date_stop: f.day, spend: '0.125', account_currency: 'USD', website_leads: '2' }
    const pages = vi.spyOn(MetaClient.prototype, 'pages')
    pages.mockImplementation(((path: string) => (path.endsWith('campaigns') ? [{ id: '1', name: 'NV001 - VIT', status: 'ACTIVE' }] : [row, row])) as any)
    let job = await f.job(); await t.run(() => collect_campaigns(String(job.uuid)))
    expect((await f.reset(job.uuid)).status).toBe('ready'); expect(await f.count('campaigncoverage')).toBe(0)
    await f.publish(job); expect(await f.count('campaignday')).toBe(1)
    pages.mockImplementation((async function* (path: string) {
      yield path.endsWith('campaigns') ? { id: '1', name: 'NV001 - VIT', status: 'ACTIVE' } : row
      throw new MetaError('network')
    }) as any)
    job = await f.job(); await t.run(() => collect_campaigns(String(job.uuid)))
    expect((await f.reset(job.uuid)).status).toBe('failed'); expect(await f.count('campaigncoverage')).toBe(1)
    expect(PyDecimal.of((await f.report()).json['totals']['USD']).eq('0.125')).toBe(true)
  })

  it('test_failed_publication_rolls_back_everything', async () => {
    const job = await f.ready()
    vi.spyOn(_hooks, 'update_or_create_coverage').mockRejectedValue(new Error('QA transaction failure'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // Django's test client re-raises the view exception; over HTTP it is a 500.
    expect((await f.publish(job)).status).toBe(500)
    expect(await f.count('campaignday')).toBe(0)
    expect(await f.count('campaignrecognition')).toBe(0)
    expect((await f.reset(job.uuid)).status).toBe('ready')
  })

  it('test_multiple_currencies_remain_separate', async () => {
    let job = await f.ready({ spend: '0.25' }); await f.publish(job)
    f.account = await t.run(() => create('CampaignAccount', { connection_id: f.connection.uuid, account_id: 'act_456', name: 'VND QA', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' }))
    job = await f.ready({ spend: '1000.125' })
    await t.db.query(`UPDATE crm_domain_campaignreset SET currency = 'VND' WHERE uuid = $1`, [job.uuid])
    await f.publish(job)
    const totals = (await f.report()).json['totals']
    expect(Object.keys(totals).sort()).toEqual(['USD', 'VND'])
    expect(PyDecimal.of(totals['USD']).eq('.5')).toBe(true)
    expect(PyDecimal.of(totals['VND']).eq('2000.25')).toBe(true)
  })

  it('test_period_limits_and_bad_json', async () => {
    for (const body of [[], { account_uuid: 'bad' }, { account_uuid: f.account.uuid, from: f.day, to: addDay(f.day, 32) }]) {
      expect((await t.request('POST', '/api/v1/crm/campaigns/resets/', body)).status).toBe(400)
    }
  })

  it('test_worker_duplicate_conflict_and_currency_fail_closed', async () => {
    vi.spyOn(MetaClient.prototype, 'get').mockResolvedValue({ id: 'act_123', name: 'QA', currency: 'USD', timezone_name: 'Asia/Shanghai' })
    const row = { account_id: '123', campaign_id: '1', campaign_name: 'NV001', date_start: f.day, date_stop: f.day, spend: '1', account_currency: 'USD', website_leads: '2' }
    const pages = vi.spyOn(MetaClient.prototype, 'pages')
    for (const wrong of [{ ...row, website_leads: '3' }, { ...row, website_leads: 'NaN' }, { ...row, spend: '2' }, { ...row, account_currency: 'VND' }, { ...row, spend: 'NaN' }, { ...row, date_stop: addDay(f.day, 1) }]) {
      pages.mockImplementation(((path: string) => (path.endsWith('campaigns') ? [] : [row, wrong])) as any)
      const job = await f.job(); await t.run(() => collect_campaigns(String(job.uuid)))
      expect((await f.reset(job.uuid)).status).toBe('failed'); expect(await f.count('campaigncoverage')).toBe(0)
    }
  })

  it('test_source_revision_change_blocks_publication', async () => {
    const job = await f.ready()
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockRejectedValue(new MetaError('revision'))
    expect((await f.publish(job)).status).toBe(409)
    expect(await f.count('campaigncoverage')).toBe(0)
  })
})

describe('CampaignConcurrencyTests', () => {
  // Requires PostgreSQL row locking across two connections (TransactionTestCase + threads); PGlite has one connection.
  it.skip('test_two_simultaneous_resets_dispatch_once', () => {})
})

// crm_domain/test_combined_reader.py @override_settings(FACEBOOK_COMBINED_READ=True)
describe('CombinedCollectionTests', () => {
  let f: any, t: CrmTestApp
  beforeEach(async () => {
    f = await campaignFixture(); t = f.t
    t.config.extra['FACEBOOK_COMBINED_READ'] = '1'
  })
  const source = (currency = 'USD') => ({
    account: { id: 'act_123', name: 'QA', currency, timezone_name: f.account.timezone },
    data: [{ account_id: '123', campaign_id: '1', campaign_name: 'LINHTX_TEST_QA', date_start: f.day, date_stop: f.day, spend: '12.34', account_currency: 'USD', website_leads: '2' }],
    cursor: null,
  })

  it('test_complete_combined_source_keeps_exact_money', async () => {
    const job = await f.job({ insights_only: true })
    const call = vi.spyOn(MetaClient.prototype, 'call').mockResolvedValue(source())
    await t.run(() => collect_campaigns(String(job.uuid)))
    const row = await f.reset(job.uuid)
    expect(row.status).toBe('ready')
    expect(row.payload['spend']).toEqual({ [`1:${f.day}`]: '12.34' })
    expect(call).toHaveBeenCalledTimes(1)
    expect(call.mock.calls[0][0]).toBe('account-insights')
  })

  it('test_currency_change_rejected', async () => {
    const job = await f.job({ insights_only: true })
    vi.spyOn(MetaClient.prototype, 'call').mockResolvedValue(source('PHP'))
    await t.run(() => collect_campaigns(String(job.uuid)))
    const row = await f.reset(job.uuid)
    expect(row.status).toBe('failed'); expect(row.payload).toEqual({})
  })

  it('test_final_permission_check_is_retained', async () => {
    const job = await f.job({ insights_only: true })
    vi.spyOn(MetaClient.prototype, 'call').mockResolvedValue(source())
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockRejectedValue(new MetaError('permission'))
    await t.run(() => collect_campaigns(String(job.uuid)))
    const row = await f.reset(job.uuid)
    expect(row.status).toBe('failed'); expect(row.payload).toEqual({})
  })
})
