// Port of crm_domain/test_webcake_form_mapping.py (+ test_brand_new_team_end_to_end.test_ringgit_and_baht_prices_are_read).
// GenericMappingFlowTests reuse DynamicPageTests.setUp (as in webcake_dynamic.test.ts): webcake_test.config and
// webcake_sync.authorize patched to return the synthetic config / ERP context, force_authenticate(token=ctx) as a
// stand-in session bridge, and the full CRM URL map.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App, type Db, type Settings, createApp, memoryCache, runWith, type Runtime, type ViewDef } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type CrmConfig, crmDefaultPermissions, crmErrorBody, crmMiddleware } from '../platform/identity.js'
import { crmTestApp, crmTestDb } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { normalize, parse_combo, validate_fields } from './webcake_form_mapping.js'
import { WebcakeMappingView } from './webcake_mapping_views.js'

const fx = vi.hoisted(() => ({ c: null as any, ctx: null as any, token: null as any }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))
vi.mock('../platform/identity.js', async orig => ({ ...await orig<any>(), sessionBridge: async (ctx: any) => {
  if (!fx.token) return
  ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
  ctx.auth = structuredClone(fx.token)
} }))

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

describe('SelectedComboTests', () => {
  it('test_approved_combos', () => {
    for (const [value, amount, ship] of [['1 váy giá 129k + 25k ship', '129000', '25000'],
      ['2 váy giá 245k (miễn ship)', '245000', '0'], ['3 váy giá 349k (miễn ship)', '349000', '0'],
      ['5 váy = 550k (miễn ship)', '550000', '0'], ['2 sách = 1.299 VND', '1299', null]] as const) {
      const parsed = parse_combo(value)!
      expect(parsed.ambiguous, value).toBe(false)
      expect(parsed.amount, value).toBe(amount)
      expect(parsed.shipping, value).toBe(ship)
    }
  })

  it('test_ambiguous_prices_and_unrelated_field', () => {
    for (const value of ['1 váy giá từ 129k đến 150k', '1 váy giá cũ 199k giá 129k',
      '1 váy giá 129k hoặc 245k', '1 váy giá 129k + 2 USD ship', '1 váy giá -129k', '1 váy giá $129k']) {
      expect(parse_combo(value)!.amount, value).toBeNull()
    }
    expect(parse_combo('Size 90 (11-13kg)')).toBeNull()
  })

  it('test_currency_must_not_be_overridden', () => {
    const p = { fields: { radio: { any_name: '1 váy giá 129k + 25k ship' } }, currency: 'PHP' }
    expect(normalize(p, { default_currency: 'VND' }).reason).toBe('currency_conflict')
  })

  it('test_unknown_generic_product_never_deduced_from_page_or_combo', () => {
    const n = normalize({ product: 'product', currency: 'currency', page_name: 'Váy QA',
      fields: { radio: { radio_input_2: '1 váy giá 129k + 25k ship' } },
      total_price: 10000, shipping_fee: 0 }, { default_currency: 'VND' })
    expect(n.amount).toBe('129000'); expect(n.shipping).toBe('25000')
    expect(n.reason).toBe('missing_product_mapping')
    expect(n.raw_difference).toBe('119000'); expect(n.warnings).toContain('source_shipping_difference')
  })

  it('test_explicit_currency_in_extended_fields_is_not_defaulted', () => {
    const n = normalize({ currency: 'currency', fields: { radio: { currency: 'PHP' } } }, { default_currency: 'VND' })
    expect(n.currency).toBe('PHP'); expect(n.reason).toBe('unsupported_currency')
  })

  it('test_multiple_selections_do_not_fall_back_to_structured_price', () => {
    const n = normalize({ fields: { checkbox: { buy: ['1 váy giá 129k', '2 váy giá 245k'] } }, total_price: 10000 },
      { default_currency: 'VND', structured_price_meaning: 'merchandise' })
    expect(n.amount).toBeNull()
  })

  it('test_bounds_and_no_contact_text_scanning', () => {
    expect(() => validate_fields({ radio: Array(151).fill('x') })).toThrow()
    expect(() => validate_fields({ a: { b: { c: { d: { e: { f: 'x' } } } } } })).toThrow()
    const n = normalize({ fields: { full_name: '1 váy giá 129k', address: '2 váy giá 245k' } }, { default_currency: 'VND' })
    expect(n.amount).toBeNull(); expect(n.attributes).toEqual([])
  })
})

