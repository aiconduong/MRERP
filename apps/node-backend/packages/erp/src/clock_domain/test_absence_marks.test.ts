// Bảng công có phép / không phép (user, 18/12/2026): an approved late / early request gives m / s, none gives mk / sk;
// a past working day with no punch and no approved leave is KP from ABSENCE_POLICY.from on.
import { describe, expect, it } from 'vitest'
import { ABSENCE_POLICY, SHEET_MARKS, SHEET_TOTALS, autoMark } from './views.js'

const day = (o: Partial<Parameters<typeof autoMark>[0]> = {}) =>
  ({ date: '2026-12-22', weekday: 2, status: 'none', leave: null, workdays: null, hr_mark: null, ...o })
const mark = (d: Parameters<typeof autoMark>[0], o: Partial<Parameters<typeof autoMark>[1]> = {}) =>
  autoMark(d, { probation: false, t3: false, quota: { left: 1 }, today: '2026-12-28', ...o })

describe('Bảng công có phép / không phép', () => {
  it('late: approved request = m, otherwise mk; early: approved and really early = s, otherwise sk', () => {
    expect(mark(day({ status: 'late', late_ok: true }))).toBe('m')
    expect(mark(day({ status: 'late' }))).toBe('mk')
    expect(mark(day({ status: 'ok', early_ok: true }))).toBe('s')
    expect(mark(day({ status: 'early' }))).toBe('sk')
    expect(mark(day({ status: 'ok' }))).toBe('x')
  })

  it('KP: a past working day, no punch, no approved leave, from 22/12 on', () => {
    expect(ABSENCE_POLICY.from).toBe('2026-12-22')
    expect(mark(day())).toBe('KP')
    expect(mark(day({ leave: { days: 1, pending: true } }))).toBe('KP')            // a leave still waiting is not leave yet
    expect(mark(day({ status: 'leave', leave: { days: 1, pending: false } }))).toBe('P')
    expect(mark(day({ status: 'leave', leave: { days: 1, pending: false } }), { quota: { left: 0 } })).toBe('') // over the allowance: as before
    expect(mark(day({ date: '2026-12-21' }))).toBe('')                              // before the start: as before
    expect(mark(day({ date: '2026-12-28' }))).toBe('')                              // today: not over yet
    expect(mark(day({ date: '2026-12-27', weekday: 0 }))).toBe('')                  // Sunday
    expect(mark(day({ status: 'holiday' }))).toBe('L')
    expect(mark(day(), { probation: true })).toBe('KP')                             // probation too
    expect(mark(day({ hr_mark: 'x' }))).toBe('x')                                   // HR Excel wins
    expect(mark(day({ hr_mark: 'kp' }))).toBe('KP')
  })

  it('HR can set the new marks and type the new totals', () => {
    for (const m of ['mk', 'sk', 'KP']) expect(SHEET_MARKS).toContain(m)
    for (const f of ['np', 'off_np']) expect(SHEET_TOTALS).toContain(f)
  })
})
