import type { ReportKind } from './api'

// Periods are Vietnam calendar dates ("YYYY-MM-DD"): a week starts on Monday, a month on day 1.
const two = (n: number) => String(n).padStart(2, '0')
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`)
const iso = (d: Date) => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
export function startOf(kind: ReportKind, date: string) {
  const d = utc(date)
  if (kind === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  if (kind === 'month') d.setUTCDate(1)
  return iso(d)
}
export function step(kind: ReportKind, start: string, by: number) {
  const d = utc(start)
  if (kind === 'month') d.setUTCMonth(d.getUTCMonth() + by)
  else d.setUTCDate(d.getUTCDate() + by * (kind === 'week' ? 7 : 1))
  return iso(d)
}
/** A real date, not after today, on which a period of this kind starts. */
export const isStart = (kind: ReportKind, v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= today() && startOf(kind, v) === v
const dm = (d: Date) => `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`
export function periodLabel(kind: ReportKind, start: string) {
  const d = utc(start)
  if (kind === 'month') return `Tháng ${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`
  if (kind === 'day') return `${['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'][d.getUTCDay()]}, ${dm(d)}/${d.getUTCFullYear()}`
  const end = new Date(d)
  end.setUTCDate(end.getUTCDate() + 6)
  return `${dm(d)} – ${dm(end)}/${end.getUTCFullYear()}`
}
export const KIND: Record<ReportKind, { tab: string; title: string; now: string; done: string; plan: string }> = {
  day: { tab: 'Ngày', title: 'Báo cáo ngày', now: 'Hôm nay', done: 'Việc trong ngày', plan: 'Kế hoạch ngày tiếp theo' },
  week: { tab: 'Tuần', title: 'Báo cáo tuần', now: 'Tuần này', done: 'Việc trong tuần', plan: 'Kế hoạch tuần tới' },
  month: { tab: 'Tháng', title: 'Báo cáo tháng', now: 'Tháng này', done: 'Việc trong tháng', plan: 'Kế hoạch tháng tới' },
}
