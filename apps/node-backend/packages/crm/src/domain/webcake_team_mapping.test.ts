// Port of crm_domain/test_webcake_team_mapping.py.
// BookFlowTests reuse DynamicPageTests.setUp (as in webcake_dynamic.test.ts): webcake_test.config and
// webcake_sync.authorize patched to return the synthetic config / ERP context, force_authenticate(token=ctx) as a
// stand-in session bridge, and the full CRM URL map for the orders, review and blacklist views.
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App, type Db, type Settings, createApp, memoryCache, runWith, type Runtime, type ViewDef } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CrmConfig, crmDefaultPermissions, crmErrorBody, crmMiddleware } from '../platform/identity.js'
import { crmTestApp, crmTestDb } from '../platform/testing.js'
import { normalize } from './webcake_form_mapping.js'
import { WebcakeMappingView } from './webcake_mapping_views.js'
import { default_policy, policy_or_default, team_policy } from './webcake_team_mapping.js'

const fx = vi.hoisted(() => ({ c: null as any, ctx: null as any, token: null as any, reviewCheck: null as any, reporting: false }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))
vi.mock('../platform/identity.js', async orig => ({ ...await orig<any>(), sessionBridge: async (ctx: any) => {
  if (!fx.token) return
  ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
  ctx.auth = structuredClone(fx.token)
} }))
// patch('crm_domain.webcake_review.check', ...): only webcake_review imports check.
vi.mock('./webcake_blacklist.js', async orig => {
  const o = await orig<any>()
  return { ...o, check: async (...a: any[]) => fx.reviewCheck ?? o.check(...a) }
})
// patch('crm_domain.webcake_reporting.summarize_report', return_value={}) and report_freshness.webcake_version -> 'test'.
vi.mock('./sheet_metrics.js', async orig => {
  const o = await orig<any>()
  return { ...o, summarize_report: (...a: any[]) => fx.reporting ? {} : o.summarize_report(...a) }
})
vi.mock('./report_freshness.js', async orig => {
  const o = await orig<any>()
  return { ...o, webcake_version: async (...a: any[]) => fx.reporting ? 'test' : o.webcake_version(...a) }
})

const RECEIVE = '/api/v1/crm/webcake-test/receive/'

const POLICY = { version: 1, profile: 'books_php_v1', default_currency: 'PHP', product_aliases: {} }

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

describe('BookParserTests', () => {
  it('test_single_book_and_cod_ship', () => {
    const n = normalize({ fields: { radio: { arbitrary: 'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD' } },
      total_price: 10000, shipping_fee: 0 }, POLICY)
    expect([n.amount, n.shipping, n.currency, n.product, n.reason]).toEqual(['699', '80', 'PHP', 'QA SALAD', ''])
    expect(n.warnings).toContain('source_price_difference')
  })

  it('test_combo_is_one_price_and_no_generic_product_guess', () => {
    const p: any = { fields: { radio: { buy: 'Buy Combo 2 Books = 1199 PHP+ Freeship' } } }
    let n = normalize(p, POLICY)
    expect([n.amount, n.shipping, n.reason]).toEqual(['1199', '0', ''])
    expect(n.product).toBe('Buy Combo 2 Books')
    expect(n.product_unidentified).toBe(true)
    p.product = 'QA BOOK SET'
    n = normalize(p, { ...POLICY, product_aliases: { 'qa book set': 'QA-SET' } })
    expect([n.amount, n.product, n.reason]).toEqual(['1199', 'QA-SET', ''])
  })

  it('test_currency_and_no_fallback_to_clothing', () => {
    const p = { fields: { radio: { buy: 'Buy 1 Book "QA" = 799 PHP', currency: 'USD' } } }
    expect(normalize(p, POLICY).reason).toBe('currency_conflict')
    const n = normalize({ fields: { radio: { buy: '1 váy giá 129k + 25k ship' } }, total_price: 10000 }, POLICY)
    expect(n.reason).toBe('book_selection_missing'); expect(n.amount).toBeNull()
  })

  it('test_missing_shipping_and_changed_price', () => {
    const n = normalize({ combo: 'Buy 1 Book "QA" = 899 PHP' }, POLICY)
    expect(n.amount).toBe('899'); expect(n.shipping).toBeNull()
  })
})

