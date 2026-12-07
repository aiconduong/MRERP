// Port of crm_domain/test_performance.py (PerformanceTests).
// patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx) -> t.erp.context (the ERP stub).
// Cases that also read the orders/costs/exports/imports/templates/reports endpoints or tasks.purge_sources run once
// those ports (urls.ts / views.ts / tasks.ts) exist; until then they are skipped (TODO-PORT).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { type App, localDate } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'
import { PerformanceView, TargetView, save_target } from './performance.js'
import { commit, preview } from './services.js'
import { COLUMNS, workbook } from './workbooks.js'

const dynamic = (p: string): Promise<any> => import(/* @vite-ignore */ p).catch(() => null)
const urls: any = await dynamic('./urls.js')
const tasks: any = await dynamic('./tasks.js')

function register(app: App) {
  if (urls) return urls.register(app)
  app.mount('/api/v1/crm/performance/', PerformanceView)
  app.mount('/api/v1/crm/performance/<uuid:uuid>/', PerformanceView)
  app.mount('/api/v1/crm/targets/', TargetView)
}

const thisMonth = () => localDate(new Date()).slice(0, 7)
const dec = (v: unknown) => PyDecimal.of(String(v))

function performance_row(changes: Record<string, string> = {}) {
  return {
    month: thisMonth(), team_code: 'T01', employee_code: 'NV001',
    personal_sales: '1000000', clearance_target: '100000', clearance_sales: '125000',
    clearance_profit: '-5000', clearance_cost: '25000', ...changes,
  }
}
// tests.order_row(code='DH001', **changes) / tests.cost_row(**changes) (same fixtures as tests_services.test.ts)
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

const status = async (p: Promise<unknown>) => { try { await p; return 0 } catch (e: any) { return e?.status ?? -1 } }

