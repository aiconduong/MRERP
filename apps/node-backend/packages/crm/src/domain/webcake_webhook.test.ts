// Port of crm_domain/test_webcake_webhook.py (WebhookTests, ConcurrentWebhookTests).
//
// Python patches crm_domain.webcake_test.config to return self.c; here self.c is written to the file webcake_test
// reads (WEBCAKE_TEST_CONFIG) before every delivery/processing, plus the `amount` / `currency` keys its validation
// needs (they are not read by the receiving path). Python patches crm_domain.webcake_sync.authorize; here ERP's
// automation context (automation_context.team_automation, which authorize calls) answers with self.ctx, so the
// same stand-in also covers webcake_sync's own calls. Tests after the Python ones are Node checks of this module.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, runWith } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const state = vi.hoisted(() => ({ authorize: null as null | (() => Promise<any>) }))

vi.mock('./automation_context.js', async importOriginal => {
  const original: any = await importOriginal()
  return { ...original, team_automation: async () => state.authorize!() }
})

const webhook = await import('./webcake_webhook.js')
const { WebcakeTestReceiveView } = await import('./webcake_test.js')
const { WebcakeFreshnessView } = await import('./report_freshness.js')

const RECEIVE = '/api/v1/crm/webcake-test/receive/'
const VERSION = '/api/v1/crm/reports/webcake-version/'

/** ValueError / TimeoutError raised by the patched authorize (Python side_effect=ValueError / TimeoutError). */
const pyError = (name: string) => Object.assign(new Error(name), { name })

interface WebhookCase {
  t: CrmTestApp
  dir: string
  c: Record<string, any>
  ctx: Record<string, any>
  payload: Record<string, any>
  writeConfig(): void
  send(changes?: Record<string, any>, headers?: Record<string, string>): Promise<{ status: number; json: any }>
  post(body: unknown, headers?: Record<string, string>): Promise<{ status: number; json: any }>
  process(): Promise<void>
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>
}

/** WebhookTests.setUp */
async function setUpWebhook(extraEnv: Record<string, string> = {}, mounts: ((app: App) => void)[] = []): Promise<WebhookCase> {
  const dir = mkdtempSync(join(tmpdir(), 'webcake-webhook-'))
  const blacklist = join(dir, 'phone-blacklist.json')
  writeFileSync(blacklist, JSON.stringify({ version: 1, entries: [] }), 'utf8')
  const testConfig = join(dir, 'webcake-test.json')
  const t = await crmTestApp([(app: App) => {
    app.mount(RECEIVE, WebcakeTestReceiveView)
    app.mount(VERSION, WebcakeFreshnessView)
    for (const m of mounts) m(app)
  }], { config: { extra: { WEBCAKE_BLACKLIST_PATH: blacklist, WEBCAKE_TEST_CONFIG: testConfig, ...extraEnv } } })
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  const page = randomUUID(), employee = randomUUID(), team = randomUUID()
  const c: Record<string, any> = {
    enabled: true, token: 'synthetic-'.repeat(10), report_webhook: {
      enabled: true, publish_enabled: true, verified_form_submitted: true, source_timezone: 'UTC', product: 'Synthetic product',
      organization_id: 'synthetic', actor_uuid: randomUUID(), team_uuid: team,
      location: `https://example.com/preview/${page}/`,
      report_binding: {
        employee_uuid: employee, employee_code: 'QA', page_id: page, currency: 'VND',
        price_mode: 'source', verified_page_currency: 'VND', date_from: '2026-01-01', new_orders_from: '2026-01-01T00:00:00Z',
      },
    },
  }
  const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: employee, team_uuid: team }] }
  const payload: Record<string, any> = {
    display_id: 3, inserted_at: new Date().toISOString().replace('Z', '+00:00'), location: c.report_webhook.location,
    full_name: 'Synthetic', phone_number: '0900000001', status: 0, total_price: 10000, shipping_fee: 0,
  }
  const self: WebhookCase = {
    t, dir, c, ctx, payload,
    writeConfig() {
      writeFileSync(testConfig, JSON.stringify({ amount: '1', currency: 'VND', ...self.c }), 'utf8')
    },
    async post(body, headers = {}) {
      self.writeConfig()
      return t.request('POST', RECEIVE, body, headers)
    },
    async send(changes = {}, headers = {}) {
      return self.post({ ...self.payload, ...changes }, { authorization: 'Bearer ' + self.c.token, ...headers })
    },
    async process() {
      self.writeConfig()
      state.authorize = async () => self.ctx
      await t.run(() => webhook.process_pending(self.c))
    },
    async q(sql, params = []) {
      return (await t.db.query(sql, params)).rows as any[]
    },
  }
  state.authorize = async () => self.ctx
  return self
}

