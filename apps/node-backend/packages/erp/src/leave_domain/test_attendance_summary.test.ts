// Port of leave_domain/test_attendance_summary.py (HRMarksTests). AttendanceSummaryTests drive the
// actual_attendance views (month-summary edits) and are ported with that module.
import { describe, expect, it } from 'vitest'
import { ApiError } from '@mrerp/core'
import { parse_workbook } from './attendance_parser.js'
import { mark_flags } from './hr_month_parser.js'
import { monthly_file } from './test_hr_month.test.js'

describe('HRMarksTests', () => {
  it('test_paid_leave_already_in_total_and_month_cap', async () => {
    for (const [cap, total, expected] of [[26, 24, '24'], [26, 27, '26'], [25, 26, '25']] as const) {
      const parsed: any = await parse_workbook(await monthly_file(false, { B2: cap, M9: total, Q9: 'P', R9: 'p' }))
      const summary = parsed.summary_options[0]
      expect(summary.workdays).toBe(String(total))
      expect(summary.credited_workdays).toBe(expected)
      expect(parsed.employees[0].rows[0].hr_max_workdays).toBe(String(cap))
    }
  })

  it('test_missing_or_invalid_month_cap_is_rejected', async () => {
    for (const value of [null, 0, -1, 31, 'unknown', '=26']) {
      await expect(parse_workbook(await monthly_file(false, { B2: value }))).rejects.toBeInstanceOf(ApiError)
    }
  })

  it('test_marks_not_clock_observations_determine_hr_counts', async () => {
    const parsed: any = await parse_workbook(await monthly_file())
    const source = parsed.summary_options[0]
    expect([source.late_days, source.early_days]).toEqual([2, 2])
    const person = parsed.employees[0]
    expect(person.rows[3].hr_daily_mark).toBe('x/2')
    expect(person.rows[3].timing.late_minutes).toBe('1')
    expect(person.rows[0].hr_late_days).toBe(2)
    for (const code of ['x', 'x/2', 'TV', 'tv/2', 'P', 'L', '', 't3', 'K/2']) expect(mark_flags(code)).toEqual([false, false])
    expect(mark_flags(' M/S ')).toEqual([true, true])
    expect(mark_flags('other')).toEqual([null, null])
    expect(mark_flags(null)).toEqual([null, null])
  })

  it('test_missing_calendar_or_unknown_mark_is_not_zero', async () => {
    for (const [cell, value] of [['Q6', null], ['Q9', 'unknown']] as const) {
      const source = ((await parse_workbook(await monthly_file(false, { [cell]: value }))) as any).summary_options[0]
      expect(source.late_days).toBeNull()
      expect(source.early_days).toBeNull()
    }
  })
})
