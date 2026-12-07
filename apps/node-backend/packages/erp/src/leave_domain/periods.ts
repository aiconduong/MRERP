// Port of leave_domain/periods.py: half-day intervals; imported attendance is intentionally unaffected.
import { PyDecimal } from '../../../core/src/extra/erp-leave-a-pydecimal.js'

/** settings.MRERP_WORK_WEEKDAYS (Monday 0 .. Saturday 5) */
export const MRERP_WORK_WEEKDAYS: readonly number[] = [0, 1, 2, 3, 4, 5]

const DAY_MS = 86400000
/** date.toordinal() for 'YYYY-MM-DD' (0001-01-01 is 1). */
export function toordinal(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(0); t.setUTCFullYear(y, m - 1, d); t.setUTCHours(0, 0, 0, 0)
  return Math.round(t.getTime() / DAY_MS) + 719163
}
/** date.fromordinal(n).isoformat() */
export function fromordinal(n: number): string {
  const t = new Date((n - 719163) * DAY_MS)
  return `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}
/** date.weekday() (Monday 0) */
export const weekday = (day: string) => (toordinal(day) + 6) % 7

export function interval(start: string, end: string, start_period = 'am', end_period = 'pm'): [number, number] {
  return [toordinal(start) * 2 + (start_period === 'pm' ? 1 : 0), toordinal(end) * 2 + (end_period === 'pm' ? 1 : 0)]
}

export interface PeriodItem { start_date: string; end_date: string; start_period: string; end_period: string }

export function overlaps(queryset: Iterable<PeriodItem>, start: string, end: string, start_period: string, end_period: string): boolean {
  const [low, high] = interval(start, end, start_period, end_period)
  for (const item of queryset) {
    const [a, b] = interval(item.start_date, item.end_date, item.start_period, item.end_period)
    if (a <= high && b >= low) return true
  }
  return false
}

/** Working half-days between start and end (Decimal, steps of 0.5), skipping holidays and non-work weekdays. */
export function workdays(start: string, end: string, holidays: Set<string> | Iterable<string>, start_period = 'am', end_period = 'pm'): PyDecimal {
  const hol = holidays instanceof Set ? holidays : new Set(holidays)
  const [low, high] = interval(start, end, start_period, end_period)
  let total = PyDecimal.of(0n)
  const half = PyDecimal.of('0.5')
  for (let n = toordinal(start), last = toordinal(end); n <= last; n++) {
    const current = fromordinal(n)
    const periods = MRERP_WORK_WEEKDAYS.includes((n + 6) % 7) ? 2 : 0
    if (!hol.has(current)) {
      for (let p = 0; p < periods; p++) if (low <= n * 2 + p && n * 2 + p <= high) total = total.add(half)
    }
  }
  return total
}
