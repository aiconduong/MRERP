// Port of the endpoint cases of crm_domain/tests.py (CRMTests) that exercise views.py: orders/costs/settlements lists,
// detail, exports, imports, source files, COD confirmation and the default reports. The services-only cases live in
// tests_services.test.ts; the workbook parser cases in the workbooks port. Views are mounted here like urls.py.
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'
import { commit, preview } from './services.js'
import { COLUMNS, workbook } from './workbooks.js'
import { CommitView, ConfirmView, ContextView, ExportView, ImportDetailView, ImportsView, RecordsView, ReportsView, SourceView, TemplateView } from './views.js'

export function register(app: App) {
  const p = '/api/v1/crm/'
  app.mount(p + 'context/', ContextView)
  app.mount(p + 'reports/', ReportsView)
  app.mount(p + 'imports/', ImportsView)
  app.mount(p + 'imports/<uuid:uuid>/', ImportDetailView)
  app.mount(p + 'imports/<uuid:uuid>/commit/', CommitView)
  app.mount(p + 'imports/<uuid:uuid>/source/', SourceView)
  app.mount(p + 'templates/<str:kind>/', TemplateView)
  app.mount(p + 'exports/<str:kind>/', ExportView)
  app.mount(p + 'settlements/<uuid:uuid>/confirm/', ConfirmView)
  app.mount(p + '<str:kind>/', RecordsView)
  app.mount(p + '<str:kind>/<uuid:uuid>/', RecordsView)
}

function order_row(code = 'DH001', changes: Record<string, string> = {}) {
  return {
    code, line_code: 'L1', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', source: 'Google Sheet',
    customer_name: 'Khách giả Nguyễn An', customer_phone: '0900000001', customer_address: 'Địa chỉ giả', product: 'Sản phẩm mẫu',
    quantity: '2', unit_price: '50000', processing: 'Đã xác nhận', delivery: 'Giao thành công', payment: 'Chưa thanh toán',
    carrier: 'Kho mẫu', waybill: code + '-VD', cod_due: '100000', ...changes,
  }
}
function cost_row(changes: Record<string, string> = {}) {
  return { code: 'CP001', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', platform: 'Meta', account: 'Tài khoản mẫu', amount: '25000', note: 'Dữ liệu giả', ...changes }
}
function settlement_row(changes: Record<string, string> = {}) {
  return { code: 'TT001', period: 'Kỳ mẫu', carrier: 'Kho mẫu', waybill: 'DH001-VD', collected: '100000', shipping_fee: '10000', storage_fee: '0', return_fee: '0', other_fee: '0', received: '90000', date: '2026-10-02', ...changes }
}

async function setup() {
  const t = await crmTestApp([register])
  // The Python suite ran in December 2026 (orders of 2026-10-01 are inside the ads viewer's history window).
  t.rt.now = () => new Date('2026-12-07T05:00:00Z')
  const media = mkdtempSync(join(tmpdir(), 'crm-media-'))
  t.config.extra.CRM_MEDIA_ROOT = media
  const ctx = context()
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  const upload = async (kind: string, rows: any[], c: any = null) => {
    const raw = await workbook(COLUMNS[kind], rows)
    return (await t.run(() => preview({ filename: 'qa.xlsx', data: raw }, kind, c ?? ctx)))[0]
  }
  const ingest = async (kind: string, rows: any[]) => {
    const batch = await upload(kind, rows)
    return t.run(() => commit(batch.uuid, batch.version, ctx))
  }
  return { t, ctx, media, upload, ingest }
}

const one = async (t: CrmTestApp, sql: string, params: unknown[] = []) => (await t.db.query<any>(sql, params)).rows[0]
const D = (v: unknown) => PyDecimal.of(String(v))

async function sheetText(raw: Buffer): Promise<string> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(raw as any)
  const values: unknown[] = []
  book.worksheets[0].eachRow(r => values.push(r.values))
  return JSON.stringify(values)
}

