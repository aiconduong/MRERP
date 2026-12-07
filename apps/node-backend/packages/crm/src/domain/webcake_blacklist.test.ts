// Port of crm_domain/test_webcake_blacklist.py. The delivery tests rebuild WebhookTests.setUp (as in
// webcake_webhook.test.ts / webcake_dynamic.test.ts): webcake_test.config and webcake_sync.authorize patched to return
// the synthetic config / ERP context, force_authenticate(token=ctx) as a stand-in session bridge (the real bridge
// answers when no token is forced), and the full CRM URL map for the review and orders views.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App, type Db, type Settings, createApp, memoryCache, runWith, type Runtime, type ViewDef } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CrmConfig, crmDefaultPermissions, crmErrorBody, crmMiddleware } from '../platform/identity.js'
import { crmTestApp, crmTestDb } from '../platform/testing.js'
import { BlacklistView, check, normalize_phone, parse_numbers, phone_key, read, team_key, update } from './webcake_blacklist.js'

const fx = vi.hoisted(() => ({ c: null as any, ctx: null as any, token: null as any }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))
vi.mock('../platform/identity.js', async orig => {
  const o = await orig<any>()
  return { ...o, sessionBridge: async (ctx: any) => {
    if (!fx.token) return o.sessionBridge(ctx)
    ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
    ctx.auth = structuredClone(fx.token)
  } }
})

const RECEIVE = '/api/v1/crm/webcake-test/receive/'

/** APIClient.force_authenticate(user, token=ctx) against the CRM stack. */
async function forcedApp(db: Db, mounts: [string, ViewDef][], extra: Record<string, string | undefined> = {}) {
  const state = { token: null as any }
  const config: CrmConfig = { env: 'test', contextUrl: 'http://erp.test/api/v1/integrations/crm/context/', mrerpSessionCookieName: 'sessionid', mrerpCsrfCookieName: 'csrftoken', bridgeSigningConfigPath: '', contextEnrichers: [], extra }
  const settings: Settings = { env: 'test', secretKey: 'crm-test', trustProxyHeaders: false, allowedHosts: [], csrfTrustedOrigins: [], sessionCookieName: 'crm-unused', csrfCookieName: 'crm-unused', secureCookies: false }
  const rt: Runtime = { db, cache: memoryCache(), config, enqueue: () => {} }
  const authenticate = async (ctx: any) => {
    if (state.token) { ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false, context: state.token }; ctx.auth = state.token }
  }
  const app = createApp({ settings, db, middleware: crmMiddleware(config), authenticate, errorBody: crmErrorBody, defaultPermissions: crmDefaultPermissions, runtime: rt })
  for (const [path, view] of mounts) app.mount(path, view)
  await app.fastify.ready()
  return {
    rt, config, run: <T>(fn: () => T) => runWith(rt, fn),
    force(token: any) { state.token = token },
    async request(method: string, url: string, body?: unknown) {
      const r = await app.fastify.inject({ method: method as any, url, headers: { host: 'testserver', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, payload: body !== undefined ? JSON.stringify(body) : undefined })
      let json: any
      try { json = JSON.parse(r.body) } catch { json = undefined }
      return { status: r.statusCode, json }
    },
  }
}

const URL_ = '/api/v1/crm/webcake/blacklist/'

