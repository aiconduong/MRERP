// Port of leave_domain/hr_month_parser.py: read HR monthly exports without executing formulas or changing HR workdays.
import { validationError } from '@mrerp/core'
import { InvalidOperation, PyDecimal, pyMax, pyMin } from '../../../core/src/extra/erp-leave-a-pydecimal.js'
import {
  type XlValue, type XlWorkbook, XlDate, XlDateTime, XlTime, isPyDate, pyStr,
} from '../../../core/src/extra/erp-leave-a-xlsx.js'

export const WEEKDAYS = ['Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'CN'] as const
export const HR_MARKS = new Set(['', 'x', 'x/2', 'tv', 'tv/2', 't3', 'l', 'p', 'p/2', 'k/2', 'm', 's', 'm/s', 's/m'])

/** Python's ValueError (caught per row by the parsers; the message is shown to HR). */
export class PyValueError extends Error {}

/** str.casefold() (Vietnamese text only needs lower-casing; ß/ς folding added for completeness). */
export const casefold = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ')
/** str.strip() */
const strip = (s: string) => s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/g, '')

export function mark_flags(mark: unknown): [boolean | null, boolean | null] {
  if (mark === null || mark === undefined || !HR_MARKS.has(casefold(strip(pyStr(mark as XlValue))))) return [null, null]
  const parts = casefold(strip(pyStr(mark as XlValue))).split('/')
  return [parts.includes('m'), parts.includes('s')]
}

/** The công one HR mark is worth (the credits of Bảng công); null for an empty or unknown mark. */
export function mark_credit(mark: unknown): number | null {
  const m = typeof mark === 'string' ? casefold(strip(mark)) : ''
  if (!m) return null
  if (['x', 'm', 's', 'm/s', 's/m', 'mk', 'sk', 'tv', 't3', 'l', 'p', 'p/2'].includes(m)) return 1
  if (['x/2', 'tv/2', 'k/2', 't3/2'].includes(m)) return 0.5
  return m === '0' || m === 'kp' || m === '?' ? 0 : null
}

/** Keep raw clock data separate from HR's daily decisions and totals.
 *  `cutoff` (a month still running, "Chấm đến"): the days HR marked without clock lines in the file become rows too, so
 *  the month is whole even when the clock tabs only hold the last week. */
export function attach_hr_summary(employee: { rows: Record<string, any>[]; [k: string]: any }, summary: Record<string, any> | null | undefined, cutoff: string | null = null) {
  const marks = summary ? summary.hr_daily_marks : null
  if (cutoff) {
    const rows = employee.rows.filter(r => !r.from_mark), have = new Set(rows.map(r => r.date))
    for (const [date, mark] of Object.entries(marks ?? {}) as [string, string][]) {
      if (!mark || date > cutoff || have.has(date)) continue
      const credit = mark_credit(mark), punches = [null, null, null, null, null, null]
      rows.push({ date, source_row: Number(summary!.row), source_sheet: 'Bảng công', from_mark: true, punches, invalid_source_metrics: [], late: null, early: null,
        workdays: credit === null ? null : String(credit), hours: null, overtime1: null, overtime2: null, overtime3: null, timing: timing(punches, null) })
    }
    employee.rows = rows.sort((a, b) => (a.date < b.date ? -1 : 1))
    employee.rows.forEach((r, i) => { if (i === 0) r.hr_month_summary = true; else for (const k of MONTH_KEYS) delete r[k] })
  }
  for (const row of employee.rows) {
    row.hr_daily_mark = marks !== null && marks !== undefined ? (marks[row.date] ?? null) : null
    if (row.hr_month_summary) {
      row.hr_month_total = summary ? (summary.workdays ?? null) : null
      row.hr_max_workdays = summary ? (summary.max_workdays ?? null) : null
      row.hr_leave_days = summary ? (summary.leave_days ?? null) : null
      row.hr_late_days = summary ? (summary.late_days ?? null) : null
      row.hr_early_days = summary ? (summary.early_days ?? null) : null
    }
  }
}