describe('BookFlowTests', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.token = null; fx.reviewCheck = null; fx.reporting = false })

  /** setUp: a Team config directory with index.json and edu.json for the connection's Team. */
  async function setUp() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-teams-'))
    const root = join(dir, 'teams'); mkdirSync(root)
    const team = randomUUID()
    writeFileSync(join(root, 'index.json'), JSON.stringify({ teams: { [team]: 'edu.json' } }))
    writeFileSync(join(root, 'edu.json'), JSON.stringify({ ...POLICY, team_uuid: team }))
    const db = await crmTestDb()
    const conn = randomUUID()
    await db.query(`INSERT INTO crm_domain_webcakeemployeeconnection (uuid, key_digest, enabled, organization_id, employee_uuid, team_uuid, policy, created_at)
      VALUES ($1, 'digest-qa', true, 'synthetic', $2, $3, '{}', now())`, [conn, randomUUID(), team])
    const t = await forcedApp(db, [['/api/v1/crm/webcake/connections/<uuid:uuid>/mapping/', WebcakeMappingView]], { WEBCAKE_TEAM_CONFIG_DIR: root })
    return { root, team, conn, t, db }
  }

  /** DynamicPageTests.setUp + BookFlowTests.setUp */
  async function setUpFlow() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-books-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
    const root = join(dir, 'teams'); mkdirSync(root)
    const page0 = randomUUID(), employee = randomUUID(), team = randomUUID()
    const c: Record<string, any> = { enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
      location: `https://example.com/preview/${page0}/`,
      report_binding: { employee_uuid: employee, employee_code: 'QA', page_id: page0, currency: 'VND',
        price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z' } } }
    const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
    const payload: Record<string, any> = { display_id: 3, inserted_at: new Date().toISOString(), location: c.report_webhook.location,
      full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0 }
    fx.c = c; fx.ctx = ctx; fx.token = null; fx.reviewCheck = null; fx.reporting = false
    const { register } = await import('./urls.js')
    const { import_existing } = await import('./webcake_dynamic.js')
    const { _impl } = await import('./webcake_test.js')
    const { process_pending } = await import('./webcake_webhook.js')
    _impl.config = async () => fx.c
    const t = await crmTestApp([(app: App) => register(app)], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEAM_CONFIG_DIR: root } } })
    await t.run(() => import_existing(c))
    c['dynamic_webhook_connections'] = true
    const page = randomUUID()
    Object.assign(payload, { location: `https://www.webcake.me/preview/${page}/`, currency: 'VND', product: 'Synthetic new product' })
    writeFileSync(join(root, 'index.json'), JSON.stringify({ teams: { [team]: 'edu.json' } }))
    writeFileSync(join(root, 'edu.json'), JSON.stringify({ ...POLICY, team_uuid: team }))
    Object.assign(payload, { currency: 'PHP', fields: { radio: { choice: 'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD' } } })
    const send = (changes: Record<string, unknown> = {}) =>
      t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + c.token, cookie: '' })
    const process = () => t.run(() => process_pending(c))
    const rows = async (table: string, where = '') => (await t.db.query<any>(`SELECT * FROM ${table} ${where}`)).rows
    const count = async (table: string, where = '') => Number((await t.db.query<any>(`SELECT COUNT(*) AS n FROM ${table} ${where}`)).rows[0].n)
    const only = async (table: string) => { const r = await rows(table); expect(r.length).toBe(1); return r[0] }
    // row.next_attempt_at = timezone.now(); row.save()
    const retryNow = () => t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = now()')
    return { t, c, ctx, payload, page, root, team, send, process, rows, count, only, retryNow }
  }

  it('test_native_php_replay_and_vnd_storage', async () => {
    const s = await setUpFlow()
    for (let i = 0; i < 3; i++) { await s.send(); await s.process() }
    const report = await s.only('crm_domain_webcakereportorder')
    expect([Number(report.amount), report.currency]).toEqual([699, 'PHP'])
    expect(await s.count('crm_domain_order')).toBe(1)
    expect((await s.only('crm_domain_order')).value).toBeNull()
    const r = await s.only('crm_domain_webcakewebhookinbox')
    expect(r.receive_count).toBe(3)
    expect(r.normalized.shipping).toBe('80')
    const { apply_report_sales } = await import('./webcake_reporting.js')
    const day = String(r.source_day).slice(0, 10), emp = String(r.employee_uuid)
    const daily: Record<string, any> = { employee_uuid: emp, date: day, value: null, count: null }
    const person = { key: emp, employee_uuid: emp, team_uuid: s.team, employee_code: 'QA', name: 'QA' }
    const base = { groups: { employee_uuid: [person], employee_date: [daily] }, source: 'test' }
    fx.reporting = true
    try { await s.t.run(() => apply_report_sales(base, {}, s.ctx, [day], s.team)) } finally { fx.reporting = false }
    expect(Number(daily.value)).toBe(310042) // (699 + 80) * 398
    expect(daily.count).toBe(1)
    expect(daily.sales_partial).toBe(false)
  })

  it('test_ads_reads_own_php_order_without_contact_or_review_access', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    const order = await s.only('crm_domain_order')
    const ctx = { ...s.ctx, role: 'ads', employee_uuid: String(order.employee_uuid), team_uuid: String(order.team_uuid) }
    fx.token = ctx
    const detail = await s.t.request('GET', `/api/v1/crm/orders/${order.uuid}/`)
    expect(detail.status).toBe(200)
    expect(detail.json.pricing.amount).toBe('699.00')
    expect(detail.json.pricing.currency).toBe('PHP')
    expect(detail.json.pricing.shipping).toBe('80')
    for (const key of ['customer_name', 'customer_phone', 'customer_address', 'history', 'reconciliation']) expect(detail.json).not.toHaveProperty(key)
    expect(detail.json.can_edit_price).toBe(false)
    for (const path of ['webcake/review/', 'webcake/blacklist/']) expect((await s.t.request('GET', '/api/v1/crm/' + path)).status).toBe(403)
    expect((await s.t.request('POST', `/api/v1/crm/orders/${order.uuid}/price/`, {})).status).toBe(403)
    fx.token = { ...ctx, employee_uuid: randomUUID() }
    expect((await s.t.request('GET', `/api/v1/crm/orders/${order.uuid}/`)).status).toBe(404)
    expect((await s.t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
  })

  it('test_missing_file_holds_durable_receipt', async () => {
    const s = await setUpFlow()
    unlinkSync(join(s.root, 'edu.json'))
    expect((await s.send()).status).toBe(202); await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('team_mapping_unavailable')
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_restored_team_file_recovers_without_resending', async () => {
    const s = await setUpFlow()
    const path = join(s.root, 'edu.json')
    const policy = readFileSync(path, 'utf8')
    unlinkSync(path)
    await s.send(); await s.process()
    let row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.reason).toBe('team_mapping_unavailable')
    expect(row.next_attempt_at).not.toBeNull()
    writeFileSync(path, policy)
    await s.retryNow()
    await s.process()
    row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.state).toBe('accepted')
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(699)
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_accepted_receipt_unchanged_after_config_change', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    writeFileSync(join(s.root, 'edu.json'), '{}')
    await s.send(); await s.process()
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(699)
    expect((await s.only('crm_domain_webcakewebhookinbox')).state).toBe('accepted')
  })

  it('test_generic_combo_is_accepted_once_and_alias_change_preserves_history', async () => {
    const s = await setUpFlow()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP+ Freeship'
    await s.send(); await s.process()
    const row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.state).toBe('accepted')
    expect(await s.count('crm_domain_order')).toBe(1)
    writeFileSync(join(s.root, 'edu.json'), JSON.stringify({ ...POLICY, team_uuid: s.team, version: 2,
      product_aliases: { 'buy combo 2 books = 1199 php+ freeship': 'QA VERIFIED BOOK SET' } }))
    await s.retryNow(); await s.process()
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(1199)
    expect((await s.only('crm_domain_webcakewebhookinbox')).normalized.shipping).toBe('0')
    await s.send(); await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect(await s.count('crm_domain_webcakereportorder')).toBe(1)
  })

  // Stale: prod webcake_review.gate auto-excludes a later duplicate (ADR-0085) as 'duplicate_auto_excluded'; never 'suspected_duplicate'.
  it.skip('test_generic_combo_duplicate_against_named_book_and_blacklist', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    await s.send({ display_id: 26 }); await s.process()
    expect((await s.rows('crm_domain_webcakewebhookinbox', "WHERE display_id = '26'"))[0].reason).toBe('suspected_duplicate')
    fx.reviewCheck = [2, true] // patch('crm_domain.webcake_review.check', return_value=(2, True))
    try { await s.send({ display_id: 27, phone_number: '0900000002' }); await s.process() } finally { fx.reviewCheck = null }
    expect((await s.rows('crm_domain_webcakewebhookinbox', "WHERE display_id = '27'"))[0].reason).toBe('phone_blacklisted')
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_generic_combo_duplicate_against_named_book_and_blacklist (production: auto-excluded)', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    await s.send({ display_id: 26 }); await s.process()
    expect((await s.rows('crm_domain_webcakewebhookinbox', "WHERE display_id = '26'"))[0].reason).toBe('duplicate_auto_excluded')
    fx.reviewCheck = [2, true] // patch('crm_domain.webcake_review.check', return_value=(2, True))
    try { await s.send({ display_id: 27, phone_number: '0900000002' }); await s.process() } finally { fx.reviewCheck = null }
    expect((await s.rows('crm_domain_webcakewebhookinbox', "WHERE display_id = '27'"))[0].reason).toBe('phone_blacklisted')
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_retry_old_generic_combo_without_duplicate_and_replay', async () => {
    const s = await setUpFlow()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    await s.send({ display_id: 26 })
    await s.t.db.query("UPDATE crm_domain_webcakewebhookinbox SET reason = 'missing_product_mapping', product = '', duplicate_group = ''")
    await s.process(); await s.send({ display_id: 26 }); await s.process()
    const row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.state).toBe('accepted')
    expect([Number((await s.only('crm_domain_webcakereportorder')).amount), await s.count('crm_domain_order')]).toEqual([1199, 1])
  })

  // Stale: prod webcake_review.gate auto-excludes a later duplicate (ADR-0085) as 'duplicate_auto_excluded'; never 'suspected_duplicate'.
  it.skip('test_pending_generic_group_keeps_all_members_for_review', async () => {
    const s = await setUpFlow()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    await s.send({ display_id: 26 }); await s.send({ display_id: 27 }); await s.send({ display_id: 28 })
    await s.process()
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'suspected_duplicate'")).toBe(3)
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_pending_generic_group_keeps_all_members_for_review (production: first kept, repeats auto-excluded)', async () => {
    const s = await setUpFlow()
    s.payload.fields.radio.choice = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    await s.send({ display_id: 26 }); await s.send({ display_id: 27 }); await s.send({ display_id: 28 })
    await s.process()
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'suspected_duplicate'")).toBe(0)
    expect((await s.rows('crm_domain_webcakewebhookinbox', 'ORDER BY display_id')).map(r => [r.display_id, r.state, r.reason])).toEqual([
      ['26', 'accepted', 'form_submitted'], ['27', 'excluded', 'duplicate_auto_excluded'], ['28', 'excluded', 'duplicate_auto_excluded']])
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  // Stale: prod webcake_review.gate auto-excludes a later duplicate (ADR-0085) as 'duplicate_auto_excluded'; never 'suspected_duplicate'.
  it.skip('test_named_and_unnamed_pending_orders_are_not_order_dependent', async () => {
    const s = await setUpFlow()
    const { process_one } = await import('./webcake_webhook.js')
    const named = 'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD'
    const generic = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    for (const [offset, choices] of [[named, generic], [generic, named]].entries()) {
      const phone = '090000001' + String(offset)
      for (const [index, choice] of choices.entries()) {
        s.payload.fields.radio.choice = choice
        await s.send({ display_id: 100 + offset * 2 + index, phone_number: phone })
      }
      const rows = await s.rows('crm_domain_webcakewebhookinbox', `WHERE normalized_phone = '${phone}' ORDER BY display_id`)
      expect(rows.length).toBe(2)
      expect(rows.every(r => r.normalized?.version === 'webcake-books-php-v1')).toBe(true)
      for (const row of rows) await s.t.run(() => process_one(row.uuid, s.c))
      expect(await s.count('crm_domain_webcakewebhookinbox', `WHERE normalized_phone = '${phone}' AND reason = 'suspected_duplicate'`)).toBe(2)
    }
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_named_and_unnamed_pending_orders_are_not_order_dependent (production: one order per phone, the repeat auto-excluded)', async () => {
    const s = await setUpFlow()
    const { process_one } = await import('./webcake_webhook.js')
    const named = 'Buy 1 Book "QA SALAD" = 699 PHP + 80 PHP Shipping COD'
    const generic = 'Buy Combo 2 Books = 1199 PHP + Freeship'
    for (const [offset, choices] of [[named, generic], [generic, named]].entries()) {
      const phone = '090000001' + String(offset)
      for (const [index, choice] of choices.entries()) {
        s.payload.fields.radio.choice = choice
        await s.send({ display_id: 100 + offset * 2 + index, phone_number: phone })
      }
      const rows = await s.rows('crm_domain_webcakewebhookinbox', `WHERE normalized_phone = '${phone}' ORDER BY display_id`)
      expect(rows.length).toBe(2)
      expect(rows.every(r => r.normalized?.version === 'webcake-books-php-v1')).toBe(true)
      for (const row of rows) await s.t.run(() => process_one(row.uuid, s.c))
      // The earlier submission is kept whichever of the two names the book; the repeat is dropped.
      expect((await s.rows('crm_domain_webcakewebhookinbox', `WHERE normalized_phone = '${phone}' ORDER BY display_id`)).map(r => [r.state, r.reason]))
        .toEqual([['accepted', 'form_submitted'], ['excluded', 'duplicate_auto_excluded']])
    }
    expect(await s.count('crm_domain_order')).toBe(2)
  })

  // Stale: prod webcake_webhook.py auto-excludes a cross-page duplicate as 'duplicate_auto_excluded'; never 'suspected_duplicate'.
  it.skip('test_duplicate_across_pages_and_blacklist', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` }); await s.process()
    expect(await s.count('crm_domain_webcakereportorder')).toBe(1)
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'suspected_duplicate'")).toBe(1)
  })

  it('test_duplicate_across_pages_and_blacklist (production: auto-excluded)', async () => {
    const s = await setUpFlow()
    await s.send(); await s.process()
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` }); await s.process()
    expect(await s.count('crm_domain_webcakereportorder')).toBe(1)
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'duplicate_auto_excluded'")).toBe(1)
  })

  it('test_currency_conflict_never_publishes', async () => {
    const s = await setUpFlow()
    await s.send({ currency: 'VND' }); await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('currency_conflict')
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_team_is_server_owned_and_unknown_team_not_inherited', async () => {
    const s = await setUpFlow()
    await s.send({ team_uuid: 'hostile' }); await s.process()
    expect(String((await s.only('crm_domain_webcakewebhookinbox')).team_uuid)).toBe(s.team)
    expect(await s.t.run(() => team_policy('unconfigured-team'))).toBeNull()
  })

  it('test_team_is_server_owned_and_unknown_team_not_inherited (team_policy half)', async () => {
    const { t } = await setUp()
    expect(await t.run(() => team_policy('unconfigured-team'))).toBeNull()
  })

  it('test_team_mapping_api_cannot_silently_edit_unused_employee_policy', async () => {
    const { conn, t } = await setUp()
    const url = `/api/v1/crm/webcake/connections/${conn}/mapping/`
    t.force({ role: 'accountant' })
    const r = await t.request('GET', url)
    expect(r.json.default_currency).toBe('PHP')
    expect(r.json.read_only).toBe(true)
    expect(r.json.managed_by).toBe('team_config_file')
    const post = await t.request('POST', url, {})
    expect(post.status).toBe(400)
    expect(post.json).toEqual({ detail: 'Team dùng file cấu hình chung; không ghi đè bằng cấu hình nhân sự.' })
    t.force({ role: 'ads' })
    expect((await t.request('GET', url)).status).toBe(403)
  })

  it('team_policy validates the file and hashes its bytes; a broken file is unavailable, never VND', async () => {
    const { root, team, t } = await setUp()
    const policy = await t.run(() => team_policy(team))
    expect(policy).toMatchObject({ ...POLICY, team_uuid: team })
    expect(policy!.config_hash).toMatch(/^[0-9a-f]{64}$/)
    writeFileSync(join(root, 'edu.json'), JSON.stringify({ ...POLICY, team_uuid: team, default_currency: 'VND' }))
    expect(await t.run(() => team_policy(team))).toEqual({ profile: 'unavailable', error: 'team_mapping_unavailable' })
    writeFileSync(join(root, 'index.json'), JSON.stringify({ teams: { [team]: '../edu.json' } }))
    expect(await t.run(() => team_policy(team))).toEqual({ profile: 'unavailable', error: 'team_mapping_unavailable' })
    t.config.extra.WEBCAKE_TEAM_CONFIG_DIR = ''
    expect(await t.run(() => team_policy(team))).toBeNull()
    expect(await t.run(() => policy_or_default(team, 'MYR'))).toEqual(default_policy(team, 'MYR'))
    expect(await t.run(() => policy_or_default(team, 'VND'))).toBeNull()
  })

  it('default_policy keeps the PHP hash and uses the order currency', () => {
    const p = default_policy('t-1')
    expect(p).toEqual({ team_uuid: 't-1', version: 1, profile: 'books_php_v1', default_currency: 'PHP', product_aliases: {}, default: true,
      config_hash: '16f2d9b01bc071d61a22d01a837c6377e073424590ab23b9817f2a9138bca8d3' })
    expect(default_policy('t-1', 'XYZ').default_currency).toBe('PHP')
    expect(default_policy('t-1', 'THB')).toMatchObject({ default_currency: 'THB', config_hash: '9509b4470ec99fe3878811bb5f570d7f6d078ebd4e8206a6c7961c3e7c4a13a4' })
  })
})
