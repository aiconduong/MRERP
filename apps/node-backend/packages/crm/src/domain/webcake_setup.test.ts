// Port of crm_domain/test_webcake_setup.py (SetupTests). WebhookTests.setUp gives the synthetic webhook configuration
// and ERP context; webcake_setup.config / webcake_team_mapping.team_policy are patched as in Python.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

const fx = vi.hoisted(() => ({ c: null as any, policy: null as any, ctx: null as any }))
// force_authenticate(token=ctx): the ERP context is taken as is (no role validation by the session bridge).
vi.mock('../platform/identity.js', async orig => ({ ...await orig<any>(), sessionBridge: async (ctx: any) => {
  ctx.user = { isAuthenticated: true, id: 'forced', perms: new Set(), hasPerm: () => false }
  ctx.auth = structuredClone(fx.ctx)
} }))
vi.mock('./webcake_team_mapping.js', async orig => ({ ...await orig<any>(), team_policy: async () => fx.policy }))
vi.mock('./webcake_sync.js', async orig => ({ ...await orig<any>(), authorize: async () => structuredClone(fx.ctx) }))

const { WebcakeSetupView, ZONE } = await import('./webcake_setup.js')
const { WebcakeTestReceiveView, _impl } = await import('./webcake_test.js')
_impl.config = async () => fx.c // patch('crm_domain.webcake_test.config') and patch('crm_domain.webcake_setup.config')
const { localDateOf } = await import('../../../core/src/extra/crm-webcake-c-time.js')

const SETUP = '/api/v1/crm/webcake/setup/'
const RECEIVE = '/api/v1/crm/webcake-test/receive/'
const ready = existsSync(new URL('./webcake_webhook.ts', import.meta.url))

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

/** WebhookTests.setUp + SetupTests.setUp */
async function setUp() {
  dir = mkdtempSync(join(tmpdir(), 'webcake-setup-'))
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
  c['dynamic_webhook_connections'] = true
  c['webhook_public_url'] = 'https://qa.example/api/v1/crm/webcake-test/receive/'
  ctx['employee_uuid'] = c.report_webhook.actor_uuid
  const owner = ctx.employees[0]
  Object.assign(owner, { name: 'QA A', code: 'QA_A', webcake_eligible: true })
  fx.c = c
  fx.ctx = ctx
  fx.policy = { profile: 'books_php_v1', version: 1, default_currency: 'PHP', product_aliases: {} }
  const keys = join(dir, 'keys')
  const t = await crmTestApp([(app: App) => {
    app.mount(SETUP, WebcakeSetupView)
    app.mount(RECEIVE, WebcakeTestReceiveView)
  }], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_CONNECTION_KEYS_DIR: keys } } })
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  const day = localDateOf(new Date(), ZONE)
  const post = (action = 'create', employee_: string | null = null, extra: Record<string, unknown> = {}) =>
    t.request('POST', SETUP, { action, employee_uuid: employee_ ?? owner.uuid, date_from: day, ...extra })
  const payload: Record<string, any> = { display_id: 3, inserted_at: new Date().toISOString(), location: c.report_webhook.location,
    full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0 }
  const connections = async () => (await t.db.query('SELECT * FROM crm_domain_webcakeemployeeconnection')).rows
  return { t, c, ctx, owner, team, day, keys, post, payload, connections }
}

