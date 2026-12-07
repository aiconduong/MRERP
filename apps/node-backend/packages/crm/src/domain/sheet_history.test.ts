// sheet_history.py has no dedicated Python test file (test_ads_codes / test_ads_units patch sheet_history.apply).
// Node-only checks of the parts that do not need product_mapping / campaign_identity.
import { describe, expect, it } from 'vitest'
import { ApiError } from '@mrerp/core'
import { crmTestApp } from '../platform/testing.js'
import { POLICY, amount, apply } from './sheet_history.js'

describe('sheet_history (node port)', () => {
  it('amount keeps the Decimal digits and rejects the same values as Python', () => {
    expect(amount('1.50')).toBe('1.50')
    expect(amount(12)).toBe('12')
    expect(amount(1.25)).toBe('1.25')
    expect(amount('1E+2')).toBe('100')
    expect(amount('0.000001')).toBe('0.000001')
    for (const bad of ['-1', 'NaN', 'x', '1e18', '0.0000001', null]) expect(() => amount(bad)).toThrow(ApiError)
    expect(POLICY).toBe('sheet-history-gross-v1')
  })

  it('apply returns the report unchanged when no historical day is published', async () => {
    const t = await crmTestApp([])
    const base = { source: 'facebook_sheet', groups: { employee_date: [], employee_uuid: [] } }
    const out = await t.run(() => apply(base, { groups: { employee_date: [] } }, {}, '00000000-0000-4000-8000-000000000009', ['2026-10-01']))
    expect(out).toBe(base)
  })
})
