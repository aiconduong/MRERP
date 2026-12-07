// Port of leave_domain/attendance_parser.py: bounded reader for the HR 'Chi Tiet' export. Never calculates attendance.
import { ApiError, validationError } from '@mrerp/core'
import { InvalidOperation, PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import {
  type XlWorkbook, XlDateTime, XlTime, isPyDate, load_workbook, pyStr, zipInfolist,
} from '../../../core/src/extra/erp-leave-a-xlsx.js'
import { parse_hr_month } from './hr_month_parser.js'

export const HEADER = /Mã nhân viên:\s*(.*?)\s+Tên nhân viên:\s*(.*?)\s+Bộ phận:/iu
export const METRICS = ['late', 'early', 'workdays', 'hours', 'overtime1', 'overtime2', 'overtime3'] as const
export const MAX_BYTES = 10 * 1024 * 1024

const strip = (s: string) => s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/g, '')
/** s[:n] by code points */
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join('')

export interface ParsedEmployee { code: string; name: string; rows: Record<string, any>[] }

export async function parse_workbook(content: Buffer) {
  if (content.length > MAX_BYTES) throw validationError('File vượt quá 10 MB.')
  let workbook: XlWorkbook
  try {
    const info = await zipInfolist(content)
    if (info.length > 1000 || info.reduce((n, i) => n + i.file_size, 0) > 50 * 1024 * 1024) throw validationError('File giải nén quá lớn.')
    workbook = await load_workbook(content, { data_only: false })
  } catch (exc) {
    if (exc instanceof ApiError) throw exc
    throw validationError('Không đọc được file Excel .xlsx.')
  }
  try {
    if (!workbook.sheetnames.includes('Chi Tiet')) {
      if (workbook.sheetnames.includes('Bảng công') && ['Thử việc', 'Chính thức'].every(n => workbook.sheetnames.some(s => strip(s) === n))) {
        const cached = await load_workbook(content, { data_only: true })
        try {
          return parse_hr_month(cached, HEADER, METRICS)
        } finally {
          cached.close()
        }
      }
      throw validationError('Không tìm thấy sheet Chi Tiet của mẫu HR.')
    }
    const sheet = workbook.get('Chi Tiet')
    if ((sheet.max_row || 0) > 20000 || (sheet.max_column || 0) > 64) throw validationError('Bảng vượt giới hạn 20.000 dòng hoặc sai định dạng.')
    const employees: ParsedEmployee[] = [], errors: string[] = [], months = new Set<string>(), seen = new Set<string>()
    let current: ParsedEmployee | null = null
    let ready = false
    let rowno = 0
    for (const cells of sheet.iter_rows({ max_col: 16 })) {
      rowno++
      if (rowno > 20000) throw validationError('Bảng vượt giới hạn 20.000 dòng.')
      const values = cells.map(c => c.value)
      const first = values[0]
      if (first === 'BẢNG CHI TIẾT CHẤM CÔNG') {
        current = null; ready = false
      } else if (typeof first === 'string' && first.includes('Mã nhân viên:')) {
        const match = HEADER.exec(first)
        if (!match || !strip(match[1])) throw validationError(`Dòng ${rowno}: thiếu mã hoặc tên nhân viên.`)
        const code = strip(match[1]), name = strip(match[2])
        if (Array.from(code).length > 64 || employees.some(e => e.code === code)) throw validationError(`Dòng ${rowno}: mã quá dài hoặc bị lặp trong file.`)
        current = { code, name: cut(name, 200), rows: [] }
        employees.push(current)
        ready = false
      } else if (first === 'Ngày') {
        const want = ['Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3']
        ready = want.every((w, i) => values[8 + i] === w)
        if (!ready) throw validationError(`Dòng ${rowno}: cột chấm công không đúng mẫu.`)
      } else if (isPyDate(first)) {
        if (!current || !ready) throw validationError(`Dòng ${rowno}: không xác định được nhân sự hoặc tiêu đề.`)
        const day = first instanceof XlDateTime ? first.date() : first
        months.add(day.strftime('%Y-%m'))
        const key = `${current.code}\u0000${day.isoformat()}`
        if (seen.has(key)) { errors.push(`Dòng ${rowno}: ngày chấm công bị lặp.`); continue }
        seen.add(key)
        const parsed: Record<string, any> = { date: day.isoformat(), source_row: rowno, punches: [] as (string | null)[] }
        for (let value of values.slice(2, 8)) {
          if (value instanceof XlDateTime || value instanceof XlTime) value = value.strftime('%H:%M:%S')
          parsed.punches.push(value !== null && value !== '' ? cut(strip(pyStr(value)), 80) : null)
        }
        METRICS.forEach((field, i) => {
          const value = values[8 + i] ?? null
          if (value === null || value === '') { parsed[field] = null; return }
          try {
            const num = PyDecimal.of(pyStr(value))
            if (!num.isFinite() || num.lt(0) || num.gt(100000) || num.exponent < -8) throw new InvalidOperation()
            parsed[field] = num.toString()
          } catch (exc) {
            if (!(exc instanceof InvalidOperation)) throw exc
            errors.push(`Dòng ${rowno}: giá trị cột ${field} không hợp lệ.`)
            parsed[field] = null
          }
        })
        if (cells.some(c => c.data_type === 'f')) errors.push(`Dòng ${rowno}: chỉ nhận kết quả xuất, không nhận công thức Excel.`)
        current.rows.push(parsed)
      } else if (current && ready && first !== null && first !== '') {
        errors.push(`Dòng ${rowno}: ngày không đúng định dạng ngày Excel.`)
      }
    }
    if (employees.length > 500) throw validationError('Mỗi file tối đa 500 nhân sự.')
    if (!seen.size) throw validationError('File chưa có dòng chấm công. Hãy xuất bảng chi tiết có ngày từ phần mềm HR.')
    if (months.size !== 1) throw validationError('Mỗi lần nhập chỉ nhận một tháng chấm công.')
    if (employees.some(e => !e.rows.length)) errors.push('Có nhân sự không có dòng chấm công.')
    return { month: [...months][0], employees, errors: errors.slice(0, 100), row_count: seen.size }
  } finally {
    workbook.close()
  }
}
