// Port of crm_domain/test_combo_pricing.py (ComboPricingTests extends CompanyOrderTests).
// The order list (/api/v1/crm/orders/, views.RecordsView -> combo_pricing.sales_summary) and the company order
// preview/commit come from other modules: those tests run once company_orders.ts and urls.ts load. The price
// endpoints of combo_pricing.ts are mounted directly when urls.ts is missing.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { App } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { extract } from './combo_price_v1.js'
import { CompanyOrderPriceView, OrderPriceView, PreviewPriceView } from './combo_pricing.js'
import { context, source_row, upload } from './crm_sales_testing.js'

const co: any = await import('./company_orders.js').catch(() => null)
const urlsPath = './urls.js'
const urls: any = await import(/* @vite-ignore */ urlsPath).catch(() => null)
const migrationPath = './migrations/0018_combo_pricing.js'
const migration: any = await import(/* @vite-ignore */ migrationPath).catch(() => null)

async function setup() {
  const mount = (app: App, config: any) => {
    if (urls) urls.register(app, config)
    else {
      app.mount('/api/v1/crm/company-orders/review/<uuid:uuid>/', co.CompanyReviewDetailView)
      app.mount('/api/v1/crm/company-orders/<uuid:uuid>/price/', CompanyOrderPriceView)
      app.mount('/api/v1/crm/orders/<uuid:uuid>/price/', OrderPriceView)
      app.mount('/api/v1/crm/imports/<uuid:uuid>/rows/<int:row_number>/price/', PreviewPriceView)
    }
  }
  const t = await crmTestApp([mount])
  t.config.extra.CRM_MEDIA_ROOT = mkdtempSync(join(tmpdir(), 'crm-media-'))
  t.rt.now = () => new Date('2026-11-10T03:00:00Z')
  const ctx = context()
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  const preview = async (rows: any[][]) => t.run(async () => co.preview_company(await upload(rows), 'Asia/Ho_Chi_Minh', {}, ctx))
  const commit = (p: any) => t.run(() => co.commit_company(p.uuid, p.version, ctx))
  const qs = (q: Record<string, string> = {}) => Object.keys(q).length ? '?' + new URLSearchParams(q).toString() : ''
  const get = (url: string, q: Record<string, string> = {}) => { t.erp.context = ctx; return t.request('GET', url + qs(q)) }
  const post = (url: string, body: any) => { t.erp.context = ctx; return t.request('POST', url, body) }
  return { t, ctx, preview, commit, get, post }
}

