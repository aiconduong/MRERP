// Lặp lại như Google Lịch (15/12/2026): hằng ngày, hằng tuần (thứ của ngày bắt đầu), hằng tháng (ngày của ngày bắt đầu,
// bỏ tháng không có ngày đó), theo các thứ trong tuần; tuỳ chọn ngày kết thúc. Dates are "YYYY-MM-DD" (no time zone).
export type Recurrence = { freq: 'daily' | 'weekly' | 'monthly' | 'days'; days?: number[]; until?: string | null }

const D_RE = /^\d{4}-\d{2}-\d{2}$/
const FREQS = ['daily', 'weekly', 'monthly', 'days'] as const

const toUtc = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const fromUtc = (d: Date) => d.toISOString().slice(0, 10)
export const addDaysStr = (s: string, n: number) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return fromUtc(d) }
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86400000)

/** Body value -> Recurrence, null (no repeat) or an error message. */
export function parseRecurrence(raw: unknown, startDate: string): Recurrence | null | { error: string } {
  if (raw == null || raw === '' || raw === false) return null
  if (typeof raw !== 'object') return { error: 'Kiểu lặp lại không hợp lệ' }
  const r = raw as Record<string, unknown>
  const freq = FREQS.find(f => f === r.freq)
  if (!freq) return { error: 'Kiểu lặp lại không hợp lệ' }
  const out: Recurrence = { freq }
  if (freq === 'days') {
    const days = [...new Set((Array.isArray(r.days) ? r.days : []).map(Number))].filter(n => Number.isInteger(n) && n >= 0 && n <= 6).sort()
    if (!days.length) return { error: 'Chọn ít nhất một thứ để lặp' }
    out.days = days
  }
  const until = r.until == null || r.until === '' ? null : String(r.until).slice(0, 10)
  if (until !== null) {
    if (!D_RE.test(until)) return { error: 'Ngày kết thúc lặp không hợp lệ' }
    if (until < startDate) return { error: 'Ngày kết thúc lặp phải sau ngày bắt đầu' }
  }
  out.until = until
  return out
}

/** Start dates of every repeat of an event starting on startDate that fall in [from, to]. Capped at 1000. */
export function occurrenceDates(startDate: string, r: Recurrence, from: string, to: string): string[] {
  const out: string[] = []
  const last = r.until && r.until < to ? r.until : to
  if (last < startDate) return out
  const first = toUtc(startDate)
  if (r.freq === 'monthly') {
    for (let i = 0; i < 1200 && out.length < 1000; i++) {
      const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i, first.getUTCDate()))
      if (d.getUTCDate() !== first.getUTCDate()) continue
      const s = fromUtc(d)
      if (s > last) break
      if (s >= from) out.push(s)
    }
    return out
  }
  const days = r.freq === 'days' ? (r.days?.length ? r.days : [first.getUTCDay()]) : null
  let s = from > startDate ? from : startDate
  if (r.freq === 'weekly') while (toUtc(s).getUTCDay() !== first.getUTCDay()) s = addDaysStr(s, 1)
  while (s <= last && out.length < 1000) {
    if (!days || days.includes(toUtc(s).getUTCDay())) out.push(s)
    s = addDaysStr(s, r.freq === 'weekly' ? 7 : 1)
  }
  return out
}