describe('SetupTests', () => {
  it('test_create_is_idempotent_and_secrets_not_in_list_or_audit', async () => {
    const s = await setUp()
    const a = await s.post(); expect(a.status, a.text).toBe(200)
    const b = await s.post(); expect(a.json.header).toEqual(b.json.header)
    expect((await s.connections()).length).toBe(1)
    const listing = await s.t.request('GET', SETUP)
    expect(listing.status).toBe(200)
    const secret = a.json.header.Authorization
    expect(listing.text).not.toContain(secret)
    expect(JSON.stringify((await s.t.db.query('SELECT * FROM crm_domain_audit')).rows)).not.toContain(secret)
    expect(a.headers['cache-control']).toBe('no-store, private')
  })

  it('test_scope_role_and_eligibility', async () => {
    const s = await setUp()
    expect((await s.post('create', randomUUID())).status).toBe(403)
    s.owner.webcake_eligible = false
    expect((await s.post()).status).toBe(403)
    s.owner.webcake_eligible = true
    for (const role of ['accountant', 'staff', 'ads']) {
      s.ctx.role = role
      expect((await s.post()).status).toBe(403)
    }
  })

  it('test_ads_only_reads_own_key', async () => {
    const s = await setUp()
    const a = await s.post()
    Object.assign(s.ctx, { role: 'ads', employee_uuid: s.owner.uuid, team_uuid: s.team })
    expect((await s.post('configuration')).json.header).toEqual(a.json.header)
    expect((await s.post('configuration', randomUUID())).status).toBe(403)
  })

  it('test_disabled_connection_and_missing_file_fail_closed', async () => {
    const s = await setUp()
    await s.post()
    const [row] = await s.connections()
    writeFileSync(join(s.keys, `${row.uuid}.json`), '{}')
    expect((await s.post('configuration')).status).toBe(400)
    await s.t.db.query('UPDATE crm_domain_webcakeemployeeconnection SET enabled = false WHERE uuid = $1', [row.uuid])
    expect((await s.post('configuration')).status).toBe(403)
  })

  it('test_no_past_cutover_and_no_implicit_key_rotation', async () => {
    const s = await setUp()
    const yesterday = localDateOf(new Date(Date.now() - 86_400_000), ZONE)
    expect((await s.post('create', null, { date_from: yesterday })).status).toBe(400)
    expect((await s.connections()).length).toBe(0)
  })

  it('test_cutover_preserves_existing_sheet_money', async () => {
    const s = await setUp()
    const batch = randomUUID()
    await s.t.db.query(`INSERT INTO crm_domain_importbatch (uuid, kind, actor_uuid, filename, storage_key, sha256, created_at, expires_at,
      rows, errors, baseline, team_uuids, version, result) VALUES ($1, 'sheet_metrics', $2, '', '', '', now(), now(), '[]', '[]', '{}', '[]', 0, '{}')`,
      [batch, s.ctx.employee_uuid])
    await s.t.db.query('INSERT INTO crm_domain_sheetday (team_uuid, date, people, batch_id) VALUES ($1, $2, $3, $4)',
      [s.team, s.day, JSON.stringify([{ employee_uuid: s.owner.uuid, count: 2, value: '1000' }]), batch])
    expect((await s.post()).status).toBe(400)
    expect((await s.connections()).length).toBe(0)
  })

  it('test_different_team_and_unavailable_profile', async () => {
    const s = await setUp()
    s.owner.team_uuid = randomUUID()
    expect((await s.post()).status).toBe(403)
    s.owner.team_uuid = s.team
    fx.policy = { profile: 'unavailable' }
    expect((await s.post()).status).toBe(403)
  })

  it.skipIf(!ready)('test_locked_owner_stops_worker_publication', async () => {
    const s = await setUp()
    const created = await s.post()
    const payload = { ...s.payload, location: `https://www.webcake.me/preview/${randomUUID()}/`, fields: { radio: { pick: 'Buy Combo 2 Books = 1199 PHP + Freeship' } } }
    const r = await s.t.request('POST', RECEIVE, payload, { authorization: created.json.header.Authorization, cookie: '' })
    expect(r.status, r.text).toBe(202)
    s.owner.webcake_eligible = false
    const { process_pending } = await import('./webcake_webhook.js')
    await s.t.run(() => process_pending(s.c))
    expect(Number((await s.t.db.query('SELECT COUNT(*) AS n FROM crm_domain_webcakereportorder')).rows[0].n)).toBe(0)
    expect((await s.t.db.query('SELECT reason FROM crm_domain_webcakewebhookinbox')).rows[0].reason).toBe('permission_denied')
  })

  it.skipIf(!ready)('test_two_owners_new_pages_and_replays_share_endpoint', async () => {
    const s = await setUp()
    const now = new Date(); now.setMilliseconds(0)
    const a = await s.post(); expect(a.status, a.text).toBe(200)
    const second = { ...s.owner, uuid: randomUUID(), code: 'QA_B', name: 'QA B' }
    s.ctx.employees.push(second)
    const b = await s.post('create', second.uuid); expect(b.status, b.text).toBe(200)
    expect(a.json.header).not.toEqual(b.json.header)
    const { process_pending } = await import('./webcake_webhook.js')
    const local = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
    for (const [index, cfg] of [a, b].entries()) {
      for (let page_index = 0; page_index < 2; page_index++) {
        const payload = { ...s.payload, display_id: 1, location: `https://www.webcake.me/preview/${randomUUID()}/`,
          inserted_at: local, phone_number: `0900000${index}${page_index}9`, fields: { radio: { pick: 'Buy Combo 2 Books = 1199 PHP + Freeship' } } }
        for (let repeat = 0; repeat < 2; repeat++) {
          const r = await s.t.request('POST', RECEIVE, payload, { authorization: cfg.json.header.Authorization, cookie: '' })
          expect([200, 202], r.text).toContain(r.status)
          await s.t.run(() => process_pending(s.c))
        }
      }
    }
    expect(Number((await s.t.db.query('SELECT COUNT(*) AS n FROM crm_domain_webcakeconnectedpage')).rows[0].n)).toBe(4)
    expect(Number((await s.t.db.query("SELECT COUNT(*) AS n FROM crm_domain_webcakereportorder WHERE state = 'accepted'")).rows[0].n)).toBe(4)
    for (const person of [s.owner, second]) {
      const rows = (await s.t.db.query(`SELECT o.amount FROM crm_domain_webcakereportorder o JOIN crm_domain_webcakereportbinding b ON b.id = o.binding_id
        WHERE b.employee_uuid = $1`, [person.uuid])).rows
      expect(rows.length).toBe(2)
      expect(rows.reduce((n, r) => n + Number(r.amount), 0)).toBe(2398)
    }
    expect((await s.t.db.query('SELECT receive_count FROM crm_domain_webcakewebhookinbox')).rows.every(r => r.receive_count === 2)).toBe(true)
    for (const row of (await s.t.db.query(`SELECT o.date, s.source_created_at FROM crm_domain_webcakereportorder o
      JOIN crm_domain_webcakesourceorder s ON s.id = o.source_id`)).rows) {
      expect(new Date(String(row.source_created_at).replace(' ', 'T').replace(/\+00$/, 'Z')).getTime()).toBe(now.getTime())
      expect(row.date).toBe(localDateOf(now, ZONE))
    }
  })
})