const INBOX = 'SELECT * FROM crm_domain_webcakewebhookinbox'
const REPORTS = 'SELECT * FROM crm_domain_webcakereportorder'

describe('WebhookTests', () => {
  let s: WebhookCase
  beforeEach(async () => { s = await setUpWebhook() })
  afterEach(() => {
    rmSync(s.dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('test_durable_duplicate_and_authentication', async () => {
    expect((await s.send()).status).toBe(202)
    expect((await s.send()).status).toBe(200)
    const rows = await s.q(INBOX)
    expect(rows.length).toBe(1)
    expect(rows[0].receive_count).toBe(2)
    expect((await s.q(REPORTS)).length).toBe(0)
    expect((await s.send({ location: 'https://wrong.example/' })).status).toBe(400)
    expect((await s.post(s.payload)).status).toBe(401)
    expect((await s.q(INBOX)).length).toBe(1)
  })

  it('test_conflicting_price_never_overwrites_delivery', async () => {
    await s.send(); await s.send({ total_price: 350000 })
    const [row] = await s.q(INBOX)
    expect(row.payload.total_price).toBe(10000)
    expect(row.reason).toBe('content_conflict')
    expect(row.next_attempt_at).toBeNull()
  })

  it('test_nested_customer_reprocess_keeps_raw_evidence_and_one_order', async () => {
    await s.send()
    let [row] = await s.q(INBOX)
    const data = { ...row.payload }
    data.fields = { full_name: data.full_name, phone_number: data.phone_number }
    delete data.full_name; delete data.phone_number
    await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET payload = $1, payload_hash = $2, reason = $3 WHERE uuid = $4',
      [JSON.stringify(data), webhook.digest(data), 'missing_customer_fields', row.uuid])
    await s.process()
    ;[row] = await s.q(INBOX)
    expect(row.state).toBe('accepted')
    expect(row.payload).toEqual(data)
    const orders = await s.q('SELECT * FROM crm_domain_order')
    expect(orders.length).toBe(1)
    expect(orders[0].customer_name).toBe('Synthetic')
    const reports = await s.q(REPORTS)
    expect(reports.length).toBe(1)
    expect(Number(reports[0].amount)).toBe(10000)
    for (let i = 0; i < 2; i++) {
      await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $1 WHERE uuid = $2', [new Date(), row.uuid])
      await s.process()
    }
    expect((await s.q('SELECT * FROM crm_domain_order')).length).toBe(1)
    expect((await s.q(REPORTS)).length).toBe(1)
  })

  it('test_customer_fallback_only_for_missing_fields', async () => {
    const { customer_data, customer_issue } = await import('./webcake_customer.js')
    expect(customer_data({ full_name: 'Top', fields: { full_name: 'Nested' } }).full_name).toBe('Top')
    expect(customer_data({ full_name: ' ', fields: { full_name: 'Nested' } }).full_name).toBe('Nested')
    expect(customer_issue({ full_name: { bad: 1 }, fields: { full_name: 'Nested' } })).toBe('missing_customer_name')
    expect(customer_issue({ full_name: 'Name', phone_number: 'bad', fields: { phone_number: '0900000001' } })).toBe('invalid_customer_phone')
  })

  it('test_explicit_second_page_keeps_identity_and_money_separate', async () => {
    const page = randomUUID()
    s.c.report_webhook.additional_pages = [{
      location: `https://example.com/preview/${page}/`,
      report_binding: { ...s.c.report_webhook.report_binding, page_id: page },
    }]
    await s.send(); await s.process()
    for (let i = 0; i < 3; i++) {
      await s.send({ location: `https://example.com/preview/${page}/`, total_price: 350000, phone_number: '0900000002' })
      await s.process()
    }
    expect((await s.q(INBOX)).length).toBe(2)
    const reports = await s.q(REPORTS)
    expect(reports.length).toBe(2)
    expect(reports.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(360000)
    expect((await s.q(INBOX + ' WHERE page_id = $1', [page]))[0].receive_count).toBe(3)
  })

  // Stale against production: since ADR-0085 the webhook path never sets 'suspected_duplicate' (prod Python fails
  // this test the same way); the later repeat is dropped as duplicate_auto_excluded. See the Node check below.
  it.skip('test_two_new_submissions_same_phone_require_review', async () => {
    await s.send(); await s.send({ display_id: 2 }); await s.process()
    expect((await s.q(REPORTS + " WHERE state = 'accepted'")).length).toBe(0)
    expect((await s.q(INBOX + " WHERE reason = 'suspected_duplicate'")).length).toBe(2)
    await s.send(); await s.send({ display_id: '2' }); await s.process()
    expect((await s.q(REPORTS)).length).toBe(0)
  })

  it('test_permission_failure_and_transient_retry', async () => {
    await s.send()
    s.writeConfig()
    state.authorize = async () => { throw pyError('TimeoutError') }
    await s.t.run(() => webhook.process_pending(s.c))
    let [row] = await s.q(INBOX)
    expect(row.reason).toBe('erp_unavailable')
    expect(row.next_attempt_at).not.toBeNull()
    await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $1', [new Date()])
    state.authorize = async () => { throw pyError('ValueError') }
    await s.t.run(() => webhook.process_pending(s.c))
    ;[row] = await s.q(INBOX)
    expect(row.reason).toBe('permission_denied')
    expect(row.next_attempt_at).toBeNull()
    expect((await s.q(REPORTS)).length).toBe(0)
  })

  it('test_long_erp_outage_recovers_without_provider_resend', async () => {
    await s.send()
    s.writeConfig()
    for (let attempt = 0; attempt < 9; attempt++) {
      await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $1', [new Date()])
      state.authorize = async () => { throw pyError('TimeoutError') }
      await s.t.run(() => webhook.process_pending(s.c))
      const [row] = await s.q(INBOX)
      expect(row.attempts).toBe(attempt + 1)
      expect(row.next_attempt_at).not.toBeNull()
      expect((new Date(row.next_attempt_at.replace(' ', 'T').replace(/\+00$/, 'Z')).getTime() - Date.now()) / 1000).toBeLessThanOrEqual(900)
    }
    await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $1', [new Date()])
    await s.process()
    expect((await s.q(INBOX))[0].state).toBe('accepted')
    await s.send(); await s.process()
    expect((await s.q(REPORTS)).length).toBe(1)
  })

  it('test_failed_receipt_does_not_block_other_customer', async () => {
    await s.send()
    const failed = (await s.q(INBOX))[0].uuid
    await s.send({ display_id: 4, phone_number: '0900000002' })
    const original = webhook._impl.process_one
    vi.spyOn(webhook._impl, 'process_one').mockImplementation(async (pk: string, config: Record<string, any>) => {
      if (pk === failed) throw new Error('synthetic failure')
      return original(pk, config)
    })
    await s.process()
    vi.restoreAllMocks()
    const row = (await s.q(INBOX + ' WHERE uuid = $1', [failed]))[0]
    expect(row.reason).toBe('processing_retry')
    expect(row.next_attempt_at).not.toBeNull()
    expect((await s.q(INBOX + " WHERE display_id = '4'"))[0].state).toBe('accepted')
    await s.t.db.query('UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = $1 WHERE uuid = $2', [new Date(), failed])
    await s.process()
    expect((await s.q(REPORTS + " WHERE state = 'accepted'")).length).toBe(2)
  })

  it('test_existing_pull_orders_replayed_without_new_money', async () => {
    const { publish_orders } = await import('./webcake_reporting.js')
    const { source_date } = await import('./webcake_sync.js')
    const { isoOf } = await import('../../../core/src/extra/crm-webcake-c-time.js')
    for (const display of [2, 3]) {
      const d: Record<string, any> = { ...s.payload, display_id: display, page_id: s.c.report_webhook.report_binding.page_id, is_draft: false }
      await s.t.run(() => create('WebcakeSourceOrder', {
        organization_id: 'synthetic', source_id: randomUUID(), display_id: String(display),
        source_created_at: isoOf(source_date(d.inserted_at)), source_updated_at: isoOf(source_date(d.inserted_at)),
        amount: '10000', currency: '', details: d, last_seen_at: new Date(),
      }))
    }
    await s.t.run(async () => {
      const { atomic } = await import('@mrerp/core')
      await atomic(() => publish_orders(s.c.report_webhook, s.ctx))
    })
    const snapshot = async () => (await s.q('SELECT id, revision, amount FROM crm_domain_webcakereportorder ORDER BY id'))
    const before = await snapshot()
    for (let i = 0; i < 3; i++) {
      await s.send({ display_id: 2 }); await s.send({ display_id: 3 }); await s.process()
    }
    expect(await snapshot()).toEqual(before)
    expect((await s.q(INBOX + " WHERE state = 'accepted'")).length).toBe(2)
  })

  it('test_version_scope_and_no_customer_fields', async () => {
    await s.send(); await s.process()
    const ctx = { ...s.ctx, employee_uuid: s.c.report_webhook.report_binding.employee_uuid, display_name: 'QA' }
    s.t.erp.context = ctx
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
    const query = `team=${s.c.report_webhook.team_uuid}&from=${today.slice(0, 8)}01&to=${today}`
    const good = await s.t.request('GET', `${VERSION}?${query}`)
    expect(good.status).toBe(200)
    expect(Object.keys(good.json)).toEqual(['version'])
    const denied = await s.t.request('GET', `${VERSION}?team=${randomUUID()}&from=${today.slice(0, 8)}01&to=${today}`)
    expect(denied.status).toBe(403)
    s.t.erp.context = null
    expect([401, 403]).toContain((await s.t.request('GET', `${VERSION}?${query}`)).status)
  })

  it('test_draft_and_invalid_price_do_not_contribute', async () => {
    await s.send({ status: 'Draft form' }); await s.process()
    expect((await s.q(INBOX))[0].state).toBe('excluded')
    await s.send({ display_id: 4, total_price: true }); await s.process()
    expect((await s.q(INBOX + " WHERE display_id = '4'"))[0].reason).toBe('invalid_date_or_price')
    expect((await s.q(REPORTS)).length).toBe(0)
  })

  it('test_missing_employee_permission_is_permanent', async () => {
    await s.send(); s.ctx.employees = []; await s.process()
    const [row] = await s.q(INBOX)
    expect(row.reason).toBe('permission_denied')
    expect(row.next_attempt_at).toBeNull()
    expect((await s.q(REPORTS)).length).toBe(0)
  })

  it('test_two_new_submissions_same_phone_require_review (production behaviour, ADR-0085)', async () => {
    await s.send(); await s.send({ display_id: 2 }); await s.process()
    expect((await s.q(REPORTS + " WHERE state = 'accepted'")).length).toBe(1)
    expect((await s.q(INBOX + " WHERE display_id = '2'"))[0]).toMatchObject({ state: 'excluded', reason: 'duplicate_auto_excluded' })
    expect((await s.q("SELECT * FROM crm_domain_audit WHERE action = 'webcake.review'")).map(a => a.reason)).toEqual(['Tự loại: trùng đơn'])
    await s.send(); await s.send({ display_id: '2' }); await s.process()
    expect((await s.q(REPORTS)).length).toBe(1)
  })

  it('test_webhook_then_pull_same_page_order_keeps_single_ledger', async () => {
    // Python patches webcake_sync.load_config / fetch_page; sync_once calls them inside its own module, so here the
    // settings file (WEBCAKE_SYNC_CONFIG) and the Webcake answer (runtime fetch) carry the same values. load_config
    // asks a 40-character token, so the synthetic token is longer than Python's 'synthetic-token'.
    await s.send(); await s.process()
    const source = await s.q('SELECT * FROM crm_domain_webcakesourceorder')
    expect(source.length).toBe(1)
    const canonical = source[0].source_id
    const c = { ...s.c.report_webhook, token: 'synthetic-token-'.repeat(3), test_source_ids: [] }
    const data = { ...s.payload, id: randomUUID(), organization_id: c.organization_id, page_id: c.report_binding.page_id, is_draft: false, currency: null }
    const syncConfig = join(s.dir, 'webcake-sync.json')
    writeFileSync(syncConfig, JSON.stringify(c), 'utf8')
    s.t.config.extra.WEBCAKE_SYNC_CONFIG = syncConfig
    s.t.rt.fetch = (async () => new Response(JSON.stringify({ success: true, form_data: { data: [data], total_entries: 1 } }), { status: 200 })) as any
    state.authorize = async () => s.ctx
    const { sync_once } = await import('./webcake_sync.js')
    expect((await s.t.run(() => sync_once({ force: true }))).state).toBe('ready')
    const after = await s.q('SELECT * FROM crm_domain_webcakesourceorder')
    expect(after.length).toBe(1)
    expect(after[0].source_id).toBe(canonical)
    const reports = await s.q(REPORTS)
    expect(Number(reports[0].amount)).toBe(10000)
    expect(reports[0].reason).not.toBe('content_conflict')
  })

  it('test_today_orders_go_before_a_reload_backlog', async () => {
    // User 07/12/2026: a month reload filled the inbox and today's orders waited behind it.
    for (let i = 0; i < 21; i++) {
      await s.send({ display_id: 100 + i, phone_number: `09000001${String(i).padStart(2, '0')}`, inserted_at: '2026-01-20T03:00:00+00:00' })
    }
    await s.send({ display_id: 999, phone_number: '0900000999' })
    await s.t.db.query("UPDATE crm_domain_webcakewebhookinbox SET next_attempt_at = now() - interval '1 hour' WHERE display_id <> '999'")
    await s.process() // one round handles 20 receipts
    const [today] = await s.q(INBOX + " WHERE display_id = '999'")
    expect(today.state).not.toBe('pending')
    expect((await s.q(INBOX + " WHERE state = 'pending'")).length).toBe(2)
  })
})

describe('ConcurrentWebhookTests', () => {
  // PostgreSQL row-lock tests: several real connections racing (TransactionTestCase threads). PGlite has one.
  it.todo('test_simultaneous_deliveries_have_one_identity (needs two PostgreSQL connections)')
  it.todo('test_parallel_pending_group_and_keep_replay (needs two PostgreSQL connections)')
})

describe('webcake_webhook helpers (Node checks)', () => {
  it('from_json_template gives quoted values their field-list types', () => {
    const out = webhook.from_json_template({
      display_id: '{{display_id}}', fields: '{"radio": {"ads": "QA"}}', variations: '', is_draft: ' TRUE ', status: ' -0 ', other: 'x',
    })
    expect(out).toEqual({ fields: { radio: { ads: 'QA' } }, is_draft: true, status: 0, other: 'x' })
    expect(Object.is(out.status, -0)).toBe(false)
    expect(webhook.from_json_template({ fields: 'not json', status: '1234567' })).toEqual({ fields: 'not json', status: '1234567' })
  })

  it('same_field compares money as Decimal and everything else as Python ==', () => {
    expect(webhook.same_field('total_price', 10000, '10000.00')).toBe(true)
    expect(webhook.same_field('total_price', true, 1)).toBe(false)
    expect(webhook.same_field('total_price', 'abc', 1)).toBe(false)
    expect(webhook.same_field('currency', undefined, null)).toBe(true)
    expect(webhook.same_field('fields', { a: [1, true] }, { a: [1, 1] })).toBe(true)
  })

  it('only_ads_differs ignores fields.radio.ads only', () => {
    expect(webhook.only_ads_differs({ fields: { radio: { ads: 'A', x: 1 } } }, { fields: { radio: { ads: 'B', x: 1 } } })).toBe(true)
    expect(webhook.only_ads_differs({ fields: { radio: { ads: 'A' }, y: 1 } }, { fields: { radio: { ads: 'B' }, y: 2 } })).toBe(false)
    expect(webhook.only_ads_differs(null, { fields: { radio: {} } })).toBe(true)
  })

  it('customer_phone_invalid rejects malformed and fake numbers', () => {
    expect(webhook.customer_phone_invalid({ phone_number: '0900000001' })).toBe(false)
    expect(webhook.customer_phone_invalid({ phone_number: '0999999999' })).toBe(true)
    expect(webhook.customer_phone_invalid({ phone_number: '+84 123456789' })).toBe(true)
    expect(webhook.customer_phone_invalid({ phone_number: 'bad' })).toBe(true)
    expect(webhook.customer_phone_invalid({})).toBe(true)
  })

  it('retry_at and slow_retry back off with caps', () => {
    const at = new Date('2026-12-07T00:00:00Z')
    runWith({ db: null as any, now: () => at }, () => {
      expect(webhook.retry_at(0).getTime() - at.getTime()).toBe(30_000)
      expect(webhook.retry_at(3).getTime() - at.getTime()).toBe(120_000)
      expect(webhook.retry_at(20).getTime() - at.getTime()).toBe(900_000)
      expect(webhook.retry_at(20, 3600).getTime() - at.getTime()).toBe(3_600_000)
      expect(webhook.retry_at(7, 3600).getTime() - at.getTime()).toBe(1_920_000)
      expect(webhook.slow_retry(47).getTime() - at.getTime()).toBe(3_600_000)
      expect(webhook.slow_retry(48).getTime() - at.getTime()).toBe(86_400_000)
    })
  })

  it('binding_hash covers only the binding keys, missing ones as None', () => {
    expect(webhook.binding_hash({ organization_id: 'o', extra: 1 })).toBe(webhook.digest({
      organization_id: 'o', actor_uuid: null, team_uuid: null, report_binding: null, product: null,
    }))
  })
})