function multipart(fields: Record<string, string>, files: Record<string, { filename: string; data: Buffer }>): { body: Buffer; headers: Record<string, string> } {
  const boundary = '----crmtestboundary'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const [k, f] of Object.entries(files)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${f.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('CRMTests (views)', () => {
  it('test_ads_scope_and_customer_redaction_list_detail_export', async () => {
    const { t, ctx, ingest } = await setup()
    await ingest('orders', [order_row(), order_row('OTHER', { team_code: 'T02', employee_code: '' }), order_row('SHARED', { employee_code: '' })])
    ctx.role = 'ads'
    const result = await t.request('GET', '/api/v1/crm/orders/')
    expect(result.status).toBe(200)
    expect(result.json.count).toBe(1)
    const own = result.json.results[0]
    for (const url of ['/api/v1/crm/orders/', `/api/v1/crm/orders/${own.uuid}/`, '/api/v1/crm/exports/orders/']) {
      const r = await t.request('GET', url)
      expect(r.status).toBe(200)
      if (!url.includes('exports')) {
        for (const key of ['customer_name', 'customer_phone', 'customer_address']) expect(r.text).not.toContain(key)
      } else {
        const raw = (await t.app.fastify.inject({ method: 'GET', url, headers: { host: 'testserver', cookie: 'sessionid=s; csrftoken=c' } })).rawPayload
        const text = await sheetText(raw)
        expect(text).not.toContain('Khách giả')
        expect(text).not.toContain('0900000001')
      }
    }
    const other = await one(t, "SELECT uuid FROM crm_domain_order WHERE code = 'OTHER'")
    expect((await t.request('GET', `/api/v1/crm/orders/${other.uuid}/`)).status).toBe(404)
  })

  it('test_ads_denied_source_import_cod_and_cost_shared', async () => {
    const { t, ctx, ingest } = await setup()
    const batch = await ingest('orders', [order_row()])
    await ingest('costs', [cost_row(), cost_row({ code: 'SHARED', employee_code: '' })])
    ctx.role = 'ads'
    for (const url of ['/api/v1/crm/imports/', `/api/v1/crm/imports/${batch.uuid}/source/`, '/api/v1/crm/settlements/', '/api/v1/crm/templates/orders/']) {
      expect((await t.request('GET', url)).status).toBe(403)
    }
    expect((await t.request('GET', '/api/v1/crm/costs/')).json.count).toBe(1)
    expect((await t.request('POST', `/api/v1/crm/imports/${batch.uuid}/commit/`, { version: 1 })).status).toBe(403)
  })

  it('test_leader_outside_scope_cannot_overwrite_existing_code', async () => {
    const { t, ctx, upload, ingest } = await setup()
    await ingest('orders', [order_row('DH001', { team_code: 'T02', employee_code: '' })])
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(0, 1)
    const batch = await upload('orders', [order_row()])
    expect(batch.errors.length).toBeGreaterThan(0)
    let status = 0
    try { await t.run(() => commit(batch.uuid, 1, ctx)) } catch (e: any) { status = e.status }
    expect(status).toBe(400)
    expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
  })

  // Stale in the prod image: ADR-0075 (04/12/2026) shows order totals at 90%, so Python itself now answers 7.20
  // for order_value_to_ads (180000 / 25000). The current behaviour is checked in the next test.
  it.skip('test_report_matches_filters_and_distinguishes_missing_spend', () => {})

  it('test_report_matches_filters_and_distinguishes_missing_spend (ADR-0075 totals at 90%)', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row(), order_row('DH002', { delivery: 'Hoàn hàng' })])
    let m = (await t.request('GET', '/api/v1/crm/reports/')).json.metrics
    expect(m.count).toBe(2)
    expect(m.ad_cost).toBeNull()
    expect(m.cost_per_order).toBeNull()
    await ingest('costs', [cost_row()])
    m = (await t.request('GET', '/api/v1/crm/reports/')).json.metrics
    expect(m.order_value_to_ads).toBe('7.20')
    expect(m.delivered_rate).toBe('50.00')
    expect((await t.request('GET', '/api/v1/crm/reports/?status=Ho%C3%A0n%20h%C3%A0ng')).json.metrics.count).toBe(1)
  })

  it('test_zero_cost_differs_from_missing', async () => {
    const { t, ingest } = await setup()
    await ingest('costs', [cost_row({ amount: '0' })])
    const m = (await t.request('GET', '/api/v1/crm/reports/')).json.metrics
    expect(D(m.ad_cost).eq(0)).toBe(true)
    expect(m.order_value_to_ads).toBeNull()
  })

  it('test_cod_ambiguous_or_unmatched_cannot_confirm', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row(), order_row('DH002', { waybill: 'DH001-VD' })])
    await ingest('settlements', [settlement_row()])
    await t.db.query("UPDATE crm_domain_settlement SET waybill = 'NONE'")
    expect((await t.request('GET', '/api/v1/crm/settlements/')).json.results[0].can_confirm).toBe(false)
  })

  it('test_leader_cannot_confirm_cod', async () => {
    const { t, ctx, ingest } = await setup()
    await ingest('orders', [order_row()]); await ingest('settlements', [settlement_row()])
    ctx.role = 'leader'
    const item = await one(t, 'SELECT uuid FROM crm_domain_settlement')
    const order = await one(t, 'SELECT uuid FROM crm_domain_order')
    const response = await t.request('POST', `/api/v1/crm/settlements/${item.uuid}/confirm/`, { version: 1, order_uuid: order.uuid })
    expect(response.status).toBe(403)
  })

  it('test_retention_preserves_records_and_audit', async () => {
    const { t, media, ingest } = await setup()
    const batch = await ingest('orders', [order_row()])
    const source = join(media, batch.storage_key)
    expect(existsSync(source)).toBe(true)
    await t.db.query('UPDATE crm_domain_importbatch SET expires_at = $2 WHERE uuid = $1', [batch.uuid, new Date(t.rt.now!().getTime() - 1000)])
    expect((await t.request('GET', `/api/v1/crm/imports/${batch.uuid}/source/`)).status).toBe(410)
    const { purge_sources } = await import('./tasks.js')
    expect((await t.run(() => purge_sources())).purged).toBe(1)
    expect((await t.run(() => purge_sources())).purged).toBe(0)
    expect(existsSync(source)).toBe(false)
    expect(Number((await one(t, 'SELECT count(*)::int AS n FROM crm_domain_order')).n)).toBe(1)
    expect(Number((await one(t, 'SELECT count(*)::int AS n FROM crm_domain_audit')).n)).toBe(1)
  })

  it('test_file_and_date_validation (endpoint part)', async () => {
    const { t } = await setup()
    expect((await t.request('GET', '/api/v1/crm/orders/?team=not-a-uuid')).status).toBe(400)
    expect((await t.request('GET', '/api/v1/crm/orders/?page=-1')).status).toBe(400)
    expect((await t.request('GET', '/api/v1/crm/reports/?from=bad')).status).toBe(400)
  })

  it('test_source_scope_after_grant_change', async () => {
    const { t, ctx, ingest } = await setup()
    const batch = await ingest('orders', [order_row()])
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(1)
    expect((await t.request('GET', `/api/v1/crm/imports/${batch.uuid}/source/`)).status).toBe(403)
  })

  it('test_scope_rechecked_on_detail_export_and_report', async () => {
    const { t, ctx, ingest } = await setup()
    await ingest('orders', [order_row()])
    const order = await one(t, 'SELECT uuid FROM crm_domain_order')
    ctx.role = 'ads'; ctx.team_uuid = ctx.teams[1].uuid
    expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
    expect((await t.request('GET', `/api/v1/crm/orders/${order.uuid}/`)).status).toBe(404)
    expect((await t.request('GET', '/api/v1/crm/reports/')).json.metrics.count).toBe(0)
  })

  it('test_bridge_fail_closed_no_cookie', async () => {
    const { t } = await setup()
    expect((await t.request('GET', '/api/v1/crm/orders/', undefined, { cookie: '' })).status).toBe(403)
  })

  it('test_bridge_network_failure_is_503_without_cookie_leak', async () => {
    const { t } = await setup()
    t.config.transport = async () => { throw new Error('fake-session-secret') }
    const response = await t.request('GET', '/api/v1/crm/orders/', undefined, { cookie: 'sessionid=fake-session-secret' })
    expect(response.status).toBe(503)
    expect(response.text).not.toContain('fake-session-secret')
  })

  // Stale in the prod image: ADR-0075 shows 90% (180000.000); Python itself no longer answers 200000.
  it.skip('test_product_search_never_duplicates_report_orders', () => {})

  it('test_product_search_never_duplicates_report_orders (ADR-0075 totals at 90%)', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row(), order_row('DH001', { line_code: 'L2' })])
    const report = (await t.request('GET', '/api/v1/crm/reports/?search=S%E1%BA%A3n')).json
    expect(report.metrics.count).toBe(1)
    expect(report.groups.date[0].count).toBe(1)
    expect(D(report.metrics.value).eq('180000')).toBe(true)
  })

  it('test_import_detail_post_is_not_supported', async () => {
    const { t, ingest } = await setup()
    const batch = await ingest('orders', [order_row()])
    expect((await t.request('POST', `/api/v1/crm/imports/${batch.uuid}/`, {})).status).toBe(405)
  })

  it('test_decimal_report_json_never_uses_float', async () => {
    const { t, ingest } = await setup()
    await ingest('costs', [cost_row({ amount: '9999999999999999.99' })])
    const response = await t.request('GET', '/api/v1/crm/reports/')
    expect(response.json.metrics.ad_cost).toBe('9999999999999999.99')
  })

  it('test_invalid_file_error_has_readable_detail', async () => {
    const { t } = await setup()
    const { body, headers } = multipart({ kind: 'orders' }, { file: { filename: 'broken.xlsx', data: Buffer.from('broken') } })
    const response = await t.request('POST', '/api/v1/crm/imports/', body, headers)
    expect(response.status).toBe(400)
    expect(response.json.detail).toContain('XLSX')
  })
})

