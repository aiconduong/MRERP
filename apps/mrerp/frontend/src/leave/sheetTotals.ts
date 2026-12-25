// Bảng công totals (pure, no React / API): what each day mark credits and the month totals of one row.
// Kept apart from the screen so the counting rules can be tested on their own (17/12/2026).
export type SheetDay = { date: string; weekday: number; holiday?: string | null }
export type SheetCell = { mark: string; edited?: boolean; check_in?: string | null; check_out?: string | null; note?: string | null
  /** ADR-0164: công of a company day off (1.5 or 2) when the mark is L; a plain L is 1 */
  credit?: number
  /** no mark, but the person was away that day (approved leave, a company day off, a day HR left blank) */
  away?: boolean
  /** what the clock recorded, when the Administrator set other times for this day */
  punched?: { in: string | null; out: string | null } }
/** Minutes of the day the marks turn on, as set in Thiết lập chấm công. */
export type Shift = { late_after: number; early_before: number; am_end: number; pm_start: number; pm_late_after: number }
/** "830", "8:30", "8h30" -> "08:30"; '' stays empty; null when it is not a time. */
export function readTime(s: string): string | null {
  const t = s.trim()
  if (!t) return ''
  const m = /^(\d{1,2})\s*[:h.]\s*(\d{2})$/i.exec(t) ?? /^(\d{1,2})(\d{2})$/.exec(t) ?? /^(\d{1,2})()$/.exec(t)
  if (!m || Number(m[1]) > 23 || Number(m[2] || 0) > 59) return null
  return `${m[1].padStart(2, '0')}:${(m[2] || '00').padStart(2, '0')}`
}
/** The mark two times give (preview only: the server decides when it saves). */
export function markForTimes(tin: string, tout: string, status: SheetRow['status'], s: Shift): string {
  if (!tin && !tout) return ''
  if (!tin || !tout) return '?'
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), a = min(tin), b = min(tout), half = a >= s.am_end || b <= s.pm_start
  if (status === 'probation') return half ? 'tv/2' : 'tv'
  if (half) return 'x/2'
  const late = a > s.late_after, early = b < s.early_before
  return late && early ? 'm/s' : late ? 'mk' : early ? 'sk' : 'x'
}
export type SheetRow = {
  id: string; code: string; name: string; title: string; team: string; block: string; market: string
  status: 'probation' | 'official'; joined_on?: string | null; cells: Record<string, SheetCell>
  /** HR / CEO / admin typed a number over a total column (17/12/2026); the rest still comes from the day marks. */
  totals_edit?: Partial<Record<TotalKey, number>>
  /** of those, the ones shown like ERP's own number */
  totals_plain?: string[]
}
type Credit = { official?: number; probation?: number; t3?: number; leave?: number; holiday?: number; late?: number; early?: number; off?: number; np?: number; off_np?: number }
/** One catalogue for every mark: label for the picker, what it adds to the totals, and how it looks. */
/** What a cell says in words: "Nghỉ lễ · 1,5 công" for a company day off worth more than one công. */
export const markLabel = (c?: { mark: string; credit?: number } | null) =>
  c && c.mark === 'L' && c.credit ? `Nghỉ lễ · ${c.credit.toLocaleString('vi-VN')} công` : c ? MARKS[c.mark]?.label : undefined