describe('ComboPricingTests', () => {
  async function daily_employee_sales(php: string, usd: string) {
    const { ctx, preview, commit, get } = await setup()
    const other = randomUUID()
    ctx.employees.push({ uuid: other, code: 'NV002', name: 'Nhân sự hai', team_uuid: ctx.team_uuid })
    const a = source_row({ phone: '111' }); a[8] = 'Combo = 799 PHP + 80 PHP Shipping'
    const b = source_row({ time: 2, phone: '222' }); b[8] = 'Combo = 1299 PHP, Free shipping'
    const c = source_row({ time: 3, phone: '333' }); c[0] = new Date(Date.UTC(2026, 9, 2, 9)); c[8] = 'Combo = 10 USD'
    const d = source_row({ time: 4, phone: '444', code: 'NV002' }); d[8] = 'Chưa biết giá'
    await commit(await preview([a, b, c, d]))
    const result = (await get('/api/v1/crm/orders/', { page_size: '1' })).json
    const daily = result.sales.employee_day
    expect(daily.length).toBe(3)
    const first = daily.find((g: any) => g.date === '2026-10-01' && g.employee_uuid === ctx.employee_uuid)
    expect(first.count).toBe(2)
    expect(first.currencies).toEqual({ PHP: php })
    const unknown = daily.find((g: any) => g.employee_uuid === other)
    expect(unknown.priced_count).toBe(0)
    const filtered = (await get('/api/v1/crm/orders/', { from: '2026-10-02', employee: ctx.employee_uuid })).json.sales.employee_day
    expect(filtered.length).toBe(1)
    expect(filtered[0].currencies).toEqual({ USD: usd })
  }
  // Stale in prod: since ADR-0075 (04/12/2026) views.py shows the Doanh số totals at 90% (mkt_sales_display.ninety),
  // so prod Python itself answers PHP 1960.200 / USD 9.000. Kept as the original; the variant asserts prod.
  it.skip('test_daily_employee_sales_use_all_filtered_orders', () => daily_employee_sales('2178.00', '10.00'))
  it.skipIf(!co || !urls)('test_daily_employee_sales_use_all_filtered_orders (ADR-0075 90% totals)', () => daily_employee_sales('1960.200', '9.000'))

  it.skipIf(!co || !urls)('test_order_table_context_and_daily_drill_preserve_scope', async () => {
    const { t, ctx, preview, commit, get } = await setup()
    const row = source_row(); await commit(await preview([row]))
    const response = (await get('/api/v1/crm/orders/', { from: '2026-10-01', to: '2026-10-01', employee: ctx.employee_uuid })).json
    expect(response.count).toBe(1)
    expect(response.sales.total[0].count).toBe(1)
    expect(response.results[0].order_context.package).toBe(row[8])
    expect(response.results[0].order_context.placed_at).toBeTruthy()
    const o = (await t.db.query<any>('SELECT uuid FROM crm_domain_order')).rows[0]
    await t.db.query('UPDATE crm_domain_order SET employee_uuid = NULL WHERE uuid = $1', [o.uuid])
    const unassigned = (await get('/api/v1/crm/orders/', { employee: 'unassigned' })).json
    expect(unassigned.count).toBe(1)
    expect(unassigned.sales.employee_day[0].employee_uuid).toBeNull()
    await t.db.query('UPDATE crm_domain_order SET employee_uuid = $1 WHERE uuid = $2', [ctx.employee_uuid, o.uuid])
    ctx.role = 'ads'
    expect((await get('/api/v1/crm/orders/', { employee: 'unassigned' })).json.count).toBe(0)
    const result = (await get('/api/v1/crm/orders/')).json.results[0]
    for (const key of ['customer_name', 'customer_phone', 'customer_address']) expect(result).not.toHaveProperty(key)
    const outside = (await get('/api/v1/crm/orders/', { employee: randomUUID() })).json
    expect(outside.count).toBe(0)
    expect(outside.sales.total).toEqual([])
  })

  it('test_extract_cases', () => {
    for (const [text, expected] of [
      ['Buy 1 = 799 PHP + 80 PHP Shipping COD', ['799.00', '80.00']],
      ['Buy COMBO 3 books = 1.299 PHP, Free shipping', ['1299.00', '0.00']],
      ['Combo = 1,299 PHP + Free shipping COD', ['1299.00', '0.00']],
      ['Combo = 12.50 USD', ['12.50', null]],
    ] as const) {
      const p = extract(text)
      expect([p.amount, p.shipping]).toEqual(expected)
    }
    for (const text of ['799 PHP', 'Combo = 799', 'Combo = 799 PHP or 1299 PHP', 'Combo = 799 PHP + 80 USD Shipping', 'Combo = -100 PHP', 'Combo = 10 PHP = 20 PHP', 'Combo = 1,25 PHP']) {
      expect(extract(text).amount).toBeNull()
    }
  })

  async function preview_edit_commit(php: string) {
    const { t, preview, commit, get, post } = await setup()
    let p = await preview([source_row()])
    expect(p.rows[0].pricing.amount).toBe('1299.00')
    const url = `/api/v1/crm/imports/${p.uuid}/rows/1/price/`
    const body: any = { version: p.version, amount: '799', currency: 'PHP', shipping: '80', reason: 'Giá xác nhận' }
    const result = await post(url, body)
    expect(result.status).toBe(200)
    expect((await post(url, body)).status).toBe(409)
    p = result.json; await commit(p)
    const o = (await t.db.query<any>('SELECT * FROM crm_domain_order')).rows[0]
    expect(o.value).toBeNull()
    const data = (await get('/api/v1/crm/orders/')).json
    expect(data.sales.total[0].currencies).toEqual({ PHP: php })
    const price = data.results[0].pricing
    expect(price.source).toBe('manual')
    const edit = `/api/v1/crm/orders/${o.uuid}/price/`
    Object.assign(body, { version: price.version, amount: '900.00', shipping: null })
    expect((await post(edit, body)).status).toBe(200)
    expect((await post(edit, body)).status).toBe(409)
    expect((await t.db.query<any>("SELECT COUNT(*)::int AS n FROM crm_domain_audit WHERE action = 'company_order.price'")).rows[0].n).toBe(1)
    expect((await post(url, { ...body, version: p.version + 1 })).status).toBe(400)
  }
  // Stale in prod (ADR-0075 90% totals): prod Python answers PHP 791.100.
  it.skip('test_preview_edit_commit_totals_and_order_edit', () => preview_edit_commit('879.00'))
  it.skipIf(!co || !urls)('test_preview_edit_commit_totals_and_order_edit (ADR-0075 90% totals)', () => preview_edit_commit('791.100'))

  // Stale in prod: since 18/11/2026 company_orders.classify accepts an exact repeat without a pending review row (see
  // test_company_orders.test.ts), and ADR-0075 shows totals at 90%; prod Python fails the original the same way.
  it.skip('test_pending_missing_and_mixed_currency', async () => {
    const { t, preview, commit, get, post } = await setup()
    const a = source_row(); a[8] = 'Combo = 799 PHP + 80 PHP Shipping COD'
    const b = source_row({ time: 2 }); b[8] = a[8]
    const c = source_row({ time: 3, phone: '111' }); c[8] = 'Unknown'
    const d = source_row({ time: 4, phone: '222' }); d[8] = 'Combo = 10 USD'
    await commit(await preview([a, b, c, d]))
    let data = (await get('/api/v1/crm/orders/')).json.sales.total[0]
    expect(data.count).toBe(2); expect(data.priced_count).toBe(0); expect(data.currencies).toEqual({ USD: '10.00' })
    let s = (await t.db.query<any>("SELECT * FROM crm_domain_companyordersource WHERE state = 'pending' ORDER BY uuid LIMIT 1")).rows[0]
    const edit = await post(`/api/v1/crm/company-orders/${s.uuid}/price/`, { version: s.version, amount: '799', currency: 'PHP', shipping: '80', reason: 'Xác nhận hàng chờ' })
    expect(edit.status).toBe(200)
    s = (await t.db.query<any>('SELECT * FROM crm_domain_companyordersource WHERE uuid = $1', [s.uuid])).rows[0]
    await post(`/api/v1/crm/company-orders/review/${s.uuid}/`, { version: s.version, action: 'keep', reason: 'Mua riêng' })
    data = (await get('/api/v1/crm/orders/')).json.sales.total[0]
    expect(data.currencies).toEqual({ PHP: '879.00', USD: '10.00' })
    expect(data.count).toBe(3); expect(data.priced_count).toBe(1)
    expect((await get('/api/v1/crm/orders/', { from: '2026-10-02' })).json.sales.total).toEqual([])
  })

  it.skipIf(!co || !urls)('test_pending_missing_and_mixed_currency (current classify, 90% totals)', async () => {
    const { t, preview, commit, get } = await setup()
    const a = source_row(); a[8] = 'Combo = 799 PHP + 80 PHP Shipping COD'
    const b = source_row({ time: 2 }); b[8] = a[8]
    const c = source_row({ time: 3, phone: '111' }); c[8] = 'Unknown'
    const d = source_row({ time: 4, phone: '222' }); d[8] = 'Combo = 10 USD'
    await commit(await preview([a, b, c, d]))
    expect((await t.db.query<any>("SELECT count(*)::int AS n FROM crm_domain_companyordersource WHERE state = 'pending'")).rows[0].n).toBe(0)
    const data = (await get('/api/v1/crm/orders/')).json.sales.total[0]
    expect(data.currencies).toEqual({ PHP: '791.100', USD: '9.000' })
    expect(data.count).toBe(3); expect(data.priced_count).toBe(1)
    expect((await get('/api/v1/crm/orders/', { from: '2026-10-02' })).json.sales.total).toEqual([])
  })

  it.skipIf(!co || !migration)('test_price_permissions_and_migration_preserves_manual', async () => {
    const { t, ctx, preview, commit, post } = await setup()
    await commit(await preview([source_row()]))
    const o = (await t.db.query<any>('SELECT * FROM crm_domain_order')).rows[0]
    const s = (await t.db.query<any>('SELECT * FROM crm_domain_companyordersource WHERE order_id = $1', [o.uuid])).rows[0]
    const body = { version: s.version, amount: '50', currency: 'PHP', shipping: null, reason: 'Sửa giá' }
    const url = `/api/v1/crm/orders/${o.uuid}/price/`
    ctx.role = 'ads'; expect((await post(url, body)).status).toBe(403)
    ctx.role = 'leader'; ctx.teams = []; expect((await post(url, body)).status).toBe(404)
    await t.db.query('UPDATE crm_domain_companyordersource SET pricing = $1 WHERE uuid = $2', [JSON.stringify({ source: 'manual', amount: '50', currency: 'PHP', shipping: null }), s.uuid])
    await t.run(() => migration.backfill(null, null))
    const after = (await t.db.query<any>('SELECT pricing FROM crm_domain_companyordersource WHERE uuid = $1', [s.uuid])).rows[0]
    expect(after.pricing.amount).toBe('50')
  })
})
