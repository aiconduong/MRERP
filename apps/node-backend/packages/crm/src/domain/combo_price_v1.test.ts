// Port of test_combo_pricing.ComboPricingTests.test_extract_cases (the combo_price_v1 part).
import { describe, expect, it } from 'vitest'
import { amount, extract } from './combo_price_v1.js'

describe('combo_price_v1', () => {
  it('test_extract_cases', () => {
    for (const [text, expected] of [
      ['Buy 1 = 799 PHP + 80 PHP Shipping COD', ['799.00', '80.00']],
      ['Buy COMBO 3 books = 1.299 PHP, Free shipping', ['1299.00', '0.00']],
      ['Combo = 1,299 PHP + Free shipping COD', ['1299.00', '0.00']],
      ['Combo = 12.50 USD', ['12.50', null]],
    ] as const) {
      const p = extract(text)
      expect([p.amount, p.shipping]).toEqual(expected)
    }
    for (const text of ['799 PHP', 'Combo = 799', 'Combo = 799 PHP or 1299 PHP', 'Combo = 799 PHP + 80 USD Shipping', 'Combo = -100 PHP', 'Combo = 10 PHP = 20 PHP', 'Combo = 1,25 PHP']) {
      expect(extract(text).amount).toBeNull()
    }
  })

  // Not in the Python suite: Python-specific details of the frozen rules.
  it('keeps Python regex and Decimal details', () => {
    expect(extract('Combo = 1,299.5 php')).toEqual({ amount: '1299.50', currency: 'PHP', shipping: null, source: 'package_v1' })
    expect(extract('Combo = ١٢٣ PHP').amount).toBe('123.00') // \d is any Unicode digit in Python
    expect(extract(42)).toEqual({ amount: null, currency: null, shipping: null, source: 'unresolved' })
    expect(() => amount('10000000000000000')).toThrow()
    expect(amount('0012')).toBe('12.00')
  })
})
