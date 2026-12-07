// Port of crm_domain/sim_ladipage.py (LadiPageSimulation.test_simulation). Python does not collect it by default
// (no test_ prefix; run on purpose). The run itself lives in test_ladipage.test.ts, which has the
// TeamReceiverTests fixture and the module mocks; this file checks the constants.
import { describe, expect, it } from 'vitest'
import { PAGES, REASONS, URL } from './sim_ladipage.js'

describe('LadiPageSimulation', () => {
  it('keeps the receiving URL, the three pages and the reason labels', () => {
    expect(URL).toBe('/api/v1/crm/webcake-test/receive/')
    expect(Object.keys(PAGES)).toEqual(['den-ngu', 'sofa', 'sach'])
    expect(REASONS['accepted']).toBe('Đã ghi nhận')
  })
})
