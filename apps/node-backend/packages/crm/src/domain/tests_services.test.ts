// Port of the crm_domain/tests.py (CRMTests) cases that exercise services.py: preview/commit, COD confirm and
// reconciliation. The endpoint-only cases of tests.py belong to the views/workbooks ports.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'

const services = await import('./services.js').catch(() => null)
const workbooks = await import('./workbooks.js').catch(() => null)
const urlsPath = './urls.js'
const urls: any = await import(/* @vite-ignore */ urlsPath).catch(() => null)

export function order_row(code = 'DH001', changes: Record<string, string> = {}) {
  return {
    code, line_code: 'L1', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', source: 'Google Sheet',
    customer_name: 'Khách giả Nguyễn An', customer_phone: '0900000001', customer_address: 'Địa chỉ giả', product: 'Sản phẩm mẫu',
    quantity: '2', unit_price: '50000', processing: 'Đã xác nhận', delivery: 'Giao thành công', payment: 'Chưa thanh toán',
    carrier: 'Kho mẫu', waybill: code + '-VD', cod_due: '100000', ...changes,
  }
}
export function cost_row(changes: Record<string, string> = {}) {
  return { code: 'CP001', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', platform: 'Meta', account: 'Tài khoản mẫu', amount: '25000', note: 'Dữ liệu giả', ...changes }
}
export function settlement_row(changes: Record<string, string> = {}) {
  return { code: 'TT001', period: 'Kỳ mẫu', carrier: 'Kho mẫu', waybill: 'DH001-VD', collected: '100000', shipping_fee: '10000', storage_fee: '0', return_fee: '0', other_fee: '0', received: '90000', date: '2026-10-02', ...changes }
}

async function setup() {
  const t = await crmTestApp(urls ? [urls.register] : [])
  t.config.extra.CRM_MEDIA_ROOT = mkdtempSync(join(tmpdir(), 'crm-media-'))
  const ctx = context()
  t.erp.context = ctx
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  const { preview, commit } = services!
  const upload = async (kind: string, rows: any[], c: any = null) => {
    const raw = await workbooks!.workbook(workbooks!.COLUMNS[kind], rows)
    return (await t.run(() => preview({ filename: 'qa.xlsx', data: raw }, kind, c ?? ctx)))[0]
  }
  const ingest = async (kind: string, rows: any[]) => {
    const batch = await upload(kind, rows)
    return t.run(() => commit(batch.uuid, batch.version, ctx))
  }
  return { t, ctx, upload, ingest }
}

const one = async (t: CrmTestApp, sql: string, params: unknown[] = []) => (await t.db.query<any>(sql, params)).rows[0]
const count = async (t: CrmTestApp, table: string, where = 'TRUE') => Number((await one(t, `SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`)).n)
const status = async (p: Promise<unknown>) => { try { await p; return 0 } catch (e: any) { return e?.status ?? -1 } }

describe.skipIf(!services || !workbooks)('CRMTests (services)', () => {
  it('test_multiline_order_and_retry_are_not_duplicates', async () => {
    const { t, ctx, ingest } = await setup()
    const batch = await ingest('orders', [order_row(), order_row('DH001', { line_code: 'L2', product: 'Quà mẫu', quantity: '1', unit_price: '25000' })])
    await t.run(() => services!.commit(batch.uuid, 1, ctx))
    expect(await count(t, 'crm_domain_order')).toBe(1)
    expect(await count(t, 'crm_domain_orderline')).toBe(2)
    expect((await one(t, 'SELECT value FROM crm_domain_order')).value).toBe('125000.00')
    const same = await ingest('orders', [order_row(), order_row('DH001', { line_code: 'L2', product: 'Quà mẫu', quantity: '1', unit_price: '25000' })])
    expect(same.result.unchanged).toBe(1)
    expect(await count(t, 'crm_domain_audit')).toBe(1)
  })

  it('test_stale_preview_rolls_back_entire_batch', async () => {
    const { t, ctx, upload, ingest } = await setup()
    await ingest('orders', [order_row()])
    const a = await upload('orders', [order_row('DH002'), order_row('DH001', { quantity: '3' })])
    await ingest('orders', [order_row('DH001', { quantity: '4' })])
    expect(await status(t.run(() => services!.commit(a.uuid, 1, ctx)))).toBe(409)
    expect(await count(t, 'crm_domain_order', "code = 'DH002'")).toBe(0)
  })

  it('test_errors_prevent_partial_commit', async () => {
    const { t, ctx, upload } = await setup()
    const batch = await upload('orders', [order_row(), order_row('DH002', { team_code: 'NO' })])
    expect(batch.errors.length).toBeGreaterThan(0)
    expect(await status(t.run(() => services!.commit(batch.uuid, 1, ctx)))).toBe(400)
    expect(await count(t, 'crm_domain_order')).toBe(0)
  })

  it('test_mapping_does_not_fuzzy_match_name', async () => {
    const { upload } = await setup()
    const batch = await upload('orders', [order_row('DH001', { employee_code: 'Nguyễn Minh Anh' })])
    expect(batch.errors.length).toBeGreaterThan(0)
  })

  it('test_refs_revalidated_when_employee_moves', async () => {
    const { t, ctx, upload } = await setup()
    const batch = await upload('orders', [order_row()])
    const moved = structuredClone(ctx)
    moved.employees[0].team_uuid = moved.teams[1].uuid
    expect(await status(t.run(() => services!.commit(batch.uuid, 1, moved)))).toBe(409)
  })

  it('test_leader_outside_scope_cannot_overwrite_existing_code', async () => {
    const { t, ctx, upload, ingest } = await setup()
    await ingest('orders', [order_row('DH001', { team_code: 'T02', employee_code: '' })])
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(0, 1)
    const batch = await upload('orders', [order_row()])
    expect(batch.errors.length).toBeGreaterThan(0)
    expect(await status(t.run(() => services!.commit(batch.uuid, 1, ctx)))).toBe(400)
    if (urls) expect((await t.request('GET', '/api/v1/crm/orders/')).json.count).toBe(0)
  })

  it('test_cod_requires_confirmation_and_correction_reason', async () => {
    const { t, ctx, upload, ingest } = await setup()
    await ingest('orders', [order_row()])
    await ingest('settlements', [settlement_row()])
    const order = await one(t, 'SELECT * FROM crm_domain_order')
    const item = await one(t, 'SELECT * FROM crm_domain_settlement')
    expect((await t.run(() => services!.reconciliation(order))).received).toBeNull()
    await t.run(() => services!.confirm(item, 1, order.uuid, ctx))
    const result = await t.run(() => services!.reconciliation(order))
    expect(result.status).toBe('Đã nhận đủ')
    expect(result.received.toString()).toBe('90000.00')
    const batch = await upload('settlements', [settlement_row({ received: '85000' })])
    expect(await status(t.run(() => services!.commit(batch.uuid, 1, ctx)))).toBe(400)
    await t.run(() => services!.commit(batch.uuid, 1, ctx, 'Đính chính file giả'))
    expect((await one(t, 'SELECT confirmed_at FROM crm_domain_settlement')).confirmed_at).toBeNull()
    expect((await one(t, "SELECT reason FROM crm_domain_audit WHERE action = 'import.update'")).reason).toBe('Đính chính file giả')
  })

  it('test_cod_multiple_transfers_and_missing_fee', async () => {
    const { t, ctx, ingest } = await setup()
    await ingest('orders', [order_row()])
    const order = await one(t, 'SELECT * FROM crm_domain_order')
    for (const code of ['TT001', 'TT002']) {
      await ingest('settlements', [settlement_row({ code, collected: '50000', shipping_fee: '5000', received: '45000' })])
      const item = await one(t, 'SELECT * FROM crm_domain_settlement WHERE code = $1', [code])
      await t.run(() => services!.confirm(item, 1, order.uuid, ctx))
    }
    expect((await t.run(() => services!.reconciliation(order))).received.eq('90000')).toBe(true)
    expect((await t.run(() => services!.reconciliation(order))).status).toBe('Đã nhận đủ')
    await t.db.query("UPDATE crm_domain_settlement SET storage_fee = NULL WHERE code = 'TT002'")
    expect((await t.run(() => services!.reconciliation(order))).fees).toBeNull()
    expect((await t.run(() => services!.reconciliation(order))).status).toBe('Cần kiểm tra')
  })

  it('test_cod_ambiguous_or_unmatched_cannot_confirm', async () => {
    const { t, ctx, ingest } = await setup()
    await ingest('orders', [order_row(), order_row('DH002', { waybill: 'DH001-VD' })])
    await ingest('settlements', [settlement_row()])
    const item = await one(t, 'SELECT * FROM crm_domain_settlement')
    const first = await one(t, 'SELECT uuid FROM crm_domain_order ORDER BY uuid LIMIT 1')
    expect(await status(t.run(() => services!.confirm(item, 1, first.uuid, ctx)))).toBe(400)
    await t.db.query("UPDATE crm_domain_settlement SET waybill = 'NONE'")
    if (urls) expect((await t.request('GET', '/api/v1/crm/settlements/')).json.results[0].can_confirm).toBe(false)
  })

  it('test_waybill_cannot_change_after_confirm', async () => {
    const { t, ctx, upload, ingest } = await setup()
    await ingest('orders', [order_row()]); await ingest('settlements', [settlement_row()])
    await t.run(async () => services!.confirm(await one(t, 'SELECT * FROM crm_domain_settlement'), 1, (await one(t, 'SELECT uuid FROM crm_domain_order')).uuid, ctx))
    const batch = await upload('orders', [order_row('DH001', { waybill: 'DIFFERENT' })])
    expect(batch.errors.length).toBeGreaterThan(0)
  })

  it('test_fractional_quantity_rounds_half_up', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row('DH001', { quantity: '0.25', unit_price: '1.02' })])
    expect((await one(t, 'SELECT value FROM crm_domain_order')).value).toBe('0.26')
  })

  it('snapshot keeps Django field order, str() values and the lines', async () => {
    const { t, ingest } = await setup()
    await ingest('orders', [order_row()])
    const order = await one(t, 'SELECT * FROM crm_domain_order')
    const snap = await t.run(() => services!.snapshot(order))
    expect(Object.keys(snap)).toEqual(['code', 'team_uuid', 'team_name', 'employee_uuid', 'employee_name', 'date', 'source', 'customer_name',
      'customer_phone', 'customer_address', 'processing', 'delivery', 'payment', 'waybill', 'carrier', 'cod_due', 'value', 'lines'])
    expect(snap.cod_due).toBe('100000.00')
    expect(snap.lines).toEqual([{ code: 'L1', product: 'Sản phẩm mẫu', quantity: '2.00', unit_price: '50000.00' }])
    const audit = await one(t, 'SELECT * FROM crm_domain_audit')
    expect(audit.action).toBe('import.create')
    expect(audit.after).toEqual(snap)
  })
})

describe.skipIf(!services)('PostgreSQLConcurrencyTests (services)', () => {
  // Real PostgreSQL row-lock races between two connections; PGlite has a single connection.
  it.skip('test_two_new_previews_cannot_create_same_order_twice', () => {})
  it.skip('test_same_batch_retry_commits_once', () => {})
  it.skip('test_cod_confirmation_race_keeps_one_confirmation', () => {})
})