/** What the first row of a person's month carries for the whole month. */
export const MONTH_KEYS = ['hr_month_summary', 'hr_month_total', 'hr_max_workdays', 'hr_leave_days', 'hr_late_days', 'hr_early_days'] as const

/** Python truthiness of a cell value. */
const pyTruthy = (v: unknown) => !(v === null || v === undefined || v === false || v === '' || v === 0 || v === 0n)

export function name_key(value: unknown): string {
  const s = pyTruthy(value) ? pyStr(value as XlValue) : ''
  return casefold(s.normalize('NFC')).split(/[\s\u001c-\u001f\u0085]+/).filter(Boolean).join(' ')
}

const validDate = (y: number, m: number, d: number) => y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(2000 + (y % 400), m, 0)).getUTCDate()

/** datetime.strptime(value, fmt).date() for the three formats used here; null on ValueError. */
function strptimeDate(value: string, fmt: '%m/%d/%Y' | '%d/%m/%Y' | '%Y-%m-%d'): XlDate | null {
  const M = '(1[0-2]|0[1-9]|[1-9])', D = '(3[01]|[12]\\d|0[1-9]|[1-9]| [1-9])', Y = '(\\d\\d\\d\\d)'
  const re = fmt === '%m/%d/%Y' ? new RegExp(`^${M}/${D}/${Y}$`, 'i') : fmt === '%d/%m/%Y' ? new RegExp(`^${D}/${M}/${Y}$`, 'i') : new RegExp(`^${Y}-${M}-${D}$`, 'i')
  const m = re.exec(value)
  if (!m) return null
  const [y, mo, d] = fmt === '%m/%d/%Y' ? [m[3], m[1], m[2]] : fmt === '%d/%m/%Y' ? [m[3], m[2], m[1]] : [m[1], m[2], m[3]]
  const yy = Number(y), mm = Number(mo), dd = Number(d.trim())
  if (!validDate(yy, mm, dd)) return null
  return new XlDate(yy, mm, dd)
}

/** Names written a little differently on two tabs: no accents, no "- HCNS" dash, no trailing number ("Nhung 2"). */
export const loose_key = (value: string) => casefold(value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').replace(/ \d+ *$/, '').trim()

/** `expected` null = the days of the file do not start at 1: any day of the month whose weekday matches. */
export function source_day(value: unknown, weekday: unknown, year: number, month: number, expected: number | null): XlDate {
  const candidates = new Map<string, XlDate>()
  const add = (d: XlDate) => candidates.set(d.isoformat(), new XlDate(d.year, d.month, d.day))
  if (isPyDate(value)) {
    add(new XlDate(value.year, value.month, value.day))
    if (validDate(value.year, value.day, value.month)) add(new XlDate(value.year, value.day, value.month))
  } else if (typeof value === 'string') {
    for (const fmt of ['%m/%d/%Y', '%d/%m/%Y', '%Y-%m-%d'] as const) {
      const d = strptimeDate(strip(value), fmt)
      if (d) add(d)
    }
  }
  const wanted = casefold(strip(pyStr(weekday as XlValue)))
  const valid = [...candidates.values()].filter(d => d.year === year && d.month === month && (expected === null || d.day === expected) && casefold(WEEKDAYS[d.weekday()]) === wanted)
  if (valid.length !== 1) throw new PyValueError('Ngày, thứ và thứ tự ngày không khớp kỳ báo cáo.')
  return valid[0]
}

export function number(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  try {
    const result = PyDecimal.of(pyStr(value as XlValue))
    if (!result.isFinite() || result.lt(0) || result.gt(100000)) throw new InvalidOperation()
    return result.toString()
  } catch (exc) {
    if (exc instanceof InvalidOperation) throw new PyValueError('Số công/chỉ số HR không hợp lệ hoặc thiếu cache công thức.')
    throw exc
  }
}

/** Python int(x) for a cell value; throws (TypeError/ValueError) like Python. */
function pyInt(v: XlValue): number {
  if (typeof v === 'bigint') return Number(v)
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new PyValueError('cannot convert float'); return Math.trunc(v) }
  if (typeof v === 'string') {
    if (!/^[\s]*[+-]?\d+(?:_\d+)*[\s]*$/.test(v)) throw new PyValueError(`invalid literal for int() with base 10: '${v}'`)
    return Number(v.replace(/_/g, '').trim())
  }
  throw new TypeError('int() argument must be a string, a bytes-like object or a real number')
}

