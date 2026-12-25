// ADR-0183: pure payroll calculation helpers (days, late count, late fine, salary & splits).
import { firstThree } from '../clock_domain/views.js'

export interface SheetDay { date: string; weekday: number; holiday?: string | null }
export interface SheetCell { mark: string; away?: boolean; credit?: number; check_in?: string | null; check_out?: string | null }
export interface SheetRowIn {
  id: string
  status: 'probation' | 'official'
  joined_on?: string | null
  cells: Record<string, SheetCell>
  totals_edit?: Partial<Record<TotalKey, number>>
}

type Credit = { official?: number; probation?: number; t3?: number; leave?: number; holiday?: number; late?: number; early?: number; off?: number; np?: number; off_np?: number }
const MARKS: Record<string, Credit> = {
  'x': { official: 1 },
  'x/2': { official: 0.5, off: 0.5 },
  'm': { official: 1, late: 1 },
  's': { official: 1, early: 1 },
  'm/s': { official: 1, late: 1, early: 1 },
  'mk': { official: 1, late: 1, np: 1 },
  'sk': { official: 1, early: 1, np: 1 },
  'P': { leave: 1, off: 1 },
  'P/2': { leave: 0.5, official: 0.5, off: 0.5 },
  'L': { holiday: 1 },
  'tv': { probation: 1 },
  'tv/2': { probation: 0.5, off: 0.5 },
  't3': { t3: 1 },
  '?': {},
  '0': { off: 1 },
  'KP': { off: 1, off_np: 1 },
}

const KEYS = ['official', 'probation', 't3', 'leave', 'holiday', 'late', 'early', 'np', 'off', 'off_np'] as const
export type TotalKey = (typeof KEYS)[number]
export type Totals = Record<TotalKey | 'total', number>

export function autoTotals(row: SheetRowIn, days: SheetDay[], cutoff: string): Totals {
  const t = Object.fromEntries([...KEYS, 'total'].map(k => [k, 0])) as Totals
  const first = row.status === 'probation' ? days.find(d => row.cells[d.date]?.mark)?.date : days[0]?.date
  if (!first) return t
  for (const d of days) {
    if (d.date > cutoff || d.date < first || d.weekday === 0 || (row.joined_on && d.date < row.joined_on)) continue
    const mark = row.cells[d.date]?.mark ?? ''
    // no mark counts only when the server says the person was away; a day without any data is not a day off
    const credit: Credit = mark ? MARKS[mark] ?? {} : { off: row.cells[d.date]?.away ? 1 : 0 }
    for (const k of KEYS) t[k] += credit[k] ?? 0
    if (mark === 'L') t.holiday += (row.cells[d.date]?.credit ?? 1) - 1
  }
  t.total = t.official + t.probation + t.t3 + t.leave + t.holiday
  return t
}

export function sheetTotals(row: SheetRowIn, days: SheetDay[], cutoff: string): Totals {
  const t = autoTotals(row, days, cutoff)
  for (const k of KEYS) { const v = row.totals_edit?.[k]; if (v != null) t[k] = v }
  t.total = t.official + t.probation + t.t3 + t.leave + t.holiday
  return t
}

/** Standard working days of YYYY-MM: total calendar days minus Sundays (holidays not subtracted). */
export function standardDays(month: string): number {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  let count = 0
  for (let i = 1; i <= last; i++) {
    if (new Date(Date.UTC(y, m - 1, i)).getUTCDay() !== 0) count++
  }
  return count
}

/** Late fine (non-cumulative, uncapped): 0 for n < 3; 80_000 * 2^(n - 3) for n >= 3. */
export function lateFine(n: number): number {
  if (n < 3) return 0
  return 80_000 * (2 ** (n - 3))
}

const PAID_KEYS = ['official', 'probation', 'leave', 'holiday'] as const
const UNWORKED = new Set(['', '0', 'KP', '?'])

function cellPaidCredit(cell: SheetCell | undefined): number {
  if (!cell?.mark) return 0
  const cr = MARKS[cell.mark]
  if (!cr) return 0
  let sum = 0
  for (const k of PAID_KEYS) sum += cr[k] ?? 0
  if (cell.mark === 'L') sum += (cell.credit ?? 1) - 1
  return sum
}

