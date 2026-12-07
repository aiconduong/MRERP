// Port of leave_domain/test_attendance_import.py, parser level: test_parser_preserves_codes_zero_blank_and_source_results
// as is, and the parser half of the preview tests (formula/negative/non-numeric, corrupt/empty/oversize, duplicates).
// The API halves (preview/commit/listing, scopes, concurrency) drive actual_attendance and are ported with it.
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '@mrerp/core'
import { parse_workbook } from './attendance_parser.js'

/** Synthetic workbook, never derived from real employee attendance. `edit` mirrors the openpyxl cell edits. */
export async function fixture_bytes(o: { workdays?: unknown; code?: string; second?: boolean; formula?: boolean; edit?: (ws: ExcelJS.Worksheet) => void } = {}): Promise<Buffer> {
  const workdays = o.workdays ?? '0.5', code = o.code ?? '00001'
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Chi Tiet')
  for (const source_code of o.second ? [code, '00002'] : [code]) {
    sheet.addRow(['BẢNG CHI TIẾT CHẤM CÔNG'])
    sheet.addRow([`Mã nhân viên: ${source_code}   Tên nhân viên: Trần Thu Hà   Bộ phận: ---`])
    sheet.addRow(['Ngày', 'Thứ', '1', null, '2', null, '3', null, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3', 'Nơi làm việc'])
    sheet.addRow([new Date(Date.UTC(2026, 8, 7)), 'Hai', '08:00', '12:00', null, null, null, null, 0, 1, o.formula ? { formula: '1/2' } : workdays, '3.48', 0, 0, 0])
    sheet.addRow([new Date(Date.UTC(2026, 8, 8)), 'Ba', null, null, null, null, null, null, 0, 0, 0, null, 0, 0, 0])
  }
  o.edit?.(sheet)
  return Buffer.from(await book.xlsx.writeBuffer())
}

const outcome = async (content: Buffer) => {
  try { return { status: 201, data: await parse_workbook(content) as any } } catch (e) {
    if (e instanceof ApiError) return { status: e.status, data: null }
    throw e
  }
}

describe('AttendanceImportTests (parser)', () => {
  it('test_parser_preserves_codes_zero_blank_and_source_results', async () => {
    const data: any = await parse_workbook(await fixture_bytes())
    expect(data.employees[0].code).toBe('00001')
    const rows = data.employees[0].rows
    expect(rows[0].workdays).toBe('0.5')
    expect(rows[0].hours).toBe('3.48')
    expect(rows[1].workdays).toBe('0')
    expect(rows[1].hours).toBeNull()
  })

  it('test_formula_negative_and_non_numeric_errors_block_commit (parser errors)', async () => {
    for (const content of [await fixture_bytes({ formula: true }), await fixture_bytes({ workdays: '-1' }), await fixture_bytes({ workdays: 'wrong' })]) {
      const r = await outcome(content)
      expect(r.status).toBe(201)
      expect(r.data.errors.length).toBeGreaterThan(0)
    }
  })

  it('test_corrupt_wrong_type_empty_and_oversize_rejected (parser)', async () => {
    expect((await outcome(Buffer.from('garbage'))).status).toBe(400)
    expect((await outcome(Buffer.alloc(10 * 1024 * 1024 + 1, 'x'))).status).toBe(400)
    const book = new ExcelJS.Workbook(); book.addWorksheet('Chi Tiet')
    expect((await outcome(Buffer.from(await book.xlsx.writeBuffer()))).status).toBe(400)
  })

  it('test_duplicate_dates_codes_wrong_header_and_mixed_months (parser)', async () => {
    const edits: Record<string, (ws: ExcelJS.Worksheet) => void> = {
      duplicate_date: ws => { ws.getCell('A5').value = ws.getCell('A4').value },
      duplicate_code: ws => { ws.getCell('A7').value = ws.getCell('A2').value },
      header: ws => { ws.getCell('K3').value = 'Sai cột' },
      month: ws => { ws.getCell('A5').value = new Date(Date.UTC(2026, 9, 1)) },
    }
    for (const [kind, edit] of Object.entries(edits)) {
      const r = await outcome(await fixture_bytes({ second: true, edit }))
      if (r.status === 201) expect(r.data.errors.length, kind).toBeGreaterThan(0)
      else expect(r.status, kind).toBe(400)
    }
  })
})
