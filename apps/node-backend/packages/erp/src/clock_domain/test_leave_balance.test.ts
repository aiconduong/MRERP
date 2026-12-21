// ADR-0164: phép cộng dồn. From 01/2027 an official person earns 1 day a month, unused days carry on, the year starts at 0.
// 12/2026 keeps the old rule (1 day, nothing carried).
import { describe, expect, it } from 'vitest'
import { CARRY_POLICY, leaveOpening } from './leave_balance.js'

const open = (month: string, takes: number[] = [], o: { official?: boolean; officialSince?: string | null } = {}) =>
  leaveOpening({ month, official: o.official ?? true, officialSince: o.officialSince ?? null, takes })

describe('phép cộng dồn', () => {
  it('starts in January 2027; before that one day a month, nothing carried', () => {
    expect(CARRY_POLICY).toEqual({ from: '2027-01', perMonth: 1 })
    expect(open('2026-12')).toEqual({ opening: 1, earned: 1, used: 0 })
    expect(open('2026-11', [], { official: false })).toEqual({ opening: 0, earned: 0, used: 0 })
  })

  it('adds a day every month and keeps what was not used', () => {
    expect(open('2027-01')).toEqual({ opening: 1, earned: 1, used: 0 })
    expect(open('2027-03', [0, 0])).toEqual({ opening: 3, earned: 3, used: 0 })
    expect(open('2027-03', [0, 1])).toEqual({ opening: 2, earned: 3, used: 1 })
    expect(open('2027-12', [0.5])).toEqual({ opening: 11.5, earned: 12, used: 0.5 })
  })

  it('days off beyond the balance are unpaid and never eat a later month', () => {
    // January: 3 days off, only 1 paid. February opens with its own day.
    expect(open('2027-02', [3])).toEqual({ opening: 1, earned: 2, used: 1 })
    expect(open('2027-04', [3, 0, 2.5])).toEqual({ opening: 1, earned: 4, used: 3 })
  })

  it('goes back to 0 every 1 January', () => {
    expect(open('2028-01')).toEqual({ opening: 1, earned: 1, used: 0 })
    expect(open('2028-02', [0])).toEqual({ opening: 2, earned: 2, used: 0 })
  })

  it('someone made official during the year earns from that month; probation earns nothing', () => {
    expect(open('2027-06', [1, 1, 0, 0, 0], { officialSince: '2027-05-10' })).toEqual({ opening: 2, earned: 2, used: 0 })
    expect(open('2027-04', [0, 0, 0], { officialSince: '2027-05-10' })).toEqual({ opening: 0, earned: 0, used: 0 })
    expect(open('2027-06', [0, 0, 0, 0, 0], { officialSince: '2026-03-01' })).toEqual({ opening: 6, earned: 6, used: 0 })
    expect(open('2027-06', [], { official: false })).toEqual({ opening: 0, earned: 0, used: 0 })
  })
})