export interface AutoAttendanceInput {
  month: string
  cutoff: string
  today: string
  holSet: Set<string>
  days: SheetDay[]
  row: SheetRowIn | null
  offs: Record<string, string | null>
  lates: Set<string>
  status: 'probation' | 'official'
  joined_on: string | null
  official_on: string | null
  inactive_after?: string | null
}

export interface AutoAttendanceOut {
  days_official: number
  days_probation: number
  days_t3: number
  late_count: number
}

export function computeAutoAttendance(inp: AutoAttendanceInput): AutoAttendanceOut {
  if (!inp.row) return { days_official: 0, days_probation: 0, days_t3: 0, late_count: 0 }
  const { row, days, cutoff, month, holSet, offs, lates, status, joined_on, official_on, inactive_after } = inp
  const effectiveCutoff = inactive_after && inactive_after < cutoff ? inactive_after : cutoff
  const monthEnd = days[days.length - 1]?.date ?? `${month}-31`

  const t3All = firstThree(joined_on, holSet)
  const t3InMonth: string[] = []
  for (const d of days) {
    if (d.date > effectiveCutoff || d.weekday === 0 || (joined_on && d.date < joined_on)) continue
    const mark = row.cells[d.date]?.mark ?? ''
    if ((t3All.has(d.date) && !UNWORKED.has(mark)) || mark === 't3') t3InMonth.push(d.date)
  }
  const t3Set = new Set(t3InMonth)

  const st = sheetTotals(row, days, effectiveCutoff)
  let paidTotal = st.official + st.probation + st.leave + st.holiday
  let t3Credit = 0
  for (const date of t3InMonth) t3Credit += cellPaidCredit(row.cells[date])
  paidTotal = Math.max(0, paidTotal - t3Credit)

  let daysProbation = 0
  if (official_on && official_on <= monthEnd) {
    if (official_on > `${month}-01`) {
      let beforeOfficial = 0
      for (const d of days) {
        if (d.date > effectiveCutoff || d.weekday === 0 || (joined_on && d.date < joined_on)) continue
        if (d.date >= official_on || t3Set.has(d.date)) continue
        beforeOfficial += cellPaidCredit(row.cells[d.date])
      }
      daysProbation = Math.min(paidTotal, beforeOfficial)
    }
  } else if (status === 'probation') {
    daysProbation = paidTotal
  } else {
    let tvDays = 0
    for (const d of days) {
      if (d.date > effectiveCutoff || d.weekday === 0 || (joined_on && d.date < joined_on)) continue
      if (t3Set.has(d.date)) continue
      const mark = row.cells[d.date]?.mark ?? ''
      if (mark) tvDays += MARKS[mark]?.probation ?? 0
    }
    daysProbation = Math.min(paidTotal, tvDays)
  }
  const daysOfficial = Math.max(0, paidTotal - daysProbation)

  let lateCount = 0
  if (row.totals_edit?.late != null) {
    lateCount = row.totals_edit.late
  } else {
    const joinedThisMonth = !!joined_on && joined_on.startsWith(`${month}-`)
    const firstPunchDate = joinedThisMonth
      ? days.find(d => d.date <= effectiveCutoff && d.weekday !== 0 && (!joined_on || d.date >= joined_on) && !!(row.cells[d.date]?.check_in || row.cells[d.date]?.check_out))?.date
      : undefined
    for (const d of days) {
      if (d.date > effectiveCutoff || d.weekday === 0 || (joined_on && d.date < joined_on)) continue
      if (firstPunchDate && d.date === firstPunchDate) continue
      if (offs[d.date] || t3Set.has(d.date)) continue
      if (lates.has(d.date)) lateCount++
    }
  }

  const daysT3 = row.totals_edit?.t3 != null ? row.totals_edit.t3 : t3InMonth.length
  return { days_official: daysOfficial, days_probation: daysProbation, days_t3: daysT3, late_count: lateCount }
}

