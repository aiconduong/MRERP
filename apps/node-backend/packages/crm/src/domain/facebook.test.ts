// Port of crm_domain/test_facebook.py (FacebookBridgeTests, FacebookConcurrencyTests, FacebookTests).
// ReaderClientTests are in reader_client.test.ts. patch('crm_domain.facebook.MetaClient') -> spies on MetaClient.prototype.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, crmSchema, realPgDb } from '../../../erp/src/platform/testing_pg.js'
import { FacebookAccountsView, FacebookFetchView, FacebookFetchesView, FacebookRefreshView, FacebookRowsView, FacebookStatusView, FacebookTokenView, collect_facebook, expire_fetches } from './facebook.js'
import { MetaClient, MetaError } from './facebook_client.js'

const A64 = 'a'.repeat(64)
const NOW = new Date('2026-12-15T05:00:00Z')

function register(app: App) {
  app.mount('/api/v1/crm/facebook/status/', FacebookStatusView)
  app.mount('/api/v1/crm/facebook/token/', FacebookTokenView)
  app.mount('/api/v1/crm/facebook/accounts/', FacebookAccountsView)
  app.mount('/api/v1/crm/facebook/accounts/refresh/', FacebookRefreshView)
  app.mount('/api/v1/crm/facebook/fetches/', FacebookFetchesView)
  app.mount('/api/v1/crm/facebook/fetches/<uuid:uuid>/', FacebookFetchView)
  app.mount('/api/v1/crm/facebook/fetches/<uuid:uuid>/rows/', FacebookRowsView)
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

const iso = (d: Date) => d.toISOString().slice(0, 10)

afterEach(() => { vi.restoreAllMocks() })

describe('FacebookBridgeTests', () => {
  let t: CrmTestApp
  beforeEach(async () => { t = await crmTestApp([register]); t.rt.now = () => NOW })

  it('test_bridge_rejects_missing_session_and_erp_denial', async () => {
    expect((await t.request('GET', '/api/v1/crm/facebook/status/', undefined, { cookie: '' })).status).toBe(403)
    const calls: string[] = []
    t.config.transport = async (_url, init) => { calls.push(init.method); return { status: 403, body: undefined } }
    for (const _reason of ['missing CRM grant', 'locked', 'inactive employment', 'CSRF missing']) {
      expect((await t.request('POST', '/api/v1/crm/facebook/accounts/refresh/', undefined, { cookie: 'sessionid=qa-session' })).status).toBe(403)
      expect(calls.at(-1)).toBe('POST')
    }
  })

  it('test_csrf_header_forwarded_and_role_not_taken_from_browser', async () => {
    const ctx = context(); ctx['role'] = 'ads'
    t.erp.context = ctx
    const response = await t.request('POST', '/api/v1/crm/facebook/accounts/refresh/', { role: 'ceo' }, { cookie: 'sessionid=qa-session; csrftoken=qa-csrf', 'x-csrftoken': 'qa-csrf' })
    expect(response.status).toBe(403)
    expect(t.erp.calls.at(-1)!.headers['X-CSRFToken']).toBe('qa-csrf')
  })
})

// Two simultaneous CEO clicks on separate PostgreSQL connections (row locks); PGlite has one connection, so this runs
// only with TEST_PG_URL (packages/erp/src/platform/testing_pg.ts), as Python skips it off PostgreSQL.
describe.skipIf(!TEST_PG_URL)('FacebookConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { await db?.drop(); db = null })

  it('test_simultaneous_ceo_clicks_dispatch_once', async () => {
    db = await realPgDb(crmSchema())
    const t = await crmTestApp([register], { db })
    t.erp.context = context()
    await t.db.query(`INSERT INTO crm_domain_facebookaccount (id, name, currency, timezone, available, checked_at)
      VALUES ('act_123', 'QA', 'VND', 'Asia/Ho_Chi_Minh', true, now())`)
    const day = iso(new Date(Date.now() - 86_400_000))
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 })
    const dispatch = vi.fn()
    t.rt.enqueue = dispatch
    const post = () => t.request('POST', '/api/v1/crm/facebook/fetches/', { account_id: 'act_123', from: day, to: day })
      .then(r => [r.status, r.json['uuid']])
    const results = await Promise.all([post(), post()])
    expect(results[0]).toEqual(results[1]); expect(results[0][0]).toBe(202)
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(Number((await t.db.query<any>('SELECT count(*) AS n FROM crm_domain_facebookfetch')).rows[0].n)).toBe(1)
  })
})