describe('BlacklistTests', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.token = null })

  /** WebhookTests.setUp: a private blacklist file at version 1 with no entries. */
  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-blacklist-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
    const db = await crmTestDb()
    const team = randomUUID()
    const t = await forcedApp(db, [[URL_, BlacklistView]], { WEBCAKE_BLACKLIST_PATH: blacklist })
    const actor = randomUUID()
    const ctx = { role: 'leader', teams: [{ uuid: team }], employees: [] }
    const auth = (role = 'ceo', extra: Record<string, unknown> = {}) => {
      const c = { ...ctx, role, employee_uuid: actor, ...extra }
      t.force(c)
      return c
    }
    return { db, t, blacklist, team, actor, auth }
  }

  /** WebhookTests.setUp with the delivery flow. */
  async function setUpFlow() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-blacklist-flow-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
    const page = randomUUID(), employee = randomUUID(), team = randomUUID()
    const c: Record<string, any> = { enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
      location: `https://example.com/preview/${page}/`,
      report_binding: { employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
        price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } } }
    const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
    // timezone.now().isoformat()
    const payload: Record<string, any> = { display_id: 3, inserted_at: new Date().toISOString().replace(/\.(\d{3})Z$/, '.$1000+00:00'),
      location: c.report_webhook.location, full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0 }
    fx.c = c; fx.ctx = ctx; fx.token = null
    const { register } = await import('./urls.js')
    const { _impl } = await import('./webcake_test.js')
    const { process_pending } = await import('./webcake_webhook.js')
    _impl.config = async () => fx.c
    const t = await crmTestApp([(app: App) => register(app)], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist } } })
    const send = (changes: Record<string, unknown> = {}) =>
      t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + c.token, cookie: '' })
    const process = () => t.run(() => process_pending(c))
    const rows = async (table: string, where = '') => (await t.db.query<any>(`SELECT * FROM ${table} ${where}`)).rows
    const count = async (table: string, where = '') => Number((await t.db.query<any>(`SELECT COUNT(*) AS n FROM ${table} ${where}`)).rows[0].n)
    const only = async (table: string, where = '') => { const r = await rows(table, where); expect(r.length).toBe(1); return r[0] }
    const auth = (role = 'ceo', extra: Record<string, unknown> = {}) => {
      const x = { ...ctx, role, employee_uuid: c.report_webhook.actor_uuid, ...extra }
      fx.token = x
      return x
    }
    const retryNow = () => t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = now()')
    return { t, c, ctx, payload, blacklist, send, process, rows, count, only, auth, retryNow }
  }

  it('test_review_exposes_nested_name_and_source_time', async () => {
    const s = await setUpFlow()
    await s.send()
    const row = await s.only('crm_domain_webcakewebhookinbox')
    const payload = row.payload
    payload.fields = { full_name: payload.full_name }; delete payload.full_name
    await s.t.db.query("UPDATE crm_domain_webcakewebhookinbox SET payload = $1, reason = 'missing_customer_fields'", [JSON.stringify(payload)])
    s.auth()
    const response = await s.t.request('GET', '/api/v1/crm/webcake/review/')
    expect(response.status).toBe(200)
    const result = response.json.results[0]
    expect(result.name).toBe('Synthetic')
    expect(result.source_created_at).toBe(s.payload.inserted_at)
    expect(result.customer_issue).toBe('')
    s.auth('ads')
    expect((await s.t.request('GET', '/api/v1/crm/webcake/review/')).status).toBe(403)
  })

  it('test_file_reload_corruption_holds_and_retries', async () => {
    const s = await setUpFlow()
    await s.send(); writeFileSync(s.blacklist, 'broken')
    await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('blacklist_unavailable')
    expect(await s.count('crm_domain_webcakereportorder')).toBe(0)
    writeFileSync(s.blacklist, JSON.stringify({ version: 2, entries: [] }))
    await s.retryNow(); await s.process()
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(10000)
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_blocked_excluded_and_accepted_history_immutable', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    const ctx = s.auth()
    await s.t.run(() => update(ctx, 1, ['0900000001'], true, 'Synthetic blacklist'))
    await s.send(); await s.send({ display_id: 4 }); await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox', "WHERE display_id = '4'")).reason).toBe('phone_blacklisted')
    expect(await s.count('crm_domain_webcakereportorder', "WHERE state = 'accepted'")).toBe(1)
    expect(await s.count('crm_domain_order')).toBe(1)
    expect((await s.t.run(() => read())).version).toBe(2)
    expect(existsSync(join(dir, 'phone-blacklist.v1.json'))).toBe(true)
  })

  // Stale: prod webcake_review.gate auto-excludes a later duplicate (ADR-0085) as 'duplicate_auto_excluded'; never 'suspected_duplicate'.
  it.skip('test_cross_page_duplicate_keep_rechecks_blacklist', async () => {
    const s = await setUpFlow()
    const page = randomUUID()
    s.c.report_webhook.additional_pages = [{ location: `https://example.com/preview/${page}/`,
      report_binding: { ...s.c.report_webhook.report_binding, page_id: page } }]
    await s.send(); await s.process()
    await s.send({ display_id: 4, location: `https://example.com/preview/${page}/` }); await s.process()
    const row = await s.only('crm_domain_webcakewebhookinbox', "WHERE display_id = '4'")
    expect(row.reason).toBe('suspected_duplicate')
    s.auth('leader')
    const url = `/api/v1/crm/webcake/review/${row.uuid}/`
    const body = { action: 'keep', version: row.review_version, reason: 'Separate purchase verified' }
    s.auth('leader', { teams: [] })
    expect((await s.t.request('POST', url, body)).status).toBe(404)
    s.auth('ads'); expect((await s.t.request('GET', '/api/v1/crm/webcake/review/')).status).toBe(403)
    const manager = s.auth('ceo'); await s.t.run(() => update(manager, 1, ['0900000001'], true, 'QA'))
    s.auth('leader'); expect((await s.t.request('POST', url, body)).status).toBe(400)
    await s.t.run(() => update(manager, 2, ['0900000001'], false, 'QA unblock'))
    expect((await s.t.request('POST', url, body)).status).toBe(200)
    expect((await s.t.request('POST', url, body)).status).toBe(409)
    await s.process()
    expect(await s.count('crm_domain_webcakereportorder', "WHERE state = 'accepted'")).toBe(2)
    await s.send({ display_id: 4, location: `https://example.com/preview/${page}/` }); await s.process()
    expect(await s.count('crm_domain_order')).toBe(2)
  })

  it('test_cross_page_duplicate_keep_rechecks_blacklist (production: the repeat is auto-excluded and cannot be kept)', async () => {
    const s = await setUpFlow()
    const page = randomUUID()
    s.c.report_webhook.additional_pages = [{ location: `https://example.com/preview/${page}/`,
      report_binding: { ...s.c.report_webhook.report_binding, page_id: page } }]
    await s.send(); await s.process()
    await s.send({ display_id: 4, location: `https://example.com/preview/${page}/` }); await s.process()
    const row = await s.only('crm_domain_webcakewebhookinbox', "WHERE display_id = '4'")
    expect([row.state, row.reason]).toEqual(['excluded', 'duplicate_auto_excluded'])
    const url = `/api/v1/crm/webcake/review/${row.uuid}/`
    const body = { action: 'keep', version: row.review_version, reason: 'Separate purchase verified' }
    s.auth('leader', { teams: [] })
    expect((await s.t.request('POST', url, body)).status).toBe(404)
    s.auth('ads'); expect((await s.t.request('GET', '/api/v1/crm/webcake/review/')).status).toBe(403)
    s.auth('leader')
    expect(await s.t.request('POST', url, body)).toMatchObject({ status: 400, json: { detail: 'Chỉ giữ riêng đơn trùng số điện thoại. Đơn lỗi cần sửa nguyên nhân rồi kiểm tra lại.' } })
    await s.process()
    expect(await s.count('crm_domain_webcakereportorder', "WHERE state = 'accepted'")).toBe(1)
    await s.send({ display_id: 4, location: `https://example.com/preview/${page}/` }); await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_missing_price_counts_one_without_zero_revenue', async () => {
    const s = await setUpFlow()
    await s.send({ total_price: null }); await s.process()
    const report = await s.only('crm_domain_webcakereportorder')
    expect(report.state).toBe('accepted'); expect(report.amount).toBeNull()
    expect((await s.only('crm_domain_order', `WHERE uuid = '${report.order_id}'`)).value).toBeNull()
  })

  it('test_review_reject_is_not_reopened_by_delivery', async () => {
    const s = await setUpFlow()
    await s.send(); await s.send({ display_id: 4 }); await s.process()
    let row = await s.only('crm_domain_webcakewebhookinbox', "WHERE display_id = '4'"); s.auth()
    const result = await s.t.request('POST', `/api/v1/crm/webcake/review/${row.uuid}/`, { version: row.review_version, action: 'exclude', reason: 'Duplicate' })
    expect(result.status).toBe(200)
    await s.send({ display_id: 4 }); await s.process(); row = await s.only('crm_domain_webcakewebhookinbox', "WHERE display_id = '4'")
    expect(row.state).toBe('excluded')
  })

  // Stale: prod views.py (ADR-0075, mkt_sales_display.ninety) shows the list's sales totals at 90%: '9000.000'.
  it.skip('test_order_and_statistics_share_money_and_customer_redaction', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    const report = await s.only('crm_domain_webcakereportorder')
    s.auth('leader')
    let data = (await s.t.request('GET', '/api/v1/crm/orders/')).json
    expect(data.count).toBe(1)
    expect(data.sales.total[0].currencies).toEqual({ VND: '10000.00' })
    expect(data.results[0].uuid).toBe(String(report.order_id))
    s.auth('ads', { employee_uuid: s.c.report_webhook.report_binding.employee_uuid, team_uuid: s.c.report_webhook.team_uuid })
    data = (await s.t.request('GET', '/api/v1/crm/orders/')).json
    expect(data.count).toBe(1)
    expect(data.results[0]).not.toHaveProperty('customer_phone')
    expect(data.results[0]).not.toHaveProperty('customer_name')
    expect(data.results[0].can_edit_price).toBe(false)
  })

  it('test_order_and_statistics_share_money_and_customer_redaction (production: totals shown at 90%)', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    const report = await s.only('crm_domain_webcakereportorder')
    s.auth('leader')
    let data = (await s.t.request('GET', '/api/v1/crm/orders/')).json
    expect(data.count).toBe(1)
    expect(data.sales.total[0].currencies).toEqual({ VND: '9000.000' })
    expect(data.results[0].uuid).toBe(String(report.order_id))
    s.auth('ads', { employee_uuid: s.c.report_webhook.report_binding.employee_uuid, team_uuid: s.c.report_webhook.team_uuid })
    data = (await s.t.request('GET', '/api/v1/crm/orders/')).json
    expect(data.count).toBe(1)
    expect(data.results[0]).not.toHaveProperty('customer_phone')
    expect(data.results[0]).not.toHaveProperty('customer_name')
    expect(data.results[0].can_edit_price).toBe(false)
  })

  it('test_unauthenticated_and_invalid_employee_context_rejected', async () => {
    const { WebcakeReviewView } = await import('./webcake_review.js')
    const t = await crmTestApp([(app: App) => { app.mount(URL_, BlacklistView); app.mount('/api/v1/crm/webcake/review/', WebcakeReviewView) }])
    for (const endpoint of [URL_, '/api/v1/crm/webcake/review/']) {
      const transport = t.config.transport
      expect([401, 403]).toContain((await t.request('GET', endpoint, undefined, { cookie: '' })).status)
      // identity.fetch_context raising PermissionDenied('inactive_employee'): ERP refuses the employee.
      t.config.transport = async () => ({ status: 403, body: { code: 'permission_denied', detail: 'inactive_employee' } })
      expect((await t.request('GET', endpoint)).status).toBe(403)
      t.config.transport = transport
    }
  })

  it('test_blocked_excluded_and_accepted_history_immutable (blacklist file half)', async () => {
    const { t, blacklist, auth } = await setUp()
    const ctx = auth()
    t.rt.now = () => new Date('2026-12-04T03:04:05.123Z')
    await t.run(() => update(ctx, 1, ['0900000001'], true, 'Synthetic blacklist'))
    expect((await t.run(() => read())).version).toBe(2)
    expect(existsSync(join(dir, 'phone-blacklist.v1.json'))).toBe(true)
    // The v1 backup is the previous file in Python's json.dump layout; the new file carries its own audit.
    expect(readFileSync(join(dir, 'phone-blacklist.v1.json'), 'utf8')).toBe('{"version": 1, "entries": []}')
    const data = JSON.parse(readFileSync(blacklist, 'utf8'))
    expect(data.entries).toEqual([{ phone: '0900000001', blocked: true, reason: 'Synthetic blacklist', updated_at: '2026-12-04T03:04:05.123000+00:00', updated_by: ctx.employee_uuid }])
    expect(data.audit).toEqual([{ version: 2, actor: ctx.employee_uuid, at: '2026-12-04T03:04:05.123000+00:00', reason: 'Synthetic blacklist', blocked: true, count: 1, previous_version: 1 }])
    expect(await t.run(() => check('0900000001'))).toEqual([2, true])
    expect(await t.run(() => check('0900000002'))).toEqual([2, false])
  })

  it('test_phone_strings_and_invalid_values', () => {
    expect(normalize_phone(' 090-000.0001 ')).toBe('0900000001')
    expect(normalize_phone('+63 (999) 000-001')).toBe('63999000001')
    for (const value of [900000001, true, '09e001', '+63+999', 'abc', '12', '']) {
      expect(() => normalize_phone(value), String(value)).toThrow()
    }
    expect(parse_numbers(['0900000001', '090-000-0001', 'bad', ''])).toEqual([['0900000001'], [3], 1])
  })

  it('test_api_roles_version_and_import_preview', async () => {
    const { t, auth } = await setUp()
    for (const role of ['leader', 'ads', 'staff']) {
      auth(role)
      expect((await t.request('GET', URL_)).status).toBe(403)
      expect((await t.request('POST', URL_, {})).status).toBe(403)
    }
    auth('accountant')
    const preview = await t.request('POST', URL_, { action: 'preview', numbers: ['0900000001', 'bad'] })
    expect(preview.json.invalid_rows).toEqual([2])
    const data = { version: 1, numbers: ['0900000001'], blocked: true, reason: 'QA' }
    expect((await t.request('POST', URL_, data)).status).toBe(200)
    expect((await t.request('POST', URL_, data)).status).toBe(409)
    expect((await t.request('POST', URL_, { ...data, version: 2, blocked: false })).status).toBe(200)
  })

  it('test_unauthenticated_and_invalid_employee_context_rejected (webcake/blacklist/)', async () => {
    const t = await crmTestApp([app => app.mount(URL_, BlacklistView)])
    expect([401, 403]).toContain((await t.request('GET', URL_, undefined, { cookie: '' })).status)
    // identity.fetch_context raising PermissionDenied('inactive_employee'): ERP refuses the employee.
    t.config.transport = async () => ({ status: 403, body: { code: 'permission_denied', detail: 'inactive_employee' } })
    expect((await t.request('GET', URL_)).status).toBe(403)
  })

  it('lists entries with search, state and pages; Team lists are counts only', async () => {
    const { db, t, blacklist, team, auth } = await setUp()
    writeFileSync(blacklist, JSON.stringify({ version: 3, entries: [
      { phone: '0900000001', blocked: true, reason: 'a' }, { phone: '0900000002', blocked: false, reason: 'b' },
      { phone: '0911111111', blocked: true, reason: 'c' }] }))
    const source = randomUUID()
    await db.query(`INSERT INTO crm_domain_webcakesheetsource (uuid, team_uuid, spreadsheet_id, gid, title, enabled, created_by, created_at,
      last_ok_at, last_error, rows_seen, added_today, kind) VALUES ($1, $2, 's', '0', 'Danh sách đen QA', true, $3, now(),
      '2026-12-03 01:02:03.5+00', '', 0, 0, 'blacklist')`, [source, team, randomUUID()])
    await db.query(`INSERT INTO crm_domain_teamphoneblock (team_uuid, key, first_seen_at) VALUES ($1, '9171234567', '2026-12-03 01:00:00+00'),
      ($1, '9171234568', '2026-12-03 02:00:00+00'), ($2, '0812345678', '2026-12-02 00:00:00+00')`, [team, '00000000-0000-4000-8000-0000000000ff'])
    auth('ceo', { teams: [{ uuid: team, name: 'EDU' }] })
    let r = await t.request('GET', URL_ + '?search=090&state=blocked')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ version: 3, count: 1, results: [{ phone: '0900000001', blocked: true, reason: 'a' }], teams: [
      { team_uuid: team, team_name: 'EDU', count: 2, source: 'sheet', sheet_title: 'Danh sách đen QA', read_at: '2026-12-03T01:02:03.500000Z', error: false, updated_at: '2026-12-03T02:00:00Z' },
      { team_uuid: '00000000-0000-4000-8000-0000000000ff', team_name: '', count: 1, source: 'file', sheet_title: '', read_at: null, error: false, updated_at: '2026-12-02T00:00:00Z' },
    ] })
    expect(Object.keys(r.json)).toEqual(['version', 'count', 'results', 'teams'])
    r = await t.request('GET', URL_ + '?page=2')
    expect(r.json.results).toEqual([])
    expect((await t.request('GET', URL_ + '?page=x')).json).toEqual({ detail: 'Trang không hợp lệ.' })
    expect((await t.request('GET', URL_ + '?state=other')).json).toEqual({ detail: 'Trạng thái blacklist không hợp lệ.' })
    // A Team's own list matches that Team only, by its key (639…/09…/9… meet).
    expect(await t.run(() => check('639171234567', team))).toEqual([3, true])
    expect(await t.run(() => check('639171234567', randomUUID()))).toEqual([3, false])
    writeFileSync(blacklist, 'broken')
    r = await t.request('GET', URL_)
    expect(r).toEqual({ status: 503, json: { detail: 'File blacklist thiếu hoặc hỏng. Đơn mới đang được giữ chờ.' } })
    expect((await t.request('POST', URL_, { action: 'preview', numbers: [] })).json).toEqual({ detail: 'File blacklist thiếu/hỏng.' })
    expect((await t.request('POST', URL_, { version: 3, numbers: ['0900000001'], blocked: true, reason: 'x' })).json)
      .toEqual({ detail: 'File blacklist thiếu/hỏng; cần khôi phục bản trước.' })
  })

  it('update refuses bad input with the Python messages', async () => {
    const { t, auth } = await setUp()
    auth('ceo')
    expect((await t.request('POST', URL_, { version: 1, numbers: ['0900000001'], blocked: 'yes', reason: 'x' })).json)
      .toEqual({ detail: 'Cần trạng thái và lý do thay đổi (tối đa 1.000 ký tự).' })
    expect((await t.request('POST', URL_, { version: 1, numbers: 'x', blocked: true, reason: 'x' })).json)
      .toEqual({ detail: 'Danh sách tối đa 50.000 số, mỗi số là chuỗi.' })
    const bad = await t.request('POST', URL_, { version: 1, numbers: ['0900000001', 'bad'], blocked: true, reason: 'x' })
    expect(bad).toEqual({ status: 400, json: { invalid_rows: ['2'], detail: 'Sửa các số không hợp lệ trước khi lưu.' } })
    const conflict = await t.request('POST', URL_, { version: 7, numbers: ['0900000001'], blocked: true, reason: 'x' })
    expect(conflict).toEqual({ status: 409, json: { detail: 'Dữ liệu đã thay đổi. Xem trước lại trước khi xác nhận.' } })
    const ok = await t.request('POST', URL_, { version: 1, numbers: ['0900000001', '090 000 0001', '0900000002'], blocked: true, reason: ' QA ' })
    expect(ok.json).toEqual({ version: 2, updated: 2, duplicates: 1 })
  })

  it('phone_key and team_key meet the Philippine, Thai and Malaysian forms', () => {
    for (const n of ['639171234567', '09171234567', '9171234567']) expect(phone_key(n)).toBe('9171234567')
    expect(phone_key('66812345678')).toBe('66812345678')
    expect(team_key('66812345678')).toBe('812345678')
    expect(team_key('0812345678')).toBe('812345678')
    expect(team_key('60123456789')).toBe('123456789')
    expect(phone_key(null)).toBe('')
    expect(team_key('')).toBe('')
  })
})