export interface ProfileData {
  base_salary: number
  responsibility_allowance: number
  other_allowance: number
  phone_allowance: number
  bhxh_enabled: boolean
  bhxh_salary: number
  official_on: string | null
  payment_method: 'transfer' | 'cash'
}

export interface EntryData {
  kpi_win: number
  kpi_ads: number
  bonus_holiday: number
  bonus_week_month: number
  bonus_quarter: number
  add_other: number
  add_other_reason: string
  minus_other: number
  minus_other_reason: string
  reduce_85: boolean
  reduce_reason: string
  paid: number
  note: string
  days_official: number | null
  days_probation: number | null
  days_t3: number | null
  late_count: number | null
  company_transfer: number | null
}

export interface EmployeeMeta {
  employee_uuid: string
  code: string
  name: string
  title: string
  department: string
  block: string
  market: string
  joined_on: string | null
}

export function computePayrollRow(
  emp: EmployeeMeta,
  standard: number,
  autoAtt: AutoAttendanceOut,
  profile: ProfileData,
  entry: EntryData,
) {
  const days_official = entry.days_official ?? autoAtt.days_official
  const days_probation = entry.days_probation ?? autoAtt.days_probation
  const days_t3 = entry.days_t3 ?? autoAtt.days_t3
  const late_count = entry.late_count ?? autoAtt.late_count

  const byDays = Math.round(profile.base_salary * (entry.reduce_85 ? 0.85 : 1) * days_official / standard)
  const trial = Math.round(profile.base_salary * 0.85 * days_probation / standard)
  const first3 = 50_000 * days_t3
  const gross = byDays + trial + first3
    + profile.responsibility_allowance + profile.other_allowance
    + entry.kpi_win + entry.kpi_ads
    + entry.bonus_holiday + entry.bonus_week_month + entry.bonus_quarter + entry.add_other

  const bhxh = profile.bhxh_enabled ? Math.round(profile.bhxh_salary * 0.105) : 0
  const late_fine = lateFine(late_count)
  const net = gross - bhxh - late_fine - entry.minus_other
  const due = net - entry.paid

  const totalDays = days_official + days_probation
  const auto_company_transfer = profile.bhxh_enabled
    ? Math.max(0, Math.min(
      Math.round(profile.bhxh_salary * totalDays / standard + profile.phone_allowance + 730_000 * totalDays / standard - bhxh),
      Math.max(net, 0),
    ))
    : 0
  const company_transfer = entry.company_transfer ?? auto_company_transfer
  const cash = profile.payment_method === 'cash' ? net - company_transfer : 0
  const bank = net - company_transfer - cash

  return {
    ...emp,
    official_on: profile.official_on,
    standard,
    days_official,
    days_probation,
    days_t3,
    late_count,
    base_salary: profile.base_salary,
    byDays,
    trial,
    first3,
    responsibility_allowance: profile.responsibility_allowance,
    other_allowance: profile.other_allowance,
    phone_allowance: profile.phone_allowance,
    kpi_win: entry.kpi_win,
    kpi_ads: entry.kpi_ads,
    bonus_holiday: entry.bonus_holiday,
    bonus_week_month: entry.bonus_week_month,
    bonus_quarter: entry.bonus_quarter,
    add_other: entry.add_other,
    add_other_reason: entry.add_other_reason,
    gross,
    bhxh_enabled: profile.bhxh_enabled,
    bhxh_salary: profile.bhxh_salary,
    bhxh,
    late_fine,
    minus_other: entry.minus_other,
    minus_other_reason: entry.minus_other_reason,
    reduce_85: entry.reduce_85,
    reduce_reason: entry.reduce_reason,
    net,
    paid: entry.paid,
    due,
    company_transfer,
    cash,
    bank,
    payment_method: profile.payment_method,
    note: entry.note,
    auto: {
      days_official: autoAtt.days_official,
      days_probation: autoAtt.days_probation,
      days_t3: autoAtt.days_t3,
      late_count: autoAtt.late_count,
      company_transfer: auto_company_transfer,
    },
  }
}

export type PayrollRow = ReturnType<typeof computePayrollRow>