const isoDate = (y: number, m: number, d: number) => new XlDate(y, m, d).isoformat()
const daysIn = (year: number, month: number) => new Date(Date.UTC(2000 + (((year % 400) + 400) % 400), month, 0)).getUTCDate()

export interface HrSummaryOption {
  row: string; name: string; workdays: string | null; leave_days: string | null; max_workdays: string
  credited_workdays: string | null; hr_daily_marks: Record<string, string> | null; late_days: number | null; early_days: number | null
}

export function parse_hr_month(book: XlWorkbook, header: RegExp, metrics: readonly string[]) {
  const summary = book.get('Bảng công')
  let month: number, year: number, count: number
  try {
    month = pyInt(summary.at('B3').value); year = pyInt(summary.at('B4').value)
    if (month < 1 || month > 12) throw new PyValueError('bad month number')
    count = daysIn(year, month)
  } catch (exc) {
    if (exc instanceof PyValueError || exc instanceof TypeError) throw validationError('Bảng công thiếu tháng/năm hợp lệ.')
    throw exc
  }
  if (!(year >= 2000 && year <= 2100)) throw validationError('Năm bảng công không hợp lệ.')
  let max_workdays: string
  try {
    const mw = number(summary.at('B2').value)
    if (mw === null || !(PyDecimal.of(mw).gt(0) && !PyDecimal.of(mw).gt(count))) throw new PyValueError()
    max_workdays = mw
  } catch (exc) {
    if (exc instanceof PyValueError) throw validationError('Ô B2 phải có Công chuẩn hợp lệ của tháng (có giá trị, lớn hơn 0 và không vượt số ngày tháng).')
    throw exc
  }
  const totals = new Map<string, HrSummaryOption[]>()
  const summary_options: HrSummaryOption[] = []
  // all(isinstance(summary.cell(6, 16+d).value, (date, datetime)) and ... for d in 1..count), read in one pass.
  const calendarRow: XlValue[] = (summary.iter_values({ min_row: 6, max_row: 6, max_col: 16 + count }).next().value as XlValue[] | undefined) ?? []
  let calendar_valid = true, calendar_days = count
  // HR's sheet may stop at day 30 in a 31-day month: the missing columns at the end are only empty days
  while (calendar_days > 28 && (calendarRow[15 + calendar_days] ?? null) === null) calendar_days--
  // "Chấm đến" (B5) inside the month: the file is a part of the month, not all of it
  const until = summary.at('B5').value
  const cutoff = isPyDate(until) && until.year === year && until.month === month && until.day < count ? isoDate(year, month, until.day) : null
  for (let d = 1; d <= calendar_days; d++) {
    const v = calendarRow[15 + d] ?? null
    if (!(isPyDate(v) && v.strftime('%Y-%m-%d') === isoDate(year, month, d))) { calendar_valid = false; break }
  }
  let rowno = 9
  for (const row of summary.iter_values({ min_row: 9, max_row: 1000, max_col: 16 + count })) {
    const r0 = row[0]
    if ((typeof r0 === 'bigint' || typeof r0 === 'number' || typeof r0 === 'boolean') && pyTruthy(row[1])) {
      const workdays = number(row[12]), leave_days = number(row[15])
      const marks: Record<string, string> | null = calendar_valid
        ? Object.fromEntries(Array.from({ length: count }, (_, i) => {
          const v = i < calendar_days ? row[16 + i] : null
          return [isoDate(year, month, i + 1), strip(v !== null && v !== undefined ? pyStr(v) : '')]
        }))
        : null
      const flags = marks !== null ? Object.values(marks).map(mark_flags) : []
      const valid = flags.length > 0 && flags.every(f => f[0] !== null)
      const item: HrSummaryOption = {
        row: String(rowno), name: pyStr(row[1]), workdays, leave_days,
        // M already includes K (paid leave): never add the P marks a second time.
        max_workdays,
        credited_workdays: workdays !== null ? pyMin(PyDecimal.of(workdays), PyDecimal.of(max_workdays)).toString() : null,
        hr_daily_marks: marks,
        late_days: valid ? flags.filter(f => f[0]).length : null,
        early_days: valid ? flags.filter(f => f[1]).length : null,
      }
      summary_options.push(item)
      const key = name_key(row[1])
      if (!totals.has(key)) totals.set(key, [])
      totals.get(key)!.push(item)
    }
    rowno++
  }
  const employees: any[] = [], errors: string[] = [], seen = new Set<string>()
  let corrected = 0
  for (const sheet of book.worksheets) {
    if (!['Thử việc', 'Chính thức'].includes(strip(sheet.title))) continue
    let current: any = null, ready = false, day_index = 0
    let no = 0
    for (const row of sheet.iter_values({ max_col: 16 })) {
      no++
      if (no > 20000) throw validationError('Bảng vượt giới hạn 20.000 dòng.')
      const first = row[0]
      if (first === 'BẢNG CHI TIẾT CHẤM CÔNG') { current = null; ready = false; continue }
      const match = typeof first === 'string' ? header.exec(first) : null
      if (match) {
        const code = strip(match[1]), name = strip(match[2])
        const again = cutoff ? employees.find(e => e.code === code && name_key(e.name) === name_key(name)) : null
        if (!code || Array.from(code).length > 64 || (seen.has(code) && !again)) throw validationError(`Mã chấm công thiếu hoặc lặp trong file: ${code || 'thiếu mã'} (${sheet.title.trim()}, dòng ${no}).`)
        // the same person twice (one block per week): one person, all their days
        if (again) { current = again; ready = false; day_index = 0; continue }
        seen.add(code)
        const total = totals.get(name_key(name)) ?? []
        current = {
          code, name, rows: [], summary_row: total.length === 1 ? total[0].row : null,
          hr_month_total: total.length === 1 ? total[0].workdays : null, hr_leave_days: total.length === 1 ? total[0].leave_days : null,
        }
        employees.push(current)
        ready = false; day_index = 0
      } else if (first === 'Ngày') {
        const want = ['Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3']
        ready = row.slice(8, 15).length === want.length && want.every((w, i) => row[8 + i] === w)
        if (!ready) throw validationError('Cột giờ/công không đúng mẫu HR.')
      } else if (current && ready && first !== null && first !== '') {
        day_index += 1
        try {
          const day = source_day(first, row[1], year, month, cutoff ? null : day_index)
          const punches = row.slice(2, 8).map(v => v instanceof XlTime || v instanceof XlDateTime ? v.strftime('%H:%M:%S')
            : v !== null && v !== '' ? strip(pyStr(v)) : null)
          const values: Record<string, string | null> = {}
          const invalid_metrics: string[] = []
          metrics.forEach((k, i) => {
            const v = row[8 + i] ?? null
            try { values[k] = number(v) } catch (exc) {
              if (!(exc instanceof PyValueError)) throw exc
              if (k === 'workdays') throw exc
              values[k] = null
              invalid_metrics.push(k)
            }
          })
          const parsed: Record<string, any> = {
            date: day.isoformat(), source_row: no, source_sheet: sheet.title, source_date: pyStr(first), punches,
            invalid_source_metrics: invalid_metrics, ...values,
          }
          if (cutoff) {
            // the machine writes a day's only punch under "Vào"; from 15:00 on it is the way out, not nine hours late
            if (punches.filter(p => p !== null).length === 1 && /^\d\d:\d\d/.test(punches[0] ?? '') && punches[0]! >= '15:00') punches.splice(0, 2, null, punches[0])
            // a day without a punch says nothing: HR's mark decides it, and what ERP already has of that day stays
            if (punches.every(p => p === null) && !(Number(parsed.workdays) > 0)) continue
            if (parsed.date > cutoff) throw new PyValueError('ngày sau ô "Chấm đến" của Bảng công.')
            if (current.rows.some((r: any) => r.date === parsed.date)) throw new PyValueError(`ngày ${parsed.date} của ${current.name} có hai dòng giờ.`)
          } else if (day_index === 1) {
            parsed.hr_month_total = current.hr_month_total
            parsed.hr_month_summary = true
            parsed.hr_leave_days = current.hr_leave_days
          }
          parsed.timing = timing(punches, parsed.workdays)
          current.rows.push(parsed)
          if (isPyDate(first) && (first.month !== month || first.day !== day.day)) corrected += 1
        } catch (exc) {
          if (!(exc instanceof PyValueError)) throw exc
          errors.push(`${sheet.title}, dòng ${no}: ${exc.message}`)
        }
      }
    }
  }
  if (!employees.length || employees.length > 500) throw validationError('File phải có từ 1 đến 500 nhân sự.')
  const notes = cutoff ? link_partial(employees, summary_options) : []
  for (const employee of employees) {
    const selected = summary_options.find(s => s.row === employee.summary_row) ?? null
    attach_hr_summary(employee, selected, cutoff)
    if (!cutoff && employee.rows.length !== count) errors.push(`Mã ${employee.code}: chưa xác minh đủ ${count} ngày.`)
  }
  return {
    month: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`, employees, errors: errors.slice(0, 100),
    row_count: employees.reduce((n, e) => n + e.rows.length, 0), date_corrections: corrected,
    format: 'hr-month-v1', summary_options, ...(cutoff ? { cutoff } : {}), warnings: ['Giữ công HR; ngày tháng được kiểm theo kỳ, thứ và chuỗi ngày.', ...notes,
      `${employees.filter(e => e.hr_month_total === null).length} nhân sự chưa nối được tổng tháng HR; không suy tổng HR từ công ngày.`],
  }
}

/** A month still running: join each clock block to its Bảng công line, drop the blocks that say nothing, and keep the
 *  people who only have marks. Each line is used once; a block with punches chooses before an empty one. */
function link_partial(employees: any[], options: HrSummaryOption[]): string[] {
  const free = new Set(options), notes: string[] = [], loosely: string[] = []
  for (const e of employees) Object.assign(e, { summary_row: null, hr_month_total: null, hr_leave_days: null })
  const link = (e: any, s: HrSummaryOption) => { free.delete(s); Object.assign(e, { summary_row: s.row, hr_month_total: s.workdays, hr_leave_days: s.leave_days }) }
  const words = (v: string) => loose_key(v).split(' ')
  const same: ((a: string, b: string) => boolean)[] = [
    (a, b) => name_key(a) === name_key(b),
    (a, b) => loose_key(a) === loose_key(b),
    (a, b) => { const x = words(a), y = words(b); return x.length > 1 && x.every(w => y.includes(w)) }, // "Giang Đức" = "Nguyễn Đức Giang"
  ]
  const punched = employees.filter(e => e.rows.length), empty = employees.filter(e => !e.rows.length)
  for (const [group, rules] of [[punched, same], [empty, same.slice(0, 2)]] as const) {
    for (const [i, eq] of rules.entries()) {
      const open = group.filter(e => !e.summary_row)
      for (const e of open) {
        const lines = [...free].filter(s => eq(e.name, s.name))
        if (lines.length !== 1 || open.filter(o => o !== e && eq(o.name, lines[0].name)).length) continue
        link(e, lines[0])
        if (i) loosely.push(`${e.name} = ${lines[0].name}`)
      }
    }
  }
  const marked = (s: HrSummaryOption | undefined) => !!s?.hr_daily_marks && Object.values(s.hr_daily_marks).some(Boolean)
  const silent = empty.filter(e => !marked(options.find(s => s.row === e.summary_row)))
  for (const e of silent) employees.splice(employees.indexOf(e), 1)
  for (const s of free) if (marked(s)) employees.push({ code: `Bảng công dòng ${s.row}`, name: s.name, rows: [], summary_only: true, summary_row: s.row, hr_month_total: s.workdays, hr_leave_days: s.leave_days })
  if (loosely.length) notes.push(`Tên hai tab viết khác nhau, đã nối: ${loosely.join('; ')}.`)
  if (silent.length) notes.push(`Bỏ qua ${silent.length} người không có giờ và không có công: ${silent.map(e => `${e.name} (${e.code})`).join(', ')}.`)
  return notes
}

/** Observations, not disciplinary decisions. Missing punches are not zero. */
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
/** Late after `rule.late_after` and early before `rule.early_before` (minutes of the day). Default = the HR month sheet's
 *  08:03 / 17:30; Chấm công passes its own Thiết lập (vào ca + cho phép muộn, hết ca). */
/** Shift rule in minutes of the day. am_end / pm_start / pm_late_after (phone clock, ADR-0154 17/12) turn on half days:
  * in at or after am_end = morning off (late counted from pm_late_after); out at or before pm_start = afternoon off
  * (early counted to am_end). Without them (HR Excel) the day is one shift as before. */
export type ShiftRule = { late_after: number; early_before: number; am_end?: number; pm_start?: number; pm_late_after?: number }
export function timing(punches: unknown, workdays: unknown, rule: ShiftRule = { late_after: 483, early_before: 1050 }, leaveOff: 'am' | 'pm' | null = null) {
  const raw: unknown[] = Array.isArray(punches) ? [...punches] : []
  while (raw.length < 6) raw.push(null)
  const clock = (value: unknown): XlTime | null => (pyTruthy(value) ? XlTime.fromisoformat(value) : null)
  const parsed = raw.map(clock)
  const ins = parsed.filter((_, i) => i % 2 === 0).filter((v): v is XlTime => v !== null)
  const outs = parsed.filter((_, i) => i % 2 === 1).filter((v): v is XlTime => v !== null)
  const key = (t: XlTime) => ((t.hour * 60 + t.minute) * 60 + t.second) * 1e6 + t.microsecond
  const first = ins.length ? ins.reduce((a, b) => (key(b) < key(a) ? b : a)) : null
  const last = outs.length ? outs.reduce((a, b) => (key(b) > key(a) ? b : a)) : null
  let missing = raw.some((v, i) => pyTruthy(v) && parsed[i] === null) || (ins.length > 0) !== (outs.length > 0) ||
    [0, 2, 4].some(i => (parsed[i] !== null) !== (parsed[i + 1] !== null))
  missing = missing || (!ins.length && PyDecimal.from(pyTruthy(workdays) ? workdays : '0').gt(0))
  const minutes = (t: XlTime) => PyDecimal.of(BigInt(t.hour * 60 + t.minute)).add(PyDecimal.of(BigInt(t.second)).div(60n))
  const halves = rule.am_end !== undefined && rule.pm_start !== undefined
  const amEnd = rule.am_end ?? 720, pmStart = rule.pm_start ?? 810, pmLate = rule.pm_late_after ?? pmStart + (rule.late_after - 480)
  const amOff = leaveOff === 'am' || (halves && !!first && first.hour * 60 + first.minute >= amEnd)
  const pmOff = leaveOff === 'pm' || (halves && !!last && last.hour * 60 + last.minute <= pmStart)
  const off = amOff && pmOff ? 'both' : amOff ? 'am' : pmOff ? 'pm' : null
  return {
    first_in: first ? first.isoformat() : null, last_out: last ? last.isoformat() : null,
    late_minutes: first ? pyMax(PyDecimal.of(0n), minutes(first).sub(BigInt(amOff ? pmLate : rule.late_after))).toString() : null,
    early_minutes: last ? pyMax(PyDecimal.of(0n), PyDecimal.of(BigInt(pmOff ? amEnd : rule.early_before)).sub(minutes(last))).toString() : null,
    missing_punch: missing, rule: rule.late_after === 483 && rule.early_before === 1050 ? '08:03/17:30-v1' : `${hhmm(rule.late_after)}/${hhmm(rule.early_before)}-v1`,
    ...(halves || leaveOff ? { off } : {}),
  }
}
