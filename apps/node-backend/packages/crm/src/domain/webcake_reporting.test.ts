// Port of crm_domain/test_webcake_reporting.py (ReportSalesTests on top of test_webcake_sync.WebcakePullTests).
// patch('crm_domain.webcake_sync.fetch_page', side_effect=pages) -> t.rt.fetch answers the Webcake API page by page
// (a SyncError entry becomes an HTTP failure: 401 for auth_required, 503 otherwise; sync_once reports retry_wait the same).
// patch('crm_domain.webcake_sync.automation_context') -> vi.mock('./automation_context.js') returning the test ctx.
// The clock is frozen near the authoring date of the Python suite (2026-11-05), after the binding's cut-over day.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { deepcopy } from '../../../core/src/extra/crm-products-b-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { summarize_report } from './sheet_metrics.js'
import { ReportsView } from './views.js'
import { apply_report_sales, source_price } from './webcake_reporting.js'
import { sync_once } from './webcake_sync.js'

const fx = vi.hoisted(() => ({ ctx: null as any }))
vi.mock('./automation_context.js', async (importOriginal) => {
  const real: any = await importOriginal()
  return { ...real, automation_context: async () => structuredClone(fx.ctx), team_automation: async () => structuredClone(fx.ctx) }
})

class SyncErr { constructor(readonly code: string) {} }
type Page = [any[], number] | SyncErr