export const MARKS: Record<string, { label: string; credit: Credit; tone: string; who: 'official' | 'probation' | 'all' }> = {
  'x': { label: 'Đủ công', credit: { official: 1 }, tone: 'text-ink', who: 'official' },
  'x/2': { label: 'Nửa công', credit: { official: 0.5, off: 0.5 }, tone: 'text-ink', who: 'official' },
  'm': { label: 'Muộn có phép', credit: { official: 1, late: 1 }, tone: 'text-amber-700 font-semibold', who: 'official' },
  's': { label: 'Về sớm có phép', credit: { official: 1, early: 1 }, tone: 'text-amber-700 font-semibold', who: 'official' },
  'm/s': { label: 'Muộn và về sớm', credit: { official: 1, late: 1, early: 1 }, tone: 'text-amber-700 font-semibold', who: 'official' },
  'mk': { label: 'Muộn không phép', credit: { official: 1, late: 1, np: 1 }, tone: 'text-red-700 font-semibold', who: 'official' },
  'sk': { label: 'Về sớm không phép', credit: { official: 1, early: 1, np: 1 }, tone: 'text-red-700 font-semibold', who: 'official' },
  'P': { label: 'Nghỉ phép', credit: { leave: 1, off: 1 }, tone: 'text-violet-700 font-semibold', who: 'official' },
  'P/2': { label: 'Nửa phép, nửa làm', credit: { leave: 0.5, official: 0.5, off: 0.5 }, tone: 'text-violet-700 font-semibold', who: 'official' },
  'L': { label: 'Nghỉ lễ', credit: { holiday: 1 }, tone: 'text-sky-700 font-semibold', who: 'all' },
  'tv': { label: 'Thử việc', credit: { probation: 1 }, tone: 'text-ink-2 italic', who: 'probation' },
  'tv/2': { label: 'Thử việc nửa công', credit: { probation: 0.5, off: 0.5 }, tone: 'text-ink-2 italic', who: 'probation' },
  't3': { label: 'Thử việc 3 ngày đầu', credit: { t3: 1 }, tone: 'text-red-600 italic', who: 'probation' },
  '?': { label: 'Quên chấm', credit: {}, tone: 'text-red-700 font-bold', who: 'all' },
  '0': { label: 'Nghỉ', credit: { off: 1 }, tone: 'text-red-700', who: 'all' },
  'KP': { label: 'Nghỉ không phép', credit: { off: 1, off_np: 1 }, tone: 'text-red-800 font-extrabold', who: 'all' },
}
const KEYS = ['official', 'probation', 't3', 'leave', 'holiday', 'late', 'early', 'np', 'off', 'off_np'] as const
export type TotalKey = (typeof KEYS)[number]
export type Totals = Record<TotalKey | 'total', number>

/** Totals of one row up to the "chấm đến" date, the way HR's Sheet counts (17/12/2026): Sundays never count; a day
 *  off is a day away (user, 25/12/2026), so a day without any data is not one; P counts as a day off and P/2, x/2, tv/2 as half;
 *  a probation row counts from its first marked day; days before the join date do not count at all. */
export function autoTotals(row: SheetRow, days: SheetDay[], cutoff: string): Totals {
  const t = Object.fromEntries([...KEYS, 'total'].map(k => [k, 0])) as Totals
  const first = row.status === 'probation' ? days.find(d => row.cells[d.date]?.mark)?.date : days[0]?.date
  if (!first) return t
  for (const d of days) {
    if (d.date > cutoff || d.date < first || d.weekday === 0 || (row.joined_on && d.date < row.joined_on)) continue
    const mark = row.cells[d.date]?.mark ?? ''
    const credit: Credit = mark ? MARKS[mark]?.credit ?? {} : { off: row.cells[d.date]?.away ? 1 : 0 }
    for (const k of KEYS) t[k] += credit[k] ?? 0
    if (mark === 'L') t.holiday += (row.cells[d.date]?.credit ?? 1) - 1
  }
  t.total = t.official + t.probation + t.t3 + t.leave + t.holiday
  return t
}
/** The totals shown: a number HR typed over a column wins over what the marks give; Tổng adds the shown columns. */
export function sheetTotals(row: SheetRow, days: SheetDay[], cutoff: string): Totals {
  const t = autoTotals(row, days, cutoff)
  for (const k of KEYS) { const v = row.totals_edit?.[k]; if (v != null) t[k] = v }
  t.total = t.official + t.probation + t.t3 + t.leave + t.holiday
  return t
}