describe('PerformanceTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let person: string, peer: string

  beforeEach(async () => {
    t = await crmTestApp([register])
    t.config.extra.CRM_MEDIA_ROOT = mkdtempSync(join(tmpdir(), 'crm-media-'))
    ctx = context()
    person = ctx.employee_uuid
    peer = randomUUID()
    ctx.employees.push({ uuid: peer, code: 'NV002', name: 'Trần Quốc Bảo', job_title: 'Nhân sự chạy Ads', team_uuid: ctx.team_uuid })
    ctx.performance_employees = structuredClone(ctx.employees)
    await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
    // side_effect=lambda request: self.ctx: every request reads the current ctx.
    Object.defineProperty(t.erp, 'context', { get: () => ctx, set: () => {}, configurable: true })
  })

  async function upload(rows: any[], kind = 'performance', filename = 'mau.xlsx') {
    const raw = await workbook(COLUMNS[kind], rows)
    return (await t.run(() => preview({ filename, data: raw }, kind, ctx)))[0]
  }
  async function ingest(rows: any[], kind = 'performance', reason = '') {
    const b = await upload(rows, kind)
    return t.run(() => commit(b.uuid, b.version, ctx, reason))
  }
  const report = (params: Record<string, string> = {}) =>
    t.request('GET', '/api/v1/crm/performance/?' + new URLSearchParams({ team: ctx.team_uuid, month: thisMonth(), ...params }))
  const target = (changes: Record<string, any> = {}) =>
    ({ team_uuid: ctx.team_uuid, employee_uuid: person, month: thisMonth(), target: '100000', version: 0, reason: '', ...changes })
  const count = async (sql: string, params: unknown[] = []) => Number((await t.db.query<any>(`SELECT count(*)::int AS n FROM ${sql}`, params)).rows[0].n)

  it('test_preview_not_published_and_confirmed_source_kept_separate', async () => {
    const b = await upload([performance_row()])
    expect(await count('crm_domain_performancesummary')).toBe(0)
    expect((await report()).json.results.every((r: any) => r.personal_sales === null)).toBe(true)
    await t.run(() => commit(b.uuid, b.version, ctx))
    const rows = (await report()).json.results
    const own = rows.find((r: any) => r.employee_uuid === person)
    expect(dec(own.completion).eq(dec('125.00'))).toBe(true)
    expect(dec(own.clearance_profit).eq(dec('-5000.00'))).toBe(true)
    expect(dec(own.computed.value).eq(dec(0))).toBe(true)
    expect(own.rank).toBe(1)
    const details = (await t.request('GET', `/api/v1/crm/performance/${own.uuid}/`)).json
    expect(details.confirmed_at).toBeTruthy()
    expect(details.source_filename).toBe('mau.xlsx')
    expect(details.history.length).toBe(1)
  })

  it('test_dense_ties_missing_values_and_zero_targets', async () => {
    await ingest([performance_row(), performance_row({ employee_code: 'NV002', clearance_target: '0', clearance_sales: '', clearance_profit: '0' })])
    let rows = (await report()).json.results
    expect(rows.map((r: any) => r.rank)).toEqual([1, 1])
    rows = (await report({ metric: 'completion' })).json.results
    expect(rows.map((r: any) => r.rank)).toEqual([1, null])
    expect(rows[1].completion).toBe(null)
    await ingest([performance_row({ employee_code: 'NV002', personal_sales: '900000', clearance_target: '0', clearance_sales: '', clearance_profit: '0' })])
    expect((await report()).json.results.map((r: any) => r.rank)).toEqual([1, 2])
  })

  it.skipIf(!urls)('test_ads_peer_aggregate_without_raw_record_or_file_access', async () => {
    const batch = await ingest([performance_row({ employee_code: 'NV002' })])
    const today = thisMonth() + '-01'
    await ingest([order_row('DH001', { date: today, employee_code: 'NV002' }), order_row('SHARED', { date: today, employee_code: '' })], 'orders')
    await ingest([cost_row({ date: today, employee_code: 'NV002' }), cost_row({ code: 'SHARED', date: today, employee_code: '', amount: '0' })], 'costs')
    ctx.role = 'ads'; ctx.employees = ctx.employees.slice(0, 1)
    const r = await report(); expect(r.status).toBe(200)
    const peerRow = r.json.results.find((x: any) => x.employee_uuid === peer)
    expect(peerRow.computed.count).toBe(1)
    expect(dec(r.json.unassigned.ad_cost).eq(dec(0))).toBe(true)
    expect(r.json.computed_totals.count).toBe(2)
    const detail = await t.request('GET', `/api/v1/crm/performance/${peerRow.uuid}/`)
    expect(detail.status).toBe(200)
    for (const field of ['customer_phone', 'customer_address', 'storage_key', 'source_batch_uuid', 'source_filename']) expect(detail.text).not.toContain(field)
    for (const kind of ['orders', 'costs']) {
      expect((await t.request('GET', `/api/v1/crm/${kind}/`)).json.count).toBe(0)
      expect((await t.request('GET', `/api/v1/crm/exports/${kind}/`)).status).toBe(200)
    }
    expect((await t.request('GET', `/api/v1/crm/imports/${batch.uuid}/source/`)).status).toBe(403)
    expect((await t.request('GET', '/api/v1/crm/exports/performance/')).status).toBe(404)
    expect((await report({ team: ctx.teams[1].uuid })).status).toBe(403)
  })

  it.skipIf(!urls)('test_roles_and_current_scope', async () => {
    await ingest([performance_row()])
    ctx.role = 'accountant'
    expect((await report()).status).toBe(200)
    expect((await t.request('POST', '/api/v1/crm/targets/', target())).status).toBe(403)
    expect((await t.request('GET', '/api/v1/crm/templates/performance/')).status).toBe(403)
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(0, 1)
    expect((await report()).status).toBe(200)
    expect((await report({ team: randomUUID() })).status).toBe(403)
    const row = (await t.db.query<any>('SELECT uuid FROM crm_domain_performancesummary')).rows[0]
    ctx.teams = []
    expect((await t.request('GET', `/api/v1/crm/performance/${row.uuid}/`)).status).toBe(404)
  })

  it('test_target_reason_version_and_past_policy', async () => {
    ctx.role = 'leader'
    let obj: any = await t.run(() => save_target(ctx, target()))
    expect(await status(t.run(() => save_target(ctx, target({ target: '200000' }))))).toBe(409)
    expect(await status(t.run(() => save_target(ctx, target({ version: obj.version, target: '200000' }))))).toBe(400)
    obj = await t.run(() => save_target(ctx, target({ version: obj.version, target: '200000', reason: 'Điều chỉnh kế hoạch' })))
    expect(obj.version).toBe(2)
    const old_month = '2020-01'
    expect(await status(t.run(() => save_target(ctx, target({ month: old_month }))))).toBe(403)
    ctx.role = 'ceo'
    expect(dec((await t.run(() => save_target(ctx, target({ month: old_month })))).clearance_target).eq(dec('100000'))).toBe(true)
    expect(await count(`crm_domain_audit WHERE action = 'performance.target'`)).toBe(3)
  })

  it('test_import_retry_and_stale_target_roll_back', async () => {
    const obj: any = await t.run(() => save_target(ctx, target()))
    const b = await upload([performance_row(), performance_row({ employee_code: 'NV002' })])
    await t.run(() => save_target(ctx, target({ version: obj.version, target: '200000', reason: 'Đổi mục tiêu' })))
    expect(await status(t.run(() => commit(b.uuid, b.version, ctx, 'Cập nhật file')))).toBe(409)
    expect(await count('crm_domain_performancesummary WHERE employee_uuid = $1', [peer])).toBe(0)
    const done: any = await ingest([performance_row({ clearance_target: '200000' })])
    await t.run(() => commit(done.uuid, 1, ctx))
    const same: any = await ingest([performance_row({ clearance_target: '200000' })])
    expect(same.result.unchanged).toBe(1)
    expect(await count('crm_domain_performancesummary')).toBe(1)
  })

  it('test_invalid_workbook_is_all_or_nothing', async () => {
    for (const changes of [{ month: '2026-13' }, { employee_code: 'Nguyễn Minh Anh' }, { team_code: 'T02' }, { personal_sales: '-1' }, { clearance_cost: '=1+1' }] as Record<string, string>[]) {
      const b = await upload([performance_row({ employee_code: 'NV002' }), performance_row(changes)])
      expect(b.errors.length).toBeTruthy()
      expect(await status(t.run(() => commit(b.uuid, 1, ctx)))).toBe(400)
    }
    expect(await count('crm_domain_performancesummary')).toBe(0)
    expect((await upload([performance_row(), performance_row()])).errors.length).toBeTruthy()
  })

  it('test_formula_rejected_and_decimal_json_exact', async () => {
    const raw = await workbook(COLUMNS.performance, [performance_row()])
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(raw as any)
    book.worksheets[0].getCell('D2').value = { formula: '1+1' } as any
    const out = Buffer.from(await book.xlsx.writeBuffer())
    const b = (await t.run(() => preview({ filename: 'formula.xlsx', data: out }, 'performance', ctx)))[0]
    expect(b.errors.length).toBeTruthy()
    await ingest([performance_row({ personal_sales: '9999999999999999.99' })])
    const row = (await report()).json.results.find((r: any) => r.employee_uuid === person)
    expect(row.personal_sales).toBe('9999999999999999.99')
  })

  async function report_group_sum(unassigned: string) {
    const rows = [order_row(), order_row('DH001', { line_code: 'L2', quantity: '1', unit_price: '25000' }), order_row('PEER', { employee_code: 'NV002' }), order_row('SHARED', { employee_code: '' })]
    await ingest(rows, 'orders')
    await ingest([cost_row(), cost_row({ code: 'SHARED', employee_code: '', amount: '0' })], 'costs')
    const data = (await t.request('GET', '/api/v1/crm/reports/?search=' + encodeURIComponent('Sản'))).json
    const groups = data.groups.employee_uuid
    expect(groups.reduce((s: number, r: any) => s + r.count, 0)).toBe(2) // Unassigned remains only in Team total.
    const sum = (k: string) => groups.reduce((s: PyDecimal, r: any) => s.add(dec(r[k] ?? 0)), PyDecimal.of(0))
    expect(sum('value').eq(dec(data.metrics.value).sub(dec(unassigned)))).toBe(true)
    expect(sum('ad_cost').eq(dec(data.metrics.ad_cost))).toBe(true)
    expect(data.metrics.count).toBe(3)
  }
  // Stale in prod: since ADR-0075 (04/12/2026) ReportsView shows every sales total at 90% (performance.NINETY), so the
  // unassigned SHARED order adds 90000, not 100000, to metrics.value; prod Python fails the original the same way.
  it.skip('test_report_group_sum_and_multiline_deduplication', () => report_group_sum('100000'))
  it.skipIf(!urls)('test_report_group_sum_and_multiline_deduplication (ADR-0075 90% totals)', () => report_group_sum('90000'))

  it('test_missing_spend_zero_target_and_invalid_filters', async () => {
    await ingest([performance_row({ clearance_target: '', clearance_sales: '0', personal_sales: '0' })])
    const own = (await report()).json.results.find((r: any) => r.employee_uuid === person)
    expect(own.rank).toBe(1); expect(own.completion).toBe(null)
    expect(own.computed.ad_cost).toBe(null)
    for (const params of [{ team: 'bad' }, { month: '2026-13' }, { metric: 'clearance_cost' }] as Record<string, string>[]) expect((await report(params)).status).toBe(400)
    expect((await t.request('GET', '/api/v1/crm/performance/')).status).toBe(400)
  })

  it('test_employee_move_revalidates_preview', async () => {
    const b = await upload([performance_row()])
    ctx.employees[0].team_uuid = ctx.teams[1].uuid
    expect(await status(t.run(() => commit(b.uuid, 1, ctx)))).toBe(409)
  })

  it('test_import_target_reason_and_past_changes', async () => {
    await ingest([performance_row()])
    let b = await upload([performance_row({ clearance_target: '200000' })])
    expect(await status(t.run(() => commit(b.uuid, 1, ctx)))).toBe(400)
    expect(dec((await t.db.query<any>('SELECT clearance_target FROM crm_domain_performancesummary')).rows[0].clearance_target).eq(dec('100000'))).toBe(true)
    ctx.role = 'leader'
    b = await upload([performance_row({ month: '2020-01' })])
    expect(b.errors.length).toBeTruthy()
  })

  it('test_account_bridge_errors_fail_closed', async () => {
    // AuthenticationFailed: ERP answers not_authenticated; IdentityUnavailable: ERP unreachable.
    Object.defineProperty(t.erp, 'context', { value: null, writable: true, configurable: true })
    expect([403, 503]).toContain((await report()).status)
    t.config.transport = async () => { throw new Error('URLError') }
    expect([403, 503]).toContain((await report()).status)
  })

  it.skipIf(!urls || !tasks)('test_source_retention_preserves_summary_and_history', async () => {
    const b: any = await ingest([performance_row()])
    await t.db.query(`UPDATE crm_domain_importbatch SET expires_at = now() - interval '1 day' WHERE uuid = $1`, [b.uuid])
    await t.run(() => tasks.purge_sources())
    const obj = (await t.db.query<any>('SELECT uuid, confirmed_at FROM crm_domain_performancesummary')).rows[0]
    expect(obj.confirmed_at).not.toBe(null)
    expect((await t.request('GET', `/api/v1/crm/imports/${b.uuid}/source/`)).status).toBe(410)
    expect((await t.request('GET', `/api/v1/crm/performance/${obj.uuid}/`)).json.history.length).toBe(1)
  })
})
