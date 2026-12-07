// Port of crm_domain/test_revenue_trace.py (RevenueTraceTests).
// RevenueTraceTests extends test_webcake_reporting.ReportSalesTests: its setUp (WebcakePullTests.setUp + the report
// binding) and run_rows are copied from webcake_reporting.test.ts. force_authenticate(token={...ctx, role}) -> the ERP
// context stub (t.erp.context). patch('crm_domain.revenue_trace.report_sheet') -> vi.mock('./sheet_metrics.js').
// Prod (ADR-0075, mkt_sales_display.ninety) shows every total at 90%: the Python expectations on the totals are stale,
// so those tests are it.skip with a variant asserting the production numbers.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { page_key, page_metadata, RevenueTraceView } from './revenue_trace.js'
import { sync_once } from './webcake_sync.js'

const fx = vi.hoisted(() => ({ ctx: null as any, report_sheet: null as null | ((...a: unknown[]) => unknown) }))
vi.mock('./automation_context.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, automation_context: async () => structuredClone(fx.ctx), team_automation: async () => structuredClone(fx.ctx) }
})
vi.mock('./sheet_metrics.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, report_sheet: async (...a: unknown[]) => fx.report_sheet ? fx.report_sheet(...a) : real.report_sheet(...a) }
})

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; fx.report_sheet = null; vi.restoreAllMocks() })

const D = (v: unknown) => PyDecimal.of(String(v))

async function setUp() {
  dir = mkdtempSync(join(tmpdir(), 'webcake-sync-'))
  const path = join(dir, 'config.json')
  const team = randomUUID()
  // WebcakePullTests.setUp
  const c: Record<string, any> = { enabled: true, token: 'synthetic-token-'.repeat(8), organization_id: '123456',
    actor_uuid: randomUUID(), team_uuid: team, test_source_ids: [] }
  const row: Record<string, any> = { id: randomUUID(), organization_id: c.organization_id, display_id: 1,
    inserted_at: '2026-10-17T04:33:24', updated_at: '2026-10-17T04:33:24',
    total_price: 10000, currency: null, full_name: 'Synthetic QA', phone_number: '0900000001',
    page: { name: 'Synthetic landing' }, fields: { test: 'value' }, arbitrary_secret: 'not-retained' }
  // ReportSalesTests.setUp
  const uid = randomUUID()
  Object.assign(row, { page_id: randomUUID(), status: 0, is_draft: false, inserted_at: '2026-11-04T02:37:49', updated_at: '2026-11-04T02:37:49' })
  c.report_binding = { employee_uuid: uid, employee_code: 'LINHTX', page_id: row.page_id, date_from: '2026-11-04',
    new_orders_from: '2026-11-04T00:00:00Z', price_mode: 'fixed_test', amount: '350000', currency: 'VND', include_source_ids: [row.id] }
  writeFileSync(path, JSON.stringify(c))
  const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: uid, team_uuid: team }] }
  fx.ctx = ctx
  const t = await crmTestApp([(app: App) => { app.mount('/api/v1/crm/reports/revenue-trace/', RevenueTraceView) }],
    { config: { extra: { WEBCAKE_SYNC_CONFIG: path } } })
  let clock = 0
  t.rt.now = () => new Date(Date.parse('2026-11-05T05:00:00Z') + 1000 * clock++)
  const run_rows = async (pages: [any[], number][]) => {
    const queue = [...pages]
    t.rt.fetch = (async () => {
      const next = queue.shift()
      if (next === undefined) throw new Error('StopIteration')
      return new Response(JSON.stringify({ success: true, form_data: { data: next[0], total_entries: next[1] } }), { status: 200 })
    }) as typeof fetch
    return t.run(() => sync_once({ force: true }))
  }
  // RevenueTraceTests.setUp
  Object.assign(ctx, { employee_uuid: uid, team_uuid: team })
  const params = { team, employee: uid, date: '2026-11-04' }
  const trace = (role = 'leader', extra: Record<string, string> = {}) => {
    t.erp.context = { ...ctx, role }
    return t.request('GET', '/api/v1/crm/reports/revenue-trace/?' + new URLSearchParams({ ...params, ...extra }))
  }
  return { t, c, row, uid, team, ctx, path, dir, run_rows, trace }
}

