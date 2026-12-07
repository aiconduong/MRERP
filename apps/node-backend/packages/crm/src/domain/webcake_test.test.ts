// Port of crm_domain/test_webcake_test.py (WebcakeTestTests). The Python client authenticates the pilot webhook with
// a Bearer token; the result/reprocess endpoints use the ERP session (identity.fetch_context -> t.erp.context).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type App } from '@mrerp/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'

const fx = vi.hoisted(() => ({ ctx: null as any, error: null as unknown, calls: 0 }))
vi.mock('./automation_context.js', () => ({
  automation_context: async () => {
    fx.calls += 1
    if (fx.error) throw fx.error
    return structuredClone(fx.ctx)
  },
  team_automation: async () => structuredClone(fx.ctx),
}))

const { WebcakeTestReceiveView, WebcakeTestResultView, WebcakeTestReprocessView, process_receipt, process_webcake_receipts } = await import('./webcake_test.js')

const RECEIVE = '/api/v1/crm/webcake-test/receive/'
const RESULT = '/api/v1/crm/webcake-test/result/'

/** urllib.error.HTTPError(url, code, ...) */
class HTTPError extends Error {
  constructor(readonly code: number) { super(`HTTP Error ${code}`); this.name = 'HTTPError' }
}

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.error = null; fx.calls = 0 })

