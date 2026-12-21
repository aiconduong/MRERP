// Periods of Báo cáo are Vietnam calendar dates ("YYYY-MM-DD"): a day, a week from its Monday, a month from its day 1.
import { apiError, localDate, now } from '@mrerp/core'
import { addDaysStr } from '../calendar_domain/recurrence.js'

export type ReportKind = 'day' | 'week' | 'month'
export const KINDS: ReportKind[] = ['day', 'week', 'month']
export const KIND_LABEL: Record<ReportKind, string> = { day: 'ngày', week: 'tuần', month: 'tháng' }
export const bad = (message: string) => apiError(400, message, 'validation_error')
export const today = () => localDate(now())

export function period_start(kind: ReportKind, date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (kind === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  if (kind === 'month') d.setUTCDate(1)
  return d.toISOString().slice(0, 10)
}
/** The period `by` steps away from the one starting on `start`. */
export function period_step(kind: ReportKind, start: string, by: number): string {
  if (kind !== 'month') return addDaysStr(start, by * (kind === 'week' ? 7 : 1))
  const d = new Date(`${start}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + by)
  return d.toISOString().slice(0, 10)
}
export const period_end = (kind: ReportKind, start: string) => addDaysStr(period_step(kind, start, 1), -1)

const dmy = (d: string) => d.split('-').reverse().join('/')
/** "ngày 18/12/2026", "tuần từ 14/12/2026", "tháng 12/2026" */
export const period_label = (kind: ReportKind, start: string) => `${KIND_LABEL[kind]} ${kind === 'month' ? dmy(start).slice(3) : kind === 'week' ? `từ ${dmy(start)}` : dmy(start)}`

/** ?kind=&date= of a request. Periods to come are refused. */
export function period_of(query: Record<string, unknown>): { kind: ReportKind; start: string } {
  const { kind, date } = query
  if (!KINDS.includes(kind as ReportKind)) throw bad('Loại báo cáo không hợp lệ')
  if (typeof date !== 'string' || !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(date)) throw bad('Ngày không hợp lệ')
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) throw bad('Ngày không hợp lệ')
  const start = period_start(kind as ReportKind, date)
  if (start > today()) throw bad('Chưa tới kỳ báo cáo này')
  return { kind: kind as ReportKind, start }
}