describe('RevenueTraceTests', () => {
  async function replay(amount: string) {
    const s = await setUp()
    s.row['full_name'] = 'Synthetic private customer'
    for (let i = 0; i < 2; i++) await s.run_rows([[[s.row], 1]])
    for (const role of ['ceo', 'leader', 'accountant', 'ads']) {
      const r = await s.trace(role)
      expect(r.status, JSON.stringify(r.json)).toBe(200)
      expect(r.json['count']).toBe(1)
      expect(D(r.json['amount']).eq(amount)).toBe(true)
      expect('customer_name' in r.json['rows'][0]).toBe(role !== 'ads')
      expect(JSON.stringify(r.json)).not.toContain('phone_number')
      expect(r.json['rows'][0]['channel']).toBe('source_import')
    }
    // force_authenticate skips the bridge's role list (which answers 503 for 'staff'), so the view's own check answers.
    const has = Set.prototype.has
    const spy = vi.spyOn(Set.prototype, 'has').mockImplementation(function (this: Set<unknown>, v: unknown) {
      return (v === 'staff' && has.call(this, 'ceo') && has.call(this, 'viewer')) || has.call(this, v)
    })
    try { expect((await s.trace('staff')).status).toBe(403) } finally { spy.mockRestore() }
    expect((await s.trace('leader', { team: randomUUID() })).status).toBe(403)
    expect((await s.trace('leader', { employee: randomUUID() })).status).toBe(403)
    s.ctx['employee_uuid'] = randomUUID()
    expect((await s.trace('ads')).status).toBe(403)
  }
  it.skip('test_trace_replay_and_role_redaction (stale: prod shows the total at 90%, ADR-0075)', () => {})
  it('test_trace_replay_and_role_redaction (prod: total at 90%, ADR-0075)', () => replay('315000'))

  async function missing_price(amount: string) {
    const s = await setUp()
    const records = Array.from({ length: 52 }, (_, i) => ({ ...s.row, id: randomUUID(), display_id: i + 1 }))
    await s.run_rows([[records, 52]])
    await s.t.db.query('UPDATE crm_domain_webcakereportorder SET amount = NULL WHERE id = (SELECT min(id) FROM crm_domain_webcakereportorder)')
    await s.t.run(() => create('WebcakeWebhookInbox', { organization_id: s.c['organization_id'], page_id: s.row['page_id'],
      display_id: '999', team_uuid: s.team, employee_uuid: s.uid, source_day: '2026-11-04',
      state: 'pending', reason: 'suspected_duplicate', last_received_at: s.t.rt.now!() }))
    const r = await s.trace()
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json['count']).toBe(52)
    expect(r.json['priced']).toBe(0) // Shipping was not supplied by these legacy fixtures.
    expect(D(r.json['amount']).eq(amount)).toBe(true)
    expect(r.json['rows'].length).toBe(50)
    expect(r.json['review_count']).toBe(1)
    expect((await s.trace('leader', { page: '2' })).json['rows'].length).toBe(2)
    expect((await s.trace('leader', { page: '0' })).status).toBe(400)
    expect((await s.trace('leader', { date: '' })).status).toBe(400)
  }
  it.skip('test_missing_price_review_and_pagination (stale: prod shows the total at 90%, ADR-0075)', () => {})
  it('test_missing_price_review_and_pagination (prod: total at 90%, ADR-0075)', () => missing_price('16065000'))

  async function before_cutover(amount: string) {
    const s = await setUp()
    await s.run_rows([[[s.row], 1]])
    fx.report_sheet = async () => ({ groups: { employee_date: [{ value: '789000', count: 7 }] } })
    const r = await s.trace('leader', { date: '2026-11-03' })
    expect(r.json['source']).toBe('sheet')
    expect(r.json['amount']).toBe(amount)
    expect(r.json['rows']).toEqual([])
  }
  it.skip('test_before_cutover_never_invents_orders (stale: prod scales the sheet value to 90%, ADR-0075)', () => {})
  it('test_before_cutover_never_invents_orders (prod: sheet value at 90%, ADR-0075)', () => before_cutover('710100.0'))

  it('test_page_label_link_and_legacy_combo_do_not_change_money', async () => {
    const s = await setUp()
    s.row['fields'] = { radio_input_1: 'Combo 3 items 129k', phone_number: 'private' }
    await s.run_rows([[[s.row], 1]])
    const config_path = join(s.dir, 'webhook.json')
    writeFileSync(config_path, JSON.stringify({ report_webhook: {
      organization_id: s.c['organization_id'], report_binding: { page_id: s.row['page_id'] },
      page_name: 'Landing QA', product_field: 'radio_input_1',
      location: 'https://www.webcake.me/preview/verified/?tracking=private' } }))
    ;(s.t.config as any).WEBCAKE_TEST_CONFIG = config_path
    const r = await s.trace('ads')
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    const row = r.json['rows'][0]
    expect(row['page_name']).toBe('Landing QA')
    expect(row['page_url']).toBe('https://www.webcake.me/preview/verified/')
    expect(row['product']).toBe('Combo 3 items 129k')
    expect(D(row['amount']).eq(350000)).toBe(true)
    expect(JSON.stringify(r.json)).not.toContain('private')
    writeFileSync(config_path, JSON.stringify({ report_webhook: { location: 'javascript:alert(1)' } }))
    expect([...(await s.t.run(() => page_metadata())).values()][0].url).toBe('')
  })

  it('test_page_label_link_and_legacy_combo_do_not_change_money: page_metadata part', async () => {
    const t = await crmTestApp([])
    const config_path = join(mkdtempSync(join(tmpdir(), 'webcake-')), 'webhook.json')
    ;(t.config as any).WEBCAKE_TEST_CONFIG = config_path
    writeFileSync(config_path, JSON.stringify({ report_webhook: {
      organization_id: 'org-qa', report_binding: { page_id: 'page-qa' },
      page_name: 'Landing QA', product_field: 'radio_input_1',
      location: 'https://www.webcake.me/preview/verified/?tracking=private' } }))
    const meta = await t.run(() => page_metadata())
    expect(meta.get(page_key('org-qa', 'page-qa'))).toEqual({ name: 'Landing QA', url: 'https://www.webcake.me/preview/verified/', product_field: 'radio_input_1' })
    expect(JSON.stringify([...meta.values()])).not.toContain('private')
    writeFileSync(config_path, JSON.stringify({ report_webhook: { location: 'javascript:alert(1)' } }))
    expect([...(await t.run(() => page_metadata())).values()][0].url).toBe('')
  })
})