describe('FacebookTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let day: string
  const account = { id: 'act_123', name: 'Tài khoản QA', currency: 'USD', timezone: 'Asia/Shanghai' }

  beforeEach(async () => {
    t = await crmTestApp([register])
    t.rt.now = () => NOW
    ctx = context()
    t.erp.context = ctx
    // The stub returns a copy of t.erp.context on each request; keep role changes visible.
    t.config.transport = async (url, init) => { t.erp.calls.push({ url, ...init }); return { status: 200, body: structuredClone(ctx) } }
    account.currency = 'USD'
    await t.db.query(`INSERT INTO crm_domain_facebookaccount (id, name, currency, timezone, available, checked_at) VALUES ($1, $2, $3, $4, true, now())`,
      [account.id, account.name, account.currency, account.timezone])
    day = iso(new Date(NOW.getTime() - 3 * 86_400_000))
  })

  async function job(): Promise<any> {
    return (await t.db.query(`INSERT INTO crm_domain_facebookfetch (uuid, account_name, currency, timezone, date_from, date_to, actor_uuid, status, created_at,
        error_code, row_count, api_version, account_id, source_revision) VALUES ($1, $2, $3, $4, $5, $5, $6, 'queued', $7, '', 0, 'v26.0', $8, '') RETURNING *`,
    [randomUUID(), account.name, account.currency, account.timezone, day, ctx['employee_uuid'], NOW, account.id])).rows[0]
  }
  async function reload(j: any) { return (await t.db.query('SELECT * FROM crm_domain_facebookfetch WHERE uuid = $1', [j.uuid])).rows[0] }
  const count = async (table: string, where = 'TRUE', params: unknown[] = []) => Number((await t.db.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, params)).rows[0].n)

  function row(updates: Record<string, any> = {}) {
    return { account_id: '123', campaign_id: '456', campaign_name: 'QA campaign', date_start: day, date_stop: day, spend: '12.34', account_currency: 'USD', ...updates }
  }

  async function execute(j: any, rows: any) {
    vi.spyOn(MetaClient.prototype, 'get').mockResolvedValue({ id: account.id, currency: account.currency, timezone_name: account.timezone })
    vi.spyOn(MetaClient.prototype, 'pages').mockImplementation((() => rows) as any)
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({})
    await t.run(() => collect_facebook(String(j.uuid)))
    vi.restoreAllMocks()
    return reload(j)
  }

  it('test_token_endpoint_retired_without_read_or_write', async () => {
    const reader = [vi.spyOn(MetaClient.prototype, 'verify_read_only'), vi.spyOn(MetaClient.prototype, 'pages'), vi.spyOn(MetaClient.prototype, 'get'), vi.spyOn(MetaClient.prototype, 'call')]
    const response = await t.request('POST', '/api/v1/crm/facebook/token/', { token: 'never-log-me' })
    expect(response.status).toBe(410); expect(JSON.stringify(response.json)).not.toContain('never-log-me')
    for (const r of reader) expect(r).not.toHaveBeenCalled()
    for (const role of ['accountant', 'leader', 'ads']) {
      ctx['role'] = role
      expect((await t.request('POST', '/api/v1/crm/facebook/token/', {})).status).toBe(403)
    }
  })

  it('test_empty_success_and_no_business_cost', async () => {
    const j = await execute(await job(), [])
    expect(j.status).toBe('complete'); expect(Number(j.total)).toBe(0)
    expect(await count('crm_domain_facebookrow')).toBe(0); expect(await count('crm_domain_adcost')).toBe(0)
    const data = (await t.request('GET', `/api/v1/crm/facebook/fetches/${j.uuid}/`)).json
    expect(data['total']).toBe('0.000000'); expect(data['currency']).toBe('USD')
  })

  it('test_decimal_duplicate_retry', async () => {
    let j = await job()
    j = await execute(j, [row(), row()])
    expect(j.total).toBe('12.340000'); expect(j.row_count).toBe(1)
    await execute(j, [row()]); expect(await count('crm_domain_facebookrow')).toBe(1)
  })

  it('test_error_midstream_never_publishes_partial', async () => {
    async function* stream() {
      yield row()
      throw new MetaError('network')
    }
    const j = await execute(await job(), stream())
    expect(j.status).toBe('failed'); expect(j.total).toBeNull()
    expect(await count('crm_domain_facebookrow')).toBe(0)
    expect((await t.request('GET', `/api/v1/crm/facebook/fetches/${j.uuid}/rows/`)).status).toBe(409)
  })

  it('test_malformed_currency_money_date_and_conflicting_duplicate', async () => {
    for (const rows of [[row({ spend: 'NaN' })], [row({ spend: '-1' })], [row({ account_currency: 'VND' })], [row({ date_stop: 'bad' })], [row(), row({ spend: '13' })]]) {
      const j = await execute(await job(), rows)
      expect(j.status).toBe('failed'); expect(j.error_code).toBe('invalid_data')
    }
  })

  it('test_vnd_zero_row_is_distinct_from_empty', async () => {
    account.currency = 'VND'
    await t.db.query(`UPDATE crm_domain_facebookaccount SET currency = 'VND' WHERE id = $1`, [account.id])
    const j = await execute(await job(), [row({ spend: '0', account_currency: 'VND' })])
    expect(j.status).toBe('complete'); expect(j.row_count).toBe(1); expect(Number(j.total)).toBe(0)
  })

  it('test_old_snapshot_preserved_on_new_failure', async () => {
    const old = await execute(await job(), [row()])
    await execute(await job(), [row({ spend: 'invalid' })])
    const again = await reload(old)
    expect(again.total).toBe('12.340000'); expect(await count('crm_domain_facebookrow', 'fetch_id = $1', [old.uuid])).toBe(1)
  })

  it('test_metadata_change_fails', async () => {
    const j = await job()
    vi.spyOn(MetaClient.prototype, 'get').mockResolvedValue({ id: 'act_123', currency: 'VND', timezone_name: 'Asia/Shanghai' })
    await t.run(() => collect_facebook(String(j.uuid)))
    expect((await reload(j)).error_code).toBe('invalid_data')
  })

  it('test_reader_unavailable_no_fallback', async () => {
    const j = await job()
    // MetaClient(...) raising MetaError('network'): the reader is never reached and nothing else is tried.
    vi.spyOn(MetaClient.prototype, 'get').mockRejectedValue(new MetaError('network'))
    await t.run(() => collect_facebook(String(j.uuid)))
    const after = await reload(j)
    expect(after.status).toBe('failed'); expect(after.error_code).toBe('network'); expect(await count('crm_domain_facebookrow', 'fetch_id = $1', [j.uuid])).toBe(0)
  })

  it('test_all_non_ceo_roles_denied_even_known_uuid', async () => {
    const j = await job()
    for (const role of ['accountant', 'leader', 'ads']) {
      ctx['role'] = role
      for (const endpoint of ['status/', 'accounts/', 'fetches/', `fetches/${j.uuid}/`, `fetches/${j.uuid}/rows/`]) {
        expect((await t.request('GET', '/api/v1/crm/facebook/' + endpoint)).status).toBe(403)
      }
      for (const endpoint of ['accounts/refresh/', 'fetches/']) {
        expect((await t.request('POST', '/api/v1/crm/facebook/' + endpoint, {})).status).toBe(403)
      }
    }
  })

  it('test_invalid_identity_rejected', async () => {
    t.config.transport = async () => ({ status: 403, body: { code: 'authentication_failed', detail: 'blocked' } })
    expect([401, 403]).toContain((await t.request('GET', '/api/v1/crm/facebook/status/')).status)
    expect([401, 403]).toContain((await t.request('POST', '/api/v1/crm/facebook/accounts/refresh/')).status)
  })

  it('test_create_and_repeat_enqueue_only_id', async () => {
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 })
    const dispatch = vi.fn()
    t.rt.enqueue = dispatch
    const body = { account_id: 'act_123', from: day, to: day }
    const first = await t.request('POST', '/api/v1/crm/facebook/fetches/', body)
    const second = await t.request('POST', '/api/v1/crm/facebook/fetches/', body)
    expect(first.status).toBe(202); expect(first.json['uuid']).toBe(second.json['uuid'])
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch.mock.calls[0].slice(0, 2)).toEqual(['crm_domain.collect_facebook', [first.json['uuid']]])
    expect(JSON.stringify(first.json)).not.toContain('fake-test-secret')
  })

  it('test_date_and_unavailable_account', async () => {
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 })
    const before = iso(new Date(NOW.getTime() - 34 * 86_400_000))
    for (const body of [{ account_id: 'act_123', from: 'bad', to: day }, { account_id: 'act_123', from: before, to: day }]) {
      expect((await t.request('POST', '/api/v1/crm/facebook/fetches/', body)).status).toBe(400)
    }
    expect((await t.request('POST', '/api/v1/crm/facebook/fetches/', { account_id: 'act_999', from: day, to: day })).status).toBe(404)
  })

  it('test_broker_failure_redacted', async () => {
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 })
    t.rt.enqueue = () => { throw new Error('sensitive') }
    const response = await t.request('POST', '/api/v1/crm/facebook/fetches/', { account_id: 'act_123', from: day, to: day })
    expect(response.json['error_code']).toBe('queue'); expect(JSON.stringify(response.json)).not.toContain('sensitive')
  })

  it('test_worker_death_and_deadline', async () => {
    const j = await job()
    await t.db.query(`UPDATE crm_domain_facebookfetch SET status = 'running', created_at = $2 WHERE uuid = $1`, [j.uuid, new Date(NOW.getTime() - 11 * 60_000)])
    await t.run(() => expire_fetches())
    const after = await reload(j)
    expect(after.status).toBe('failed'); expect(after.error_code).toBe('timeout')
    await execute(j, [row()]); expect(await count('crm_domain_facebookrow', 'fetch_id = $1', [j.uuid])).toBe(0)
  })

  it('test_refresh_atomic_and_available_accounts', async () => {
    const pages = vi.spyOn(MetaClient.prototype, 'pages').mockImplementation((() => [{ id: 'act_456', name: 'QA', currency: 'VND', timezone_name: 'Asia/Ho_Chi_Minh' }]) as any)
    const r = await t.request('POST', '/api/v1/crm/facebook/accounts/refresh/')
    expect(r.status).toBe(200); expect(r.json['results'][0]['id']).toBe('act_456')
    pages.mockImplementation((() => { throw new MetaError('permission') }) as any)
    expect((await t.request('POST', '/api/v1/crm/facebook/accounts/refresh/')).status).toBe(502)
    expect(await count('crm_domain_facebookaccount', 'available')).toBe(1)
  })

  it('status asks the reader once per 5 minutes: the reader paces every call 5-10 s (17/12/2026)', async () => {
    const status = vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ configured: true, revision: A64 })
    const first = await t.request('GET', '/api/v1/crm/facebook/status/')
    const second = await t.request('GET', '/api/v1/crm/facebook/status/')
    expect([first.status, second.status]).toEqual([200, 200])
    expect(second.json['configured']).toBe(true); expect(second.json['revision']).toBe(A64)
    expect(second.json['accounts_checked_at']).toBeTruthy()
    expect(status).toHaveBeenCalledTimes(1)
  })

  it('status does not remember a failed reader answer', async () => {
    const status = vi.spyOn(MetaClient.prototype, 'verify_read_only').mockRejectedValueOnce(new MetaError('network')).mockResolvedValue({ configured: true, revision: A64 })
    expect((await t.request('GET', '/api/v1/crm/facebook/status/')).status).toBe(503)
    expect((await t.request('GET', '/api/v1/crm/facebook/status/')).status).toBe(200)
    expect(status).toHaveBeenCalledTimes(2)
  })
})