let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; vi.restoreAllMocks() })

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
  const write = () => writeFileSync(path, JSON.stringify(c))
  write()
  const ctx: Record<string, any> = { role: 'leader', teams: [{ uuid: team }], employees: [{ uuid: uid, team_uuid: team }] }
  fx.ctx = ctx
  const t = await crmTestApp([(app: App) => { app.mount('/api/v1/crm/reports/', ReportsView) }], { config: { extra: { WEBCAKE_SYNC_CONFIG: path } } })
  let clock = 0
  t.rt.now = () => new Date(Date.parse('2026-11-05T05:00:00Z') + 1000 * clock++)
  const run_rows = async (pages: Page[]) => {
    const queue = [...pages]
    t.rt.fetch = (async () => {
      const next = queue.shift()
      if (next === undefined) throw new Error('StopIteration')
      if (next instanceof SyncErr) return new Response('{}', { status: next.code === 'auth_required' ? 401 : 503 })
      return new Response(JSON.stringify({ success: true, form_data: { data: next[0], total_entries: next[1] } }), { status: 200 })
    }) as typeof fetch
    return t.run(() => sync_once({ force: true }))
  }
  const count = async (table: string, where = 'TRUE', params: unknown[] = []) =>
    Number((await t.db.query(`SELECT count(*)::int AS n FROM crm_domain_${table} WHERE ${where}`, params)).rows[0].n)
  const orders = async () => (await t.db.query<any>('SELECT * FROM crm_domain_webcakereportorder ORDER BY id')).rows
  const only = async () => { const r = await orders(); expect(r.length).toBe(1); return r[0] }
  const setOrder = (id: number, values: Record<string, unknown>) => {
    const keys = Object.keys(values)
    return t.db.query(`UPDATE crm_domain_webcakereportorder SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...keys.map(k => values[k])])
  }
  const sourceDetails = async (order: any) => (await t.db.query<any>('SELECT details FROM crm_domain_webcakesourceorder WHERE id = $1', [order.source_id])).rows[0].details
  const setSourceDetails = (order: any, details: unknown) =>
    t.db.query('UPDATE crm_domain_webcakesourceorder SET details = $2::jsonb WHERE id = $1', [order.source_id, JSON.stringify(details)])
  return { t, c, row, uid, team, ctx, write, run_rows, count, orders, only, setOrder, sourceDetails, setSourceDetails }
}

const apply = (t: CrmTestApp, base: any, ctx: any, days: string[], team: string) => t.run(() => apply_report_sales(base, {}, ctx, days, team))

describe('ReportSalesTests', () => {
  it('test_repeated_pull_and_distinct_new_order', async () => {
    const s = await setUp()
    for (let i = 0; i < 3; i++) expect((await s.run_rows([[[s.row], 1]]))['state']).toBe('ready')
    expect(await s.count('webcakereportorder')).toBe(1)
    expect(D((await s.only()).amount).eq(350000)).toBe(true)
    expect(await s.count('reportpublication', "key LIKE 'webcake:%'")).toBe(1)
    const fresh = { ...s.row, id: randomUUID(), display_id: 4 }
    await s.run_rows([[[s.row, fresh], 2]])
    const accepted = (await s.orders()).filter(o => o.state === 'accepted')
    expect(accepted.length).toBe(2)
    expect(accepted.reduce((sum, o) => sum.add(D(o.amount)), PyDecimal.of(0)).eq(700000)).toBe(true)
  })

  it('test_cutover_preserves_existing_totals_until_overlap_is_known', async () => {
    const s = await setUp(); const t = s.t
    await s.run_rows([[[s.row], 1]])
    const days = ['2026-11-03', '2026-11-04', '2026-11-05']
    const person = { key: 'person', employee_uuid: s.uid, team_uuid: s.team, name: 'Synthetic', employee_code: 'LINHTX' }
    const daily = days.map(d => ({ ...person, date: d, value: '999', count: 9, ad_cost: '25', cost_complete: true }))
    const base = summarize_report(daily, [person], days, { [s.team]: true }, 'facebook_sheet')
    const result: any = await apply(t, deepcopy(base), s.ctx, days, s.team)
    const rows = result['groups']['employee_date']
    expect(rows[0]['value']).toBe('999')
    expect(D(rows[1]['value']).eq(999)).toBe(true); expect(rows[1]['count']).toBe(9)
    expect(rows[2]['value']).toBe('999'); expect(rows[2]['count']).toBe(9)
    expect(result['webcake_sales']['overlap_pending']).toEqual([{ employee_uuid: s.uid, date: '2026-11-04', webhook_orders: 1 }])
    expect(D(result['metrics']['ad_cost']).eq(75)).toBe(true)
    expect(D(result['metrics']['value']).eq(2997)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('phone_number')
    const again: any = await apply(t, result, s.ctx, days, s.team)
    expect(String(again['metrics']['value'])).toBe(String(result['metrics']['value']))
  })

  it('test_sheet_day_owns_the_whole_team (user 09/12/2026: no webhook orders added on a Sheet day)', async () => {
    const s = await setUp(); const t = s.t
    await s.run_rows([[[s.row], 1]])
    const days = ['2026-11-04']
    const person = { key: 'person', employee_uuid: s.uid, team_uuid: s.team, name: 'Synthetic', employee_code: 'LINHTX' }
    const base = summarize_report(days.map(d => ({ ...person, date: d, value: null, count: null, ad_cost: '25', cost_complete: true })),
      [person], days, { [s.team]: true }, 'facebook_sheet')
    // No Sheet for the day: the row without a Sheet number takes the webhook order.
    const live: any = await apply(t, deepcopy(base), s.ctx, days, s.team)
    expect(live['groups']['employee_date'][0]['count']).toBe(1)
    // A Sheet published for the day (for anyone in the Team): the webhook order is not added on top.
    const saved: any = await t.run(() => create('ImportBatch', { kind: 'sheet_metrics', actor_uuid: randomUUID(),
      filename: 'synthetic', storage_key: '', sha256: 'a'.repeat(64), expires_at: new Date(Date.parse('2026-11-06T00:00:00Z')),
      team_uuids: [s.team], baseline: {}, committed_at: new Date(Date.parse('2026-11-05T00:00:00Z')), result: {} }))
    await t.db.query(`INSERT INTO crm_domain_sheetday (team_uuid, date, people, batch_id) VALUES ($1, '2026-11-04', '[]'::jsonb, $2)`, [s.team, saved.uuid])
    const covered: any = await apply(t, deepcopy(base), s.ctx, days, s.team)
    expect(covered['groups']['employee_date'][0]['count']).toBe(null)
    expect(covered['groups']['employee_date'][0]['value']).toBe(null)
    expect(D(covered['metrics']['ad_cost']).eq(25)).toBe(true)
  })

  it.skip('test_php_sales_convert_to_vnd_without_mutating_native_order (stale tail: USD has a default box since 20/11/2026)', () => {})

  it('test_php_sales_convert_to_vnd_without_mutating_native_order (unknown currency EUR)', async () => {
    const s = await setUp(); const t = s.t
    await s.run_rows([[[s.row], 1]])
    const order = await s.only()
    await s.setOrder(order.id, { amount: '699', currency: 'PHP' })
    const details = await s.sourceDetails(order)
    details['normalized'] = { version: 'webcake-books-php-v1', shipping: '80' }
    details['shipping_fee'] = 0 // Raw Webcake price must not override chosen combo ship.
    await s.setSourceDetails(order, details)
    const day = '2026-11-04', team = s.team
    const person = { key: 'person', employee_uuid: s.uid, team_uuid: team, name: 'Synthetic', employee_code: 'LINHTX' }
    const base = summarize_report([{ ...person, date: day, value: null, count: null, ad_cost: '25', cost_complete: true }], [person], [day], { [team]: true }, 'facebook_sheet')
    const result: any = await apply(t, deepcopy(base), s.ctx, [day], team)
    expect(D(result['metrics']['value']).eq('310042')).toBe(true)
    expect(result['metrics']['count']).toBe(1)
    expect(D(result['metrics']['ad_cost']).eq(25)).toBe(true)
    const again: any = await apply(t, deepcopy(result), s.ctx, [day], team)
    expect(String(again['metrics']['value'])).toBe(String(result['metrics']['value']))
    const native = (await s.orders())[0]
    expect([D(native.amount).eq(699), native.currency]).toEqual([true, 'PHP'])
    const rate = await t.run(() => create('SalesExchangeRate', { team_uuid: team, month: '2026-11', rate: '400', version: 1 }))
    const changed: any = await apply(t, deepcopy(base), s.ctx, [day], team)
    expect(D(changed['metrics']['value']).eq('311600')).toBe(true)
    expect(changed['metrics']['count']).toBe(1)
    expect(D(changed['metrics']['ad_cost']).eq(25)).toBe(true)
    expect(changed['webcake_sales']['version']).not.toBe(result['webcake_sales']['version'])
    await t.db.query('DELETE FROM crm_domain_salesexchangerate WHERE id = $1', [rate.id])
    for (const [amount, ship, expected, partial] of [['1199', '0', '477202', false], ['699', null, '278202', true], ['0', '80', '31840', false]] as const) {
      await s.setOrder(order.id, { amount })
      details['normalized']['shipping'] = ship
      await s.setSourceDetails(order, details)
      const checked: any = await apply(t, deepcopy(base), s.ctx, [day], team)
      expect(D(checked['metrics']['value']).eq(expected)).toBe(true)
      expect(checked['groups']['employee_date'][0]['sales_partial']).toBe(partial)
      expect(checked['metrics']['count']).toBe(1)
    }
    await s.setOrder(order.id, { state: 'pending' })
    expect((await apply(t, deepcopy(base), s.ctx, [day], team) as any)['metrics']['value']).toBeNull()
    await s.setOrder(order.id, { state: 'accepted' })
    // Python sets USD here; since 20/11/2026 USD has the default 26250 box (sales_amount.USD_DEFAULT, ADR-0108), so prod
    // prices it (2100000.00). A currency nobody set keeps the original intent: no guessed rate, partial row.
    await s.setOrder(order.id, { currency: 'EUR' })
    const unknown: any = await apply(t, deepcopy(base), s.ctx, [day], team)
    expect(unknown['groups']['employee_date'][0]['value']).toBeNull()
    expect(unknown['groups']['employee_date'][0]['sales_partial']).toBe(true)
  })

  it('test_wrong_page_old_test_draft_and_unknown', async () => {
    const s = await setUp()
    const wrong = { ...s.row, id: randomUUID(), page_id: randomUUID() }
    const old = { ...s.row, id: randomUUID(), inserted_at: '2026-11-03T00:00:00' }
    await s.run_rows([[[wrong, old], 2]])
    expect(await s.count('webcakereportorder')).toBe(0)
    for (const [draft, status, expected] of [[true, 0, 'excluded'], [false, 999, 'pending'], [false, 0, 'accepted']] as const) {
      await s.run_rows([[[{ ...s.row, is_draft: draft, status }], 1]])
      expect((await s.only()).state).toBe(expected)
    }
    await s.run_rows([[[{ ...s.row, status: 5 }], 1]])
    expect((await s.only()).state).toBe('accepted')
  })

  it('test_permission_and_incomplete_scan_do_not_publish', async () => {
    const s = await setUp()
    await s.run_rows([[[s.row], 2], new SyncErr('incomplete_scan')])
    expect(await s.count('webcakereportorder')).toBe(0)
    s.ctx['employees'] = []
    expect((await s.run_rows([[[s.row], 1]]))['state']).toBe('retry_wait')
    expect(await s.count('webcakereportorder')).toBe(0)
  })

  // Both API cases patch crm_domain.cpqc.report_accounts / report_sheet / converted, which cpqc.ts calls from inside the
  // same module (no patch point). Their expected 350000 / 310042 / 278202 / 279600 also predate ADR-0075 (04/12/2026):
  // prod shows every sales total at 90%. The variants below run the real cpqc path (no accounts, no Sheet: the same
  // empty inputs the patches returned) and expect 90% of the Python numbers.
  it.skip('test_standard_api_and_old_preview_url_have_same_totals (patches intra-module cpqc; stale vs ADR-0075)', () => {})
  it.skip('test_statistics_cache_changes_with_orders_shipping_binding_and_fx (patches intra-module cpqc; stale vs ADR-0075)', () => {})

  const apiSetup = async () => {
    const s = await setUp()
    await s.run_rows([[[s.row], 1]])
    // The real report_sheet reads each reference's code/name (the patched one in Python did not).
    s.t.erp.context = { ...s.ctx, employee_uuid: s.uid, actor_uuid: s.c['actor_uuid'],
      employees: [{ uuid: s.uid, team_uuid: s.team, code: 'LINHTX', name: 'Synthetic' }] }
    const query = (extra: Record<string, string> = {}) => '/api/v1/crm/reports/?' + new URLSearchParams({
      report_source: 'facebook_sheet', team: s.team, employee: s.uid, from: '2026-11-04', to: '2026-11-04', ...extra })
    return { ...s, get: (extra: Record<string, string> = {}) => s.t.request('GET', query(extra)) }
  }

  it('test_standard_api_and_old_preview_url_have_same_totals (real cpqc path, ADR-0075 90%)', async () => {
    const s = await apiSetup()
    for (const extra of [{}, { webcake_test: '1' }] as Record<string, string>[]) {
      const response = await s.get(extra)
      expect(response.status, JSON.stringify(response.json)).toBe(200)
      expect(response.json['metrics']['count']).toBe(1)
      expect(D(response.json['metrics']['value']).eq(PyDecimal.of('350000').mul(PyDecimal.of('0.9')))).toBe(true)
    }
    expect((await s.get({ team: randomUUID() })).status).toBe(403)
  })

  it('test_statistics_cache_changes_with_orders_shipping_binding_and_fx (real cpqc path, ADR-0075 90%)', async () => {
    const s = await apiSetup(); const t = s.t
    ;(t.config as any).CRM_REPORT_CACHE_ENABLED = true
    t.config.extra.CRM_REPORT_CACHE_ENABLED = 'true'
    const ninety = (v: string) => PyDecimal.of(v).mul(PyDecimal.of('0.9'))
    const first = await s.get()
    expect(first.status, JSON.stringify(first.json)).toBe(200)
    expect((await s.get()).json).toEqual(first.json)
    const order = await s.only()
    await s.setOrder(order.id, { amount: '699', currency: 'PHP' })
    const details = await s.sourceDetails(order)
    details['normalized'] = { version: 'webcake-books-php-v1', shipping: '80' }
    await s.setSourceDetails(order, details)
    expect(D((await s.get()).json['metrics']['value']).eq(ninety('310042'))).toBe(true)
    details['normalized']['shipping'] = '0'
    await s.setSourceDetails(order, details)
    expect(D((await s.get()).json['metrics']['value']).eq(ninety('278202'))).toBe(true)
    await t.run(() => create('SalesExchangeRate', { team_uuid: s.team, month: '2026-11', rate: '400', version: 1 }))
    const fx = await s.get()
    expect(D(fx.json['metrics']['value']).eq(ninety('279600'))).toBe(true)
    await t.db.query('UPDATE crm_domain_webcakereportbinding SET reporting_enabled = false')
    const disabled = await s.get()
    expect(disabled.json['metrics']['value']).not.toEqual(fx.json['metrics']['value'])
    expect((await s.get({ team: randomUUID() })).status).toBe(403)
  })

  it('test_switch_to_source_prices_revalues_once_and_imports_second_order', async () => {
    const s = await setUp()
    s.row['shipping_fee'] = 0
    await s.run_rows([[[s.row], 1]])
    const old = await s.only(); const pk = old.id
    const second = { ...s.row, id: randomUUID(), display_id: 2 }
    const cfg = s.c['report_binding']
    Object.assign(cfg, { price_mode: 'source', verified_page_currency: 'VND', replace_fixed_test_price: true, include_source_ids: [s.row['id'], second['id']] })
    delete cfg['amount']
    s.write()
    for (let i = 0; i < 3; i++) expect((await s.run_rows([[[s.row, second], 2]]))['state']).toBe('ready')
    const rows = (await s.orders()).filter(o => o.state === 'accepted')
    expect(rows.length).toBe(2)
    expect(rows.reduce((sum, o) => sum.add(D(o.amount)), PyDecimal.of(0)).eq(20000)).toBe(true)
    let current = (await s.orders()).find(o => o.id === pk)
    expect(current.id).toBe(pk); expect(current.revision).toBe(2)
    expect(await s.count('reportpublication', "key LIKE 'webcake:%'")).toBe(3)
    const changed = { ...s.row, total_price: 20000 }
    await s.run_rows([[[changed, second], 2]])
    current = (await s.orders()).find(o => o.id === pk)
    expect(D(current.amount).eq(10000)).toBe(true); expect(current.reason).toBe('content_conflict')
  })

  it('test_source_price_requires_verified_currency_and_shipping', () => {
    const source: Record<string, any> = { currency: '', amount: PyDecimal.of('10000'), details: { shipping_fee: 0 } }
    expect(source_price(source, {})).toBeNull()
    const cfg = { verified_page_currency: 'VND' }
    expect(source_price(source, cfg)!.eq(10000)).toBe(true)
    source.currency = 'PHP'; expect(source_price(source, cfg)).toBeNull()
    source.currency = ''; source.details = {}; expect(source_price(source, cfg)).toBeNull()
    source.details = { shipping_fee: 2000 }; expect(source_price(source, cfg)).toBeNull()
    expect(source_price(source, { ...cfg, total_includes_shipping_verified: true })!.eq(8000)).toBe(true)
    source.details = { shipping_fee: -1 }; expect(source_price(source, cfg)).toBeNull()
  })
})
