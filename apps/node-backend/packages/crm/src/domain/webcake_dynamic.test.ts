// Port of crm_domain/test_webcake_dynamic.py (DynamicPageTests). WebhookTests.setUp is rebuilt here: a synthetic
// webhook configuration, an ERP context, webcake_test.config and webcake_sync.authorize patched to return them.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

const fx = vi.hoisted(() => ({ c: null as any, ctx: null as any, token: null as any }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))
// force_authenticate(token=...): the given context is request.auth as is.
vi.mock('../platform/identity.js', async orig => ({ ...await orig<any>(), sessionBridge: async (ctx: any) => {
  if (!fx.token) return
  ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
  ctx.auth = structuredClone(fx.token)
} }))

const { WebcakeConnectionsView, import_existing, key_digest, page_identity } = await import('./webcake_dynamic.js')
const { WebcakeTestReceiveView, _impl } = await import('./webcake_test.js')
const { process_pending } = await import('./webcake_webhook.js')
_impl.config = async () => fx.c // patch('crm_domain.webcake_test.config', return_value=self.c)

const RECEIVE = '/api/v1/crm/webcake-test/receive/'
const CONNECTIONS = '/api/v1/crm/webcake/connections/'

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.token = null })

/** WebhookTests.setUp + DynamicPageTests.setUp */
async function setUp() {
  dir = mkdtempSync(join(tmpdir(), 'webcake-dynamic-'))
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
  fx.c = c
  fx.ctx = ctx
  const t = await crmTestApp([(app: App) => {
    app.mount(CONNECTIONS, WebcakeConnectionsView)
    app.mount(RECEIVE, WebcakeTestReceiveView)
  }], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist } } })
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  await t.run(() => import_existing(c))
  c['dynamic_webhook_connections'] = true
  const page = randomUUID()
  Object.assign(payload, { location: `https://www.webcake.me/preview/${page}/`, currency: 'VND', product: 'Synthetic new product' })
  const send = (changes: Record<string, unknown> = {}) =>
    t.request('POST', RECEIVE, { ...payload, ...changes }, { authorization: 'Bearer ' + c.token, cookie: '' })
  const process = () => t.run(() => process_pending(c))
  const rows = async (table: string, where = '') => (await t.db.query(`SELECT * FROM ${table} ${where}`)).rows
  const count = async (table: string, where = '') => Number((await t.db.query(`SELECT COUNT(*) AS n FROM ${table} ${where}`)).rows[0].n)
  const only = async (table: string) => { const r = await rows(table); expect(r.length).toBe(1); return r[0] }
  const report = async () => {
    const r = (await t.db.query(`SELECT o.*, b.employee_uuid AS b_employee_uuid, b.date_from AS b_date_from, b.reporting_enabled AS b_reporting_enabled,
      s.source_created_at AS s_source_created_at FROM crm_domain_webcakereportorder o
      JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id`)).rows
    expect(r.length).toBe(1)
    return r[0]
  }
  return { t, c, ctx, payload, page, send, process, rows, count, only, report }
}