async function setUp() {
  const ctx = context('leader')
  fx.ctx = ctx
  dir = mkdtempSync(join(tmpdir(), 'webcake-test-'))
  const cfg: Record<string, any> = { enabled: true, token: 'a'.repeat(48), page_id: 'qa-page', location: 'https://www.webcake.me/preview/qa-page',
    employee_uuid: ctx.employee_uuid, actor_uuid: ctx.employee_uuid, team_uuid: ctx.team_uuid,
    employee_code: 'QAADS', currency: 'VND', amount: '350000',
    verified_form_contract: { event: 'form_completed', accepted_statuses: ['synthetic-new', 'synthetic-confirmed'], version: 'qa-only' } }
  const path = join(dir, 'config.json')
  const write_config = () => writeFileSync(path, JSON.stringify(cfg))
  write_config()
  const t = await crmTestApp([(app: App) => {
    app.mount(RECEIVE, WebcakeTestReceiveView)
    app.mount(RESULT, WebcakeTestResultView)
    app.mount('/api/v1/crm/webcake-test/receipts/<uuid:uuid>/reprocess/', WebcakeTestReprocessView)
  }], { config: { extra: { WEBCAKE_TEST_CONFIG: path } } })
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (2) ON CONFLICT DO NOTHING')
  let auth: string | null = 'Bearer ' + cfg.token
  const payload: Record<string, any> = { display_id: 3, inserted_at: new Date().toISOString(), location: cfg.location,
    status: 'synthetic-new', full_name: 'Synthetic QA', phone_number: '0900000001' }
  const send = (overrides: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    t.request('POST', RECEIVE, { ...payload, ...overrides }, { ...(auth === null ? {} : { authorization: auth }), ...headers })
  const receipts = async () => (await t.db.query('SELECT * FROM crm_domain_webcaketestreceipt ORDER BY received_at')).rows
  const only = async () => { const r = await receipts(); expect(r.length).toBe(1); return r[0] }
  const processOne = async () => { const row = await only(); return t.run(() => process_receipt(row.uuid, { force: true })) }
  const processSource = async (sid: string) => {
    const row = (await t.db.query('SELECT uuid FROM crm_domain_webcaketestreceipt WHERE source_id = $1', [sid])).rows[0]
    return t.run(() => process_receipt(row.uuid, { force: true }))
  }
  const count = async (table: string) => Number((await t.db.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n)
  return { t, ctx, cfg, write_config, send, receipts, only, process: processOne, processSource, count,
    setAuth: (value: string | null) => { auth = value }, payload }
}

describe('WebcakeTestTests', () => {
  it('test_durable_receive_then_accept_fixed_price', async () => {
    const s = await setUp()
    const r = await s.send({ amount: '1', employee_uuid: 'attacker', arbitrary: { unused: true } })
    expect(r.status).toBe(201)
    expect(r.json.received).toBe(true)
    expect(r.json.state).toBe('pending')
    expect(fx.calls).toBe(0)
    const row = await s.process()
    expect(row.state).toBe('accepted')
    expect(Number(row.amount)).toBe(350000)
    expect(String(row.employee_uuid)).toBe(s.ctx.employee_uuid)
    expect(await s.count('crm_domain_order')).toBe(0)
    expect(await s.count('crm_domain_sheetday')).toBe(0)
  })

  it('test_numeric_string_retry_and_unused_fields', async () => {
    const s = await setUp()
    await s.send({ email: '' })
    await s.process()
    for (const email of [null, 'synthetic@example.test']) {
      const r = await s.send({ display_id: '3', email })
      expect(r.status).toBe(200)
      expect(r.json.duplicate).toBe(true)
    }
    const row = await s.only()
    expect(row.receive_count).toBe(3)
    expect(row.state).toBe('accepted')
    expect(Number(row.amount)).toBe(350000)
    for (const invalid of [true, -1, 2.5, { value: 3 }]) {
      expect((await s.send({ display_id: invalid })).status).toBe(400)
    }
  })

  it('test_unknown_status_retained_and_reprocessed_after_contract_verified', async () => {
    const s = await setUp()
    await s.send({ status: 'synthetic-unverified' })
    const row = await s.process()
    expect(row.reason).toBe('unknown_source_status')
    expect(row.next_attempt_at).toBeNull()
    expect(row.source_status).toBe('synthetic-unverified')
    s.cfg.verified_form_contract.accepted_statuses.push('synthetic-unverified')
    s.write_config()
    expect((await s.process()).state).toBe('accepted')
  })

  it('test_no_verified_contract_never_guesses_completed', async () => {
    const s = await setUp()
    delete s.cfg.verified_form_contract; s.write_config()
    await s.send({ status: 'completed' })
    expect((await s.process()).reason).toBe('unknown_source_status')
  })

  it('test_draft_excluded', async () => {
    const s = await setUp()
    await s.send({ status: 'Draft form' })
    expect((await s.process()).state).toBe('excluded')
  })

  it('test_status_update_is_not_business_conflict', async () => {
    const s = await setUp()
    await s.send({ status: 'synthetic-unverified' })
    await s.process()
    const r = await s.send({ status: 'synthetic-confirmed' })
    expect(r.status).toBe(200)
    expect((await s.process()).state).toBe('accepted')
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(1)
  })

  it('test_conflict_does_not_overwrite_accepted_money', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    const r = await s.send({ full_name: 'Different customer' })
    expect(r.json.reason).toBe('content_conflict')
    const row = await s.process()
    expect(row.state).toBe('accepted')
    expect(Number(row.amount)).toBe(350000)
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(1)
  })

  it('test_phone_duplicate_goes_to_review', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    await s.send({ display_id: 4 })
    const row = await s.processSource('4')
    expect(row.reason).toBe('suspected_duplicate')
    expect(row.state).toBe('pending')
  })

  it('test_bridge_down_does_not_lose_receipt_bounded_retry_then_recovery', async () => {
    const s = await setUp()
    fx.error = Object.assign(new Error('OSError'), { name: 'OSError' })
    expect((await s.send()).status).toBe(201)
    let row = await s.process()
    expect(row.reason).toBe('erp_unavailable')
    expect(row.next_attempt_at).not.toBeNull()
    // Identical incoming retries cannot reset attempts / bypass backoff.
    await s.send()
    expect((await s.only()).attempts).toBe(1)
    for (let i = 0; i < 4; i++) row = await s.process()
    expect(row.reason).toBe('retry_exhausted')
    expect(row.next_attempt_at).toBeNull()
    fx.error = null
    expect((await s.process()).state).toBe('accepted')
  })

  it('test_worker_recovers_durable_pending', async () => {
    const s = await setUp()
    await s.send()
    await s.t.run(() => process_webcake_receipts())
    expect((await s.only()).state).toBe('accepted')
    await s.t.run(() => process_webcake_receipts())
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(1)
  })

  it('test_permission_denial_is_not_transient', async () => {
    const s = await setUp()
    await s.send()
    fx.error = new HTTPError(403)
    const row = await s.process()
    expect(row.reason).toBe('permission_denied')
    expect(row.next_attempt_at).toBeNull()
    fx.error = null
    fx.ctx.employees = []
    expect((await s.process()).reason).toBe('permission_denied')
  })

  it('test_auth_page_dates_validation', async () => {
    const s = await setUp()
    s.setAuth(null); expect((await s.send()).status).toBe(401)
    s.setAuth('Bearer wrong'); expect((await s.send()).status).toBe(401)
    s.setAuth('Bearer ' + s.cfg.token)
    expect((await s.send({ location: 'https://evil.test/qa-page' })).status).toBe(400)
    expect((await s.send({ inserted_at: 'garbage' })).status).toBe(400)
    expect((await s.send({ inserted_at: new Date(Date.now() - 8 * 86_400_000).toISOString() })).status).toBe(400)
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(0)
  })

  it('GET authenticates before the 405 (DRF initial before http_method_not_allowed)', async () => {
    const s = await setUp()
    const r = await s.t.request('GET', RECEIVE)
    expect(r.status).toBe(401)
    expect(r.json.detail).toBe('Không xác thực được kết nối.')
    expect((await s.t.request('GET', RECEIVE, undefined, { authorization: 'Bearer ' + s.cfg.token })).status).toBe(405)
    expect(await s.count('crm_domain_webcakedeliveryrejection')).toBe(0)
  })

  it('test_legacy_requires_exact_retry_to_recover_evidence', async () => {
    const s = await setUp()
    await s.send()
    const row = await s.only()
    await s.t.db.query(`UPDATE crm_domain_webcaketestreceipt SET business_hash = '', source_status = '', evidence = '{}', reason = 'legacy_evidence_missing'
      WHERE uuid = $1`, [row.uuid])
    expect((await s.process()).reason).toBe('legacy_evidence_missing')
    await s.send()
    expect((await s.process()).state).toBe('accepted')
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(1)
  })

  it('test_result_redaction_scope_and_reprocess_permissions', async () => {
    const s = await setUp()
    await s.send()
    const row = await s.only()
    const endpoint = `/api/v1/crm/webcake-test/receipts/${row.uuid}/reprocess/`
    expect((await s.t.request('POST', endpoint, {})).status).toBe(200)
    const r = await s.t.request('GET', RESULT)
    expect(r.status).toBe(200)
    expect(Number(r.json.sales)).toBe(350000)
    expect(r.text).not.toContain('phone')
    expect(r.text).not.toContain('Synthetic QA')
    for (const role of ['ads', 'accountant']) {
      s.ctx.role = role
      expect((await s.t.request('POST', endpoint, {})).status).toBe(403)
    }
    s.ctx.role = 'ads'
    expect((await s.t.request('GET', RESULT)).status).toBe(403)
    s.ctx.role = 'leader'; s.ctx.teams = []
    expect((await s.t.request('POST', endpoint, {})).status).toBe(403)
    expect((await s.t.request('GET', RESULT)).status).toBe(403)
    const audits = (await s.t.db.query('SELECT after FROM crm_domain_audit')).rows
    expect(JSON.stringify(audits)).not.toContain('0900000001')
  })

  it('test_order_count_is_unique_accepted_orders_not_delivery_count', async () => {
    const s = await setUp()
    await s.send()
    await s.process()
    for (let i = 0; i < 3; i++) await s.send()
    await s.send({ display_id: 4, phone_number: '0900000002' })
    await s.processSource('4')
    await s.send({ display_id: 5, phone_number: '0900000003', status: 'draft' })
    await s.processSource('5')
    await s.send({ display_id: 6, phone_number: '0900000004', status: 'unknown' })
    await s.processSource('6')
    const response = await s.t.request('GET', RESULT + '?page=2')
    expect(response.status).toBe(200)
    expect(response.json.order_count).toBe(2)
    expect(Number(response.json.sales)).toBe(700000)
    expect(response.json.days[0].order_count).toBe(2)
    expect(response.json.count).toBe(4)
    expect(response.json.receipts).toEqual([])
    // DRF writes the Decimal day sum as a float, the total as its decimal text.
    expect(response.text).toContain('"sales":700000.0,')
    expect(response.json.sales).toBe('700000.00')
  })

  it('test_invalid_trace_is_replaced', async () => {
    const s = await setUp()
    const r = await s.send({}, { 'x-request-id': 'bad secret value' })
    expect(r.json.trace_id).not.toBe('bad secret value')
    expect(r.headers['x-request-id']).toBe(r.json.trace_id)
  })

  it('test_webhook_token_rotation_does_not_change_identity', async () => {
    const s = await setUp()
    await s.send(); await s.process()
    s.cfg.token = 'b'.repeat(48)
    s.write_config()
    s.setAuth('Bearer ' + s.cfg.token)
    const response = await s.send()
    expect(response.json.duplicate).toBe(true)
    expect(response.json.state).toBe('accepted')
    expect(response.json.reason).toBe('form_completed')
    expect(await s.count('crm_domain_webcaketestreceipt')).toBe(1)
  })
})

describe('WebcakeConcurrencyTests', () => {
  it.todo('test_simultaneous_delivery_and_processing_count_once (needs two PostgreSQL connections racing on row locks; PGlite has one)')
})
