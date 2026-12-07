// Port of leave_domain/test_board_periods.py (CalendarPeriodTests). WeeklyBoardTests drive the
// team_attendance views and are ported with that module.
import { describe, expect, it } from 'vitest'
import { board_periods } from './board_periods.js'
import { fromordinal, toordinal } from './periods.js'

describe('CalendarPeriodTests', () => {
  it('test_october_has_approved_leading_period_and_four_weeks', () => {
    const periods = board_periods('2026-10')
    expect(periods.map(p => p.key)).toEqual(['head', 'week-1', 'week-2', 'week-3', 'week-4', 'month'])
    expect(periods[0].label).toBe('Đầu tháng · 01/10–03/10')
    expect(periods[1].label).toBe('Tuần 1 · 05/10–10/10')
    expect(periods.at(-2)!.end_date).toBe('2026-10-31')
  })

  it('test_partial_edges_fifth_week_sunday_start_and_leap_month_cover_every_workday', () => {
    for (const month of ['2026-06', '2026-11', '2026-12', '2027-05', '2028-02', '2029-01']) {
      const periods = board_periods(month)
      const all = periods.at(-1)!
      const first = toordinal(all.start_date), last = toordinal(all.end_date)
      const expected: string[] = []
      for (let n = first; n <= last; n++) if ((n + 6) % 7 !== 6) expected.push(fromordinal(n))
      const actual: string[] = []
      for (const p of periods.slice(0, -1)) for (let n = toordinal(p.start_date); n <= toordinal(p.end_date); n++) actual.push(fromordinal(n))
      expect(actual, month).toEqual(expected)
      expect(new Set(actual).size).toBe(actual.length)
    }
    expect(board_periods('2026-06').map(p => p.key)).toContain('week-5')
    expect(board_periods('2028-02').at(-1)!.end_date).toBe('2028-02-29')
    expect(board_periods('2026-11')[0].start_date).toBe('2026-11-02')
  })
})