describe('DynamicPageTests', () => {
  it('test_new_page_reuses_owner_and_cutover_and_replay', async () => {
    const s = await setUp()
    for (let i = 0; i < 3; i++) {
      expect([200, 202]).toContain((await s.send()).status)
      await s.process()
    }
    expect(await s.count('crm_domain_webcakeconnectedpage')).toBe(2)
    expect(await s.count('crm_domain_webcakewebhookinbox')).toBe(1)
    expect(await s.count('crm_domain_order')).toBe(1)
    const report = await s.report()
    expect(Number(report.amount)).toBe(10000)
    expect(String(report.b_employee_uuid)).toBe(s.c.report_webhook.report_binding.employee_uuid)
    expect(String(report.b_date_from)).toBe('2026-01-01')
  })

  it('test_same_order_id_different_pages', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/`, phone_number: '0900000002' })
    await s.process()
    expect(await s.count('crm_domain_order')).toBe(2)
  })

  it('test_two_employees_and_owner_conflict', async () => {
    const s = await setUp()
    const first = await s.only('crm_domain_webcakeemployeeconnection')
    const policy = structuredClone(first.policy)
    const employee = randomUUID()
    policy.report_binding.employee_uuid = employee
    policy.report_binding.employee_code = 'QA_B'
    await s.t.db.query(`INSERT INTO crm_domain_webcakeemployeeconnection (uuid, key_digest, enabled, organization_id, employee_uuid, team_uuid, policy, created_at)
      VALUES ($1, $2, true, $3, $4, $5, $6, now())`, [randomUUID(), key_digest('second-'.repeat(10)), first.organization_id, employee, first.team_uuid, JSON.stringify(policy)])
    s.ctx.employees.push({ uuid: employee, team_uuid: String(first.team_uuid) })
    await s.send(); await s.process()
    s.c.token = 'second-'.repeat(10)
    const held = await s.send()
    expect(held.json.reason).toBe('page_owner_conflict')
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/`, phone_number: '0900000002' })
    await s.process()
    expect(await s.count('crm_domain_order')).toBe(2)
    expect(await s.count('crm_domain_webcakeunresolveddelivery')).toBe(1)
    expect(String((await s.rows('crm_domain_webcakeconnectedpage', `WHERE page_id = '${s.page}'`))[0].connection_id)).toBe(String(first.uuid))
  })

  it('test_missing_or_conflicting_identity_durably_held', async () => {
    const s = await setUp()
    expect((await s.send({ location: 'https://example.com/sales' })).json.reason).toBe('missing_page_identity')
    expect((await s.send({ page_id: randomUUID() })).json.reason).toBe('conflicting_page_identity')
    expect(await s.count('crm_domain_webcakeunresolveddelivery')).toBe(2)
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_malformed_url_durably_held', async () => {
    const s = await setUp()
    expect((await s.send({ location: 'https://[' })).json.reason).toBe('invalid_page_location')
    expect(await s.count('crm_domain_webcakeunresolveddelivery')).toBe(1)
  })

  it('test_url_change_with_same_page_id_and_key_rotation', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    await s.t.db.query('UPDATE crm_domain_webcakeemployeeconnection SET key_digest = $1', [key_digest('rotated-'.repeat(10))])
    expect((await s.send()).status).toBe(401)
    s.c.token = 'rotated-'.repeat(10)
    expect((await s.send({ page_id: s.page, location: 'https://example.com/new-url' })).status).toBe(200)
    await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
  })

  it('test_missing_product_never_inherits_pilot_product', async () => {
    const s = await setUp()
    await s.send({ product: '' }); await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('missing_product_mapping')
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_missing_price_counts_order_without_fake_zero', async () => {
    const s = await setUp()
    await s.send({ total_price: null }); await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect((await s.report()).amount).toBeNull()
  })

  // Stale in the prod image too: prod webcake_webhook.py (ADR-0108) reads PHP on a dynamic page without form mapping with
  // default_policy, whose unsure read is held as 'team_mapping_unavailable' (not 'unsupported_currency').
  it.skip('test_non_vnd_and_missing_currency_held', async () => {
    const s = await setUp()
    for (const [currency, reason] of [['PHP', 'unsupported_currency'], ['', 'currency_unverified']]) {
      await s.send({ currency })
      await s.process()
      const row = await s.only('crm_domain_webcakewebhookinbox')
      expect(row.reason).toBe(reason)
      expect(row.processed_at).not.toBeNull()
      // QA fixture only; evidence is protected in the application.
      await s.t.db.query('DELETE FROM crm_domain_webcakedeliveryevidence')
      await s.t.db.query('DELETE FROM crm_domain_webcakewebhookinbox')
    }
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  // Stale in the prod image too: prod webcake_webhook.py (ADR-0085) auto-excludes a later duplicate as
  // 'duplicate_auto_excluded'; no receipt is left as 'suspected_duplicate'.
  it.skip('test_duplicate_across_pages_preserves_existing_money', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` })
    await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'suspected_duplicate'")).toBeGreaterThan(0)
  })

  // Prod behaviour (variant of the stale test above): PHP is held for the Team price setup, no currency is unverified.
  it('test_non_vnd_and_missing_currency_held (prod: ADR-0108 default policy)', async () => {
    const s = await setUp()
    for (const [currency, reason] of [['PHP', 'team_mapping_unavailable'], ['', 'currency_unverified']]) {
      await s.send({ currency })
      await s.process()
      const row = await s.only('crm_domain_webcakewebhookinbox')
      expect(row.state).toBe('pending')
      expect(row.reason).toBe(reason)
      expect(row.next_attempt_at).not.toBeNull()
      await s.t.db.query('DELETE FROM crm_domain_webcakedeliveryevidence')
      await s.t.db.query('DELETE FROM crm_domain_webcakewebhookinbox')
    }
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  // Prod behaviour (variant of the stale test above): the repeat on another page is auto-excluded, money kept once.
  it('test_duplicate_across_pages_preserves_existing_money (prod: duplicate_auto_excluded)', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    await s.send({ location: `https://www.webcake.me/preview/${randomUUID()}/` })
    await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect(Number((await s.report()).amount)).toBe(10000)
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE reason = 'suspected_duplicate'")).toBe(0)
    expect(await s.count('crm_domain_webcakewebhookinbox', "WHERE state = 'excluded' AND reason = 'duplicate_auto_excluded'")).toBe(1)
  })

  it('test_invalid_employee_cannot_publish', async () => {
    const s = await setUp()
    await s.send(); s.ctx.employees = []; await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).reason).toBe('permission_denied')
    expect(await s.count('crm_domain_order')).toBe(0)
  })

  it('test_draft_does_not_wait_for_currency', async () => {
    const s = await setUp()
    await s.send({ status: 'Draft form', currency: '' }); await s.process()
    const row = await s.only('crm_domain_webcakewebhookinbox')
    expect(row.state).toBe('excluded')
    expect(row.reason).toBe('draft_form')
  })

  it('test_old_page_import_does_not_change_policy', async () => {
    const s = await setUp()
    const original = s.c.report_webhook
    const stored = (await s.rows('crm_domain_webcakeconnectedpage', `WHERE page_id = '${original.report_binding.page_id}'`))[0]
    expect(stored.config).toEqual(original)
  })

  it('test_refresh_uses_verified_registry_timezone_not_stale_bootstrap', async () => {
    const s = await setUp()
    const old = await s.only('crm_domain_webcakeconnectedpage')
    old.config.source_timezone = 'Asia/Ho_Chi_Minh'
    await s.t.db.query('UPDATE crm_domain_webcakeconnectedpage SET config = $1 WHERE page_id = $2', [JSON.stringify(old.config), old.page_id])
    await s.t.run(() => import_existing(s.c, { refresh: true }))
    expect((await s.only('crm_domain_webcakeemployeeconnection')).policy.source_timezone).toBe('Asia/Ho_Chi_Minh')
    const stamp = new Date(); stamp.setMilliseconds(0)
    const local = new Date(stamp.getTime() + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
    const day = new Date(stamp.getTime() + 7 * 3_600_000).toISOString().slice(0, 10)
    await s.send({ inserted_at: local, total_price: 350000, status: 'New form', product: 'Synthetic garment', currency: 'VND' })
    await s.process()
    expect((await s.only('crm_domain_webcakewebhookinbox')).state).toBe('accepted')
    const report = await s.report()
    expect(new Date(String(report.s_source_created_at).replace(' ', 'T').replace(/\+00$/, 'Z')).getTime()).toBe(stamp.getTime())
    expect(Number(report.amount)).toBe(350000)
    expect(report.date).toBe(day)
    await s.send({ inserted_at: local, total_price: 350000, status: 'New form', product: 'Synthetic garment', currency: 'VND' })
    await s.process()
    expect(await s.count('crm_domain_webcakereportorder')).toBe(1)
  })

  it('test_local_midnight_group_and_explicit_utc_share_source_day', async () => {
    const s = await setUp()
    const { identity } = await import('./webcake_review.js')
    const connection = await s.only('crm_domain_webcakeemployeeconnection')
    const c = { ...connection.policy, dynamic_page: true, source_timezone: 'Asia/Ho_Chi_Minh' }
    const local = await s.t.run(() => identity(c, { ...s.payload, inserted_at: '2026-11-05 00:01:00' }))
    const utc = await s.t.run(() => identity(c, { ...s.payload, inserted_at: '2026-11-04T17:01:00Z' }))
    expect(local.duplicate_group).toBe(utc.duplicate_group)
    expect(String(local.source_day)).toBe('2026-11-05')
  })

  it('test_owner_without_cutover_stores_order_but_does_not_switch_reports', async () => {
    const s = await setUp()
    const connection = await s.only('crm_domain_webcakeemployeeconnection')
    delete connection.policy.report_binding
    await s.t.db.query('UPDATE crm_domain_webcakeemployeeconnection SET policy = $1 WHERE uuid = $2', [JSON.stringify(connection.policy), connection.uuid])
    await s.send(); await s.process()
    expect(await s.count('crm_domain_order')).toBe(1)
    expect((await s.report()).b_reporting_enabled).toBe(false)
  })

  it('test_internal_status_scope_and_redaction', async () => {
    const s = await setUp()
    await s.send()
    fx.token = { ...s.ctx, employee_uuid: s.c.report_webhook.report_binding.employee_uuid }
    const response = await s.t.request('GET', CONNECTIONS)
    expect(response.status).toBe(200)
    expect(response.text).not.toContain('key_digest')
    expect(response.text).not.toContain('phone_number')
    expect(response.json.pages.length).toBeGreaterThan(0)
    fx.token = { ...s.ctx, teams: [] }
    expect((await s.t.request('GET', CONNECTIONS)).json.pages).toEqual([])
    fx.token = { role: 'staff' }
    expect((await s.t.request('GET', CONNECTIONS)).status).toBe(403)
  })

  it('test_bootstrap_prefers_active_page_without_enabling_old_disabled_page', async () => {
    const s = await setUp()
    const c = structuredClone(s.c)
    delete c.dynamic_webhook_connections
    c.token = 'another-employee-'.repeat(5)
    c.report_webhook.report_binding.page_id = randomUUID()
    c.report_webhook.publish_enabled = false
    const active = structuredClone(c.report_webhook)
    active.report_binding.page_id = randomUUID()
    active.publish_enabled = true
    c.report_webhook.additional_pages = [active]
    await s.t.run(() => import_existing(c))
    const created = (await s.rows('crm_domain_webcakeemployeeconnection', `WHERE key_digest = '${key_digest(c.token)}'`))[0]
    expect(created.policy.publish_enabled).toBe(true)
    const old = (await s.rows('crm_domain_webcakeconnectedpage', `WHERE page_id = '${c.report_webhook.report_binding.page_id}'`))[0]
    expect(old.config.publish_enabled).toBe(false)
  })
})

describe('ConcurrentDynamicPageTests', () => {
  it.todo('ConcurrentWebhookTests with DynamicPageTests.setUp (needs two PostgreSQL connections racing on row locks; PGlite has one)')
})

describe('webcake_dynamic port checks', () => {
  it('page_identity reads the preview URL and rejects conflicting ids', () => {
    const id = randomUUID()
    expect(page_identity({ location: `https://www.webcake.me/preview/${id}/` })).toEqual([id, null])
    expect(page_identity({ location: `https://www.webcake.me/preview/${id.toUpperCase()}` })).toEqual([id, null])
    expect(page_identity({ page_id: id.replace(/-/g, '') })).toEqual([id, null])
    expect(page_identity({ page_id: 'x' })).toEqual([null, 'invalid_page_identity'])
    expect(page_identity({ location: 'https://[' })).toEqual([null, 'invalid_page_location'])
    expect(page_identity({ location: 'https://example.com/a' })).toEqual([null, 'missing_page_identity'])
    expect(page_identity({ page_id: randomUUID(), location: `https://www.webcake.me/preview/${id}/` })).toEqual([null, 'conflicting_page_identity'])
  })
})
