// Port of the tests.py (CRMTests) cases that call workbooks.parse / workbooks.workbook directly.
// Their API assertions (orders/reports views) belong to the services/views port of tests.py.
import { randomUUID } from 'node:crypto'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { ApiError } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { COLUMNS, decimal, parse, safe_cell, workbook } from './workbooks.js'
import { PyValueError } from '../../../core/src/extra/crm-sheet-a-pyio.js'

const uuid4 = () => randomUUID()
function context(role = 'ceo') {
  const team = uuid4(), other = uuid4(), person = uuid4()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}
function order_row(code = 'DH001', changes: Record<string, string> = {}) {
  return { code, line_code: 'L1', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', source: 'Google Sheet', customer_name: 'Khách giả Nguyễn An', customer_phone: '0900000001', customer_address: 'Địa chỉ giả', product: 'Sản phẩm mẫu', quantity: '2', unit_price: '50000', processing: 'Đã xác nhận', delivery: 'Giao thành công', payment: 'Chưa thanh toán', carrier: 'Kho mẫu', waybill: code + '-VD', cod_due: '100000', ...changes }
}
function cost_row(changes: Record<string, string> = {}) {
  return { code: 'CP001', date: '2026-10-01', team_code: 'T01', employee_code: 'NV001', platform: 'Meta', account: 'Tài khoản mẫu', amount: '25000', note: 'Dữ liệu giả', ...changes }
}

async function rejects400(p: Promise<unknown>) {
  try { await p } catch (e) { expect(e).toBeInstanceOf(ApiError); expect((e as ApiError).status).toBe(400); return }
  throw new Error('did not raise')
}

describe('CRMTests (workbooks)', () => {
  const ctx = context()

  it('test_formula_rejected', async () => {
    const raw = await workbook(COLUMNS.orders, [order_row()])
    const book = new ExcelJS.Workbook(); await book.xlsx.load(raw as any)
    book.getWorksheet('Du lieu')!.getCell('J2').value = { formula: '1+1' } as any
    const stream = Buffer.from(await book.xlsx.writeBuffer())
    const [rows, errors] = await parse(stream, 'qa.xlsx', 'orders', ctx)
    expect(errors.length).toBeTruthy(); expect(rows).toEqual([])
  })

  it('test_file_and_date_validation', async () => {
    for (const [name, raw] of [['bad.csv', Buffer.from('x')], ['bad.xlsx', Buffer.from('broken')], ['too.xlsx', Buffer.alloc(10 * 1024 * 1024 + 1, 'x')]] as const) {
      await rejects400(parse(raw, name, 'orders', ctx))
    }
    // The orders/reports API checks of this test are ported with the views (tests.py).
  })

  it('test_workbook_row_limit_macro_and_auxiliary_formula', async () => {
    const raw = await workbook(COLUMNS.costs, Array.from({ length: 5001 }, (_, i) => cost_row({ code: `C${i}` })))
    await rejects400(parse(raw, 'qa.xlsx', 'costs', ctx))
    const zip = await JSZip.loadAsync(await workbook(COLUMNS.costs, [cost_row()]))
    zip.file('xl/vbaProject.bin', 'fake')
    await rejects400(parse(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), 'qa.xlsx', 'costs', ctx))
    const book = new ExcelJS.Workbook(); await book.xlsx.load(await workbook(COLUMNS.costs, [cost_row()]) as any)
    book.addWorksheet('Extra').getCell('A1').value = { formula: '1+1' } as any
    await rejects400(parse(Buffer.from(await book.xlsx.writeBuffer()), 'qa.xlsx', 'costs', ctx))
  })

  it('test_fractional_quantity_rounds_half_up (parse part)', async () => {
    const [rows, errors] = await parse(await workbook(COLUMNS.orders, [order_row('DH001', { quantity: '0.25', unit_price: '1.02' })]), 'qa.xlsx', 'orders', ctx)
    expect(errors).toEqual([])
    expect(rows[0].value).toBe('0.26')
  })
})

// Node-only checks (no Python counterpart).
describe('workbooks (node port)', () => {
  const ctx = context()
  it('round-trips the order template and merges product lines', async () => {
    const raw = await workbook(COLUMNS.orders, [order_row(), order_row('DH001', { line_code: 'L2', product: 'Quà mẫu', quantity: '1', unit_price: '25000' })], { ctx })
    const [rows, errors] = await parse(raw, 'qa.xlsx', 'orders', ctx)
    expect(errors).toEqual([])
    expect(rows.length).toBe(1)
    expect(rows[0].value).toBe('125000.00')
    expect(rows[0].lines).toEqual([
      { code: 'L1', product: 'Sản phẩm mẫu', quantity: '2.00', unit_price: '50000.00' },
      { code: 'L2', product: 'Quà mẫu', quantity: '1.00', unit_price: '25000.00' },
    ])
    expect(Object.keys(rows[0])).toEqual(['code', 'date', 'source', 'customer_name', 'customer_phone', 'customer_address', 'processing', 'delivery', 'payment', 'carrier', 'waybill', 'cod_due', 'team_uuid', 'team_name', 'employee_uuid', 'employee_name', 'lines', 'value'])
    const [costs, costErrors] = await parse(await workbook(COLUMNS.costs, [cost_row({ team_code: 'NO' })]), 'qa.xlsx', 'costs', ctx)
    expect(costs).toEqual([])
    expect(costErrors).toEqual([{ row: 2, message: 'Mã Team chưa khớp hoặc ngoài phạm vi được phép.' }])
  })
  it('decimal and safe_cell follow Python', () => {
    expect(decimal('1E+2')).toBe('100.00')
    expect(decimal('', { optional: true })).toBeNull()
    expect(() => decimal('1.005')).toThrow(PyValueError)
    expect(() => decimal('-1')).toThrow(PyValueError)
    expect(decimal('-1', { signed: true })).toBe('-1.00')
    expect(safe_cell('  =SUM(A1)')).toBe("'  =SUM(A1)")
    expect(safe_cell(null)).toBe('')
    expect(safe_cell(5)).toBe(5)
  })
})