describe('views (Node-side checks)', () => {
  it('orders list keeps the Python response layout and payload keys', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row()])
    const r = await t.request('GET', '/api/v1/crm/orders/')
    expect(Object.keys(r.json)).toEqual(['count', 'sales', 'groups', 'review_count', 'page', 'page_size', 'results'])
    expect(Object.keys(r.json.groups)).toEqual(['date', 'team', 'employee', 'product'])
    expect(r.json.groups.product).toEqual([{ lines__product: 'Sản phẩm mẫu', count: 1 }])
    const row = r.json.results[0]
    expect(Object.keys(row).slice(-2)).toEqual(['uuid', 'version'])
    expect(row.value).toBe('100000.00')
    const detail = await t.request('GET', `/api/v1/crm/orders/${row.uuid}/`)
    expect(Object.keys(detail.json)).toContain('reconciliation')
    expect(detail.json.history[0].action).toBe('import.create')
    expect(detail.json.history[0].created_at).toMatch(/Z$/)
  })

  it('ordering and paging are validated like Python', async () => {
    const { t } = await setup()
    expect((await t.request('GET', '/api/v1/crm/orders/?ordering=amount')).json).toEqual({ detail: 'Thứ tự sắp xếp không được hỗ trợ.' })
    expect((await t.request('GET', '/api/v1/crm/costs/?page_size=101')).json).toEqual({ detail: 'Trang hoặc số dòng không hợp lệ.' })
    expect((await t.request('GET', '/api/v1/crm/performance/')).status).toBe(404)
    expect((await t.request('GET', '/api/v1/crm/unknown/')).status).toBe(404)
  })

  it('reports metrics keep the Python key order', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row()])
    const m = (await t.request('GET', '/api/v1/crm/reports/')).json.metrics
    expect(Object.keys(m)).toEqual(['count', 'delivered_count', 'delivered_value', 'returned_count', 'cancelled_count', 'value', 'ad_cost',
      'ad_cost_count', 'average_order', 'cost_per_order', 'order_value_to_ads', 'delivered_value_to_ads', 'delivered_rate', 'returned_rate', 'cancelled_rate'])
    expect(m.value).toBe('90000.000')
    expect(m.delivered_value).toBe('90000.000')
    expect(m.average_order).toBe('90000.00')
  })
})
