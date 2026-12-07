// Port of leave_domain/board_periods.py: calendar periods for HR publications; no attendance calculation.
import { validationError } from '@mrerp/core'
import { fromordinal, toordinal } from './periods.js'
import { month_bounds } from './services.js'

export interface BoardPeriod { key: string; label: string; start_date: string; end_date: string; file_kind: 'sheet' | 'image' }

const ddmm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

export function board_periods(month: string): BoardPeriod[] {
  const [first, last] = month_bounds(month)
  const f = toordinal(first), lastDay = Number(last.slice(8, 10))
  const firstWeekday = (f + 6) % 7
  const periods: BoardPeriod[] = []
  const append = (key: string, title: string, start: string, end: string) => {
    periods.push({ key, label: `${title} · ${ddmm(start)}–${ddmm(end)}`, start_date: start, end_date: end, file_kind: key === 'month' ? 'sheet' : 'image' })
  }
  if (firstWeekday >= 1 && firstWeekday <= 5) {
    const end = fromordinal(f + 5 - firstWeekday)
    append('head', 'Đầu tháng', first, end < last ? end : last)
  }
  const monday_offset = (7 - firstWeekday) % 7
  let week = 1
  for (let offset = monday_offset; offset < lastDay; offset += 7) {
    append(`week-${week}`, `Tuần ${week}`, fromordinal(f + offset), fromordinal(f + Math.min(offset + 5, lastDay - 1)))
    week += 1
  }
  append('month', 'Cả tháng', first, last)
  return periods
}

export function board_period(month: string, key = 'month'): BoardPeriod {
  for (const period of board_periods(month)) if (period.key === key) return period
  throw validationError({ period: 'Kỳ không thuộc tháng đã chọn. Hãy chọn lại tuần hoặc cả tháng.' })
}
