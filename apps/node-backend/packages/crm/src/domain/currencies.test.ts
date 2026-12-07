// Not in the Python suite (currencies has no direct test): the lookup rules of unit_currency.
import { describe, expect, it } from 'vitest'
import { FOREIGN, unit_currency } from './currencies.js'

describe('currencies', () => {
  it('maps price units to currencies', () => {
    expect(unit_currency('RM')).toBe('MYR')
    expect(unit_currency('S$')).toBe('SGD')
    expect(unit_currency('Đồng')).toBe('VND')
    expect(unit_currency('K')).toBe('VND')
    expect(unit_currency('xyz')).toBe('')
    expect(unit_currency('constructor')).toBe('')
    expect(FOREIGN).toEqual(['PHP', 'USD', 'THB', 'MYR', 'SGD', 'EUR', 'GBP', 'IDR'])
  })
})
