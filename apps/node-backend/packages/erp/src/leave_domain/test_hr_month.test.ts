// Port of leave_domain/test_hr_month.py (HRMonthTests: parser level). The HRMonthAPITests drive the
// actual_attendance views (attendance-imports preview/commit) and are ported with that module.
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { parse_workbook } from './attendance_parser.js'
import { WEEKDAYS, source_day, timing } from './hr_month_parser.js'

const weekdayOf = (y: number, m: number, d: number) => (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7

/** monthly_file(bad_weekday=False); `set` applies cell edits like book['Bảng công'][cell] = value before saving. */
export async function monthly_file(bad_weekday = false, set: Record<string, unknown> = {}): Promise<Buffer> {
  const book = new ExcelJS.Workbook()
  const summary = book.addWorksheet('Bảng công')
  summary.getCell('B2').value = 26
  summary.getCell('B3').value = 9; summary.getCell('B4').value = 2026
  summary.getCell('A9').value = 1; summary.getCell('B9').value = 'Nhân Sự Mẫu'; summary.getCell('M9').value = 24.5
  summary.getCell('P9').value = 2.5
  for (let day = 1; day <= 30; day++) {
    summary.getCell(6, 16 + day).value = new Date(Date.UTC(2026, 8, day))
    summary.getCell(9, 16 + day).value = ({ 1: 'M', 2: 's', 3: 'M/S', 4: 'x/2' } as Record<number, string>)[day] ?? 'x'
  }
  for (const [cell, value] of Object.entries(set)) {
    if (value === null) summary.getCell(cell).value = null
    else if (typeof value === 'string' && value.startsWith('=')) summary.getCell(cell).value = { formula: value.slice(1) } as any
    else summary.getCell(cell).value = value as any
  }
  book.addWorksheet('Thử việc')
  const sheet = book.addWorksheet('Chính thức')
  sheet.addRow(['Mã nhân viên: 001 Tên nhân viên: Nhân Sự Mẫu Bộ phận: Test'])
  sheet.addRow(['Ngày', 'Thứ', 1, null, 2, null, 3, null, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3'])
  for (let day = 1; day <= 30; day++) {
    const source = day <= 12 ? new Date(Date.UTC(2026, day - 1, 9)) : `9/${day}/2026`
    sheet.addRow([source, bad_weekday && day === 1 ? 'Sai' : WEEKDAYS[weekdayOf(2026, 9, day)],
      '08:04', '17:29', null, null, null, null, 0, 0, 0.5, 4, 0, 0, 0])
  }
  return Buffer.from(await book.xlsx.writeBuffer())
}

describe('HRMonthTests', () => {
  it('test_dates_and_hr_values_preserved', async () => {
    const result: any = await parse_workbook(await monthly_file())
    expect(result.errors).toEqual([])
    expect(result.row_count).toBe(30)
    expect(result.date_corrections).toBe(11)
    const person = result.employees[0]
    expect(person.hr_month_total).toBe('24.5')
    expect(person.hr_leave_days).toBe('2.5')
    expect(person.rows[0].workdays).toBe('0.5')
    expect(person.rows.at(-1).date).toBe('2026-09-30')
    expect(person.rows[0].timing.late_minutes).toBe('1')
  })

  it('test_wrong_weekday_cannot_publish', async () => {
    const result: any = await parse_workbook(await monthly_file(true))
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.row_count).toBe(29)
  })

  it('test_ambiguous_or_other_month_date_is_rejected', () => {
    for (const source of ['10/1/2026', 'garbage', '9/31/2026']) {
      expect(() => source_day(source, 'Ba', 2026, 9, 1)).toThrow()
    }
  })

  it('test_boundaries_missing_and_multiple_pairs', () => {
    let result = timing(['08:03', '17:30'], '1')
    expect(result.late_minutes).toBe('0'); expect(result.early_minutes).toBe('0')
    expect(result.missing_punch).toBe(false)
    result = timing(['08:04', '12:00', '13:00', '17:29'], '1')
    expect(result.late_minutes).toBe('1'); expect(result.early_minutes).toBe('1')
    expect(result.last_out).toBe('17:29:00')
    result = timing(new Array(6).fill(null), '1')
    expect(result.late_minutes).toBeNull(); expect(result.early_minutes).toBeNull(); expect(result.missing_punch).toBe(true)
    expect(timing(new Array(6).fill(null), '0').missing_punch).toBe(false)
    expect(timing(['bad', '17:30'], '1').missing_punch).toBe(true)
  })
})