describe('test_brand_new_team_end_to_end (parse_combo part)', () => {
  it('test_ringgit_and_baht_prices_are_read', () => {
    for (const [text, currency, amount] of [['Buy 2 = RM 109 + Free shipping', 'MYR', '109.00'],
      ['Buy 1 = 590 THB + Free shipping', 'THB', '590.00'],
      ['Buy 1 = ฿590 + Free shipping', 'THB', '590.00'],
      ['Buy 1 = S$25 + Free shipping', 'SGD', '25.00'],
      ['Buy 1 = 699 PHP + 80 PHP Shipping', 'PHP', '699.00']]) {
      const parsed = parse_combo(text)!
      expect(parsed.currency, text).toBe(currency)
      expect(PyDecimal.of(parsed.amount!).eq(PyDecimal.of(amount)), text).toBe(true)
      expect(parsed.ambiguous, text).toBe(false)
    }
    expect(parse_combo('Buy 1 = RM 59 or 590 THB')!.ambiguous).toBe(true) // two currencies: never guessed
  })
})

describe('GenericMappingFlowTests', () => {
  const actor = randomUUID()
  async function setUp() {
    const db = await crmTestDb()
    const conn = randomUUID()
    await db.query(`INSERT INTO crm_domain_webcakeemployeeconnection (uuid, key_digest, enabled, organization_id, employee_uuid, team_uuid, policy, created_at)
      VALUES ($1, 'digest-qa', true, 'synthetic', $2, $3, $4, now())`, [conn, randomUUID(), randomUUID(),
      JSON.stringify({ form_mapping: { version: 1, default_currency: 'VND', product_aliases: { 'synthetic new product': 'QA-SKU-1' } } })])
    const t = await forcedApp(db, [['/api/v1/crm/webcake/connections/<uuid:uuid>/mapping/', WebcakeMappingView]])
    return { db, conn, t }
  }

  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.token = null })

  /** DynamicPageTests.setUp + GenericMappingFlowTests.setUp */
  async function setUpFlow() {
    dir = mkdtempSync(join(tmpdir(), 'webcake-generic-'))
    const blacklist = join(dir, 'phone-blacklist.json')
    writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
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
    fx.c = c; fx.ctx = ctx; fx.token = null
    const { register } = await import('./urls.js')
    const { import_existing } = await import('./webcake_dynamic.js')
    const { _impl } = await import('./webcake_test.js')
    const { process_pending } = await import('./webcake_webhook.js')
    _impl.config = async () => fx.c
    const t = await crmTestApp([(app: App) => register(app)], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist } } })
    await t.run(() => import_existing(c))
    c['dynamic_webhook_connections'] = true
    const page = randomUUID()
    Object.assign(payload, { location: `https://www.webcake.me/preview/${page}/`, currency: 'VND', product: 'Synthetic new product' })
    const conn = (await t.db.query<any>('SELECT uuid, policy FROM crm_domain_webcakeemployeeconnection')).rows
    expect(conn.length).toBe(1)
    conn[0].policy.form_mapping = { version: 1, default_currency: 'VND', product_aliases: { 'synthetic new product': 'QA-SKU-1' } }
    await t.db.query('UPDATE crm_domain_webcakeemployeeconnection SET policy = $1 WHERE uuid = $2', [JSON.stringify(conn[0].policy), conn[0].uuid])
    Object.assign(payload, { currency: 'currency', fields: { radio: { arbitrary: '1 váy giá 129k + 25k ship' } } })
    const send = (changes: Record<string, unknown> = {}) =>
      t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + c.token, cookie: '' })
    const process = () => t.run(() => process_pending(c))
    const rows = async (table: string, where = '') => (await t.db.query<any>(`SELECT * FROM ${table} ${where}`)).rows
    const count = async (table: string, where = '') => Number((await t.db.query<any>(`SELECT COUNT(*) AS n FROM ${table} ${where}`)).rows[0].n)
    const only = async (table: string) => { const r = await rows(table); expect(r.length).toBe(1); return r[0] }
    return { t, c, ctx, payload, send, process, rows, count, only }
  }

  it('test_actual_shape_price_and_replay', async () => {
    const s = await setUpFlow()
    for (let i = 0; i < 3; i++) { await s.send(); await s.process() }
    expect(await s.count('crm_domain_order')).toBe(1)
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(129000)
    const receipt = await s.only('crm_domain_webcakewebhookinbox')
    expect(receipt.normalized.shipping).toBe('25000')
    expect(receipt.payload.total_price).toBe(10000)
    expect(receipt.receive_count).toBe(3)
  })

  it('test_missing_product_is_held_but_price_is_visible', async () => {
    const s = await setUpFlow()
    await s.send({ product: 'product' }); await s.process()
    const r = await s.only('crm_domain_webcakewebhookinbox')
    expect(r.reason).toBe('missing_product_mapping'); expect(r.normalized.amount).toBe('129000')
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_pending_enrichment_and_conflict', async () => {
    const s = await setUpFlow()
    delete s.payload.fields
    await s.send({ product: 'product' }); await s.process()
    await s.send({ fields: { radio: { x: '1 váy giá 129k + 25k ship' } } }); await s.process()
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(129000)
    await s.send({ total_price: 99000 }); await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('content_conflict')
    expect(Number((await s.only('crm_domain_webcakereportorder')).amount)).toBe(129000)
  })

  it('test_unknown_price_counts_only_once', async () => {
    const s = await setUpFlow()
    await s.send({ fields: { radio: { x: '1 váy giá từ 129k đến 245k' } } }); await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect((await s.only('crm_domain_webcakereportorder')).amount).toBeNull()
  })

  it('test_manual_confirmation_preserves_checks_and_version', async () => {
    const s = await setUpFlow()
    await s.send({ product: 'product' }); await s.process()
    let row = await s.only('crm_domain_webcakewebhookinbox')
    const url = `/api/v1/crm/webcake/review/${row.uuid}/`
    const body = { version: row.review_version, action: 'confirm_price', amount: '129000', shipping: '25000', reason: 'QA verified selected price' }
    fx.token = { ...s.ctx, employee_uuid: s.c.report_webhook.actor_uuid }
    expect((await s.t.request('POST', url, body)).status).toBe(403)
    fx.token = { ...s.ctx, role: 'accountant', employee_uuid: s.c.report_webhook.actor_uuid }
    expect((await s.t.request('POST', url, body)).status).toBe(200)
    expect((await s.t.request('POST', url, body)).status).toBe(409)
    await s.process(); row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.reason).toBe('missing_product_mapping'); expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_mapping_permissions_version_and_generic_alias', async () => {
    const { db, conn, t } = await setUp()
    const url = `/api/v1/crm/webcake/connections/${conn}/mapping/`
    for (const role of ['leader', 'ads', 'staff']) {
      t.force({ role })
      expect((await t.request('GET', url)).status).toBe(403)
    }
    t.force({ role: 'accountant', employee_uuid: actor })
    const b: any = { version: 1, reason: 'QA confirmed', default_currency: 'VND', product_aliases: { 'váy': 'SKU' } }
    expect((await t.request('POST', url, b)).status).toBe(400)
    b.product_aliases = { 'synthetic new product': 'QA-SKU-1', 'Synthetic product': 'QA-SKU' }
    const ok = await t.request('POST', url, b)
    expect(ok.status).toBe(200)
    expect(ok.json).toEqual({ version: 2, default_currency: 'VND', structured_price_meaning: '', product_aliases: { 'synthetic new product': 'QA-SKU-1', 'synthetic product': 'QA-SKU' } })
    expect((await t.request('POST', url, b)).status).toBe(409)
    const audit = (await db.query<any>("SELECT actor_uuid::text AS actor, object_uuid::text AS obj, reason FROM crm_domain_audit WHERE action = 'webcake.mapping'")).rows
    expect(audit).toEqual([{ actor, obj: conn, reason: 'QA confirmed' }])
  })

  it('mapping: unknown or disabled connection is 404, missing role 403 first', async () => {
    const { db, conn, t } = await setUp()
    t.force({ role: 'ceo', employee_uuid: actor })
    const missing = await t.request('GET', `/api/v1/crm/webcake/connections/${randomUUID()}/mapping/`)
    expect(missing).toEqual({ status: 404, json: { detail: 'No WebcakeEmployeeConnection matches the given query.' } })
    await db.query('UPDATE crm_domain_webcakeemployeeconnection SET enabled = false')
    expect((await t.request('GET', `/api/v1/crm/webcake/connections/${conn}/mapping/`)).status).toBe(404)
    t.force({ role: 'leader' })
    expect((await t.request('GET', `/api/v1/crm/webcake/connections/${randomUUID()}/mapping/`)).json)
      .toEqual({ detail: 'Chỉ CEO/Kế toán được quản lý mapping dùng chung.' })
  })
})
