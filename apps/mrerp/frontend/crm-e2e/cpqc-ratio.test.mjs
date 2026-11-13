import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpqcRatio } from '../src/crm/cpqc-ratio.ts'

test('display ratio ignores completeness gates without changing data', () => {
  const row = { ad_cost: '1276275', value: '12847320', ratio_applicable: false, sales_partial: true, cost_sources_complete: false, sales_overlap_pending: true, ratio_scope_mismatch: true }
  const before = structuredClone(row)
  assert.equal(cpqcRatio(row).text, '9,93%')
  assert.deepEqual(row, before)
})
test('uses viewer revenue and displayed totals, not average daily percentages', () => {
  assert.equal(cpqcRatio({ ad_cost: '30', value: '100' }).text, '30,00%')
  assert.equal(cpqcRatio({ ad_cost: '30', value: '90' }).text, '33,33%')
  assert.equal(cpqcRatio({ ad_cost: '120', value: '1000' }).text, '12,00%')
})
test('every empty, missing, invalid and zero cell has a safe percent display', () => {
  for (const row of [{}, { ad_cost: null, value: null }, { ad_cost: '30', value: null }, { ad_cost: null, value: '100' }, { ad_cost: '30', value: '0' }, { ad_cost: 'NaN', value: '100' }]) {
    assert.equal(cpqcRatio(row).text, '0,00%')
    assert.equal(cpqcRatio(row).fallback, true)
  }
})
test('preserves exact decimals, rounding, colors and ratios above 100%', () => {
  assert.equal(cpqcRatio({ ad_cost: '2802712.5', value: '10805040' }).text, '25,94%')
  assert.equal(cpqcRatio({ ad_cost: '30005', value: '100000' }).text, '30,01%')
  assert.equal(cpqcRatio({ ad_cost: '33', value: '100' }).tone, 'amber')
  assert.equal(cpqcRatio({ ad_cost: '110', value: '100' }).text, '110,00%')
  assert.equal(cpqcRatio({ ad_cost: '0.000001', value: '1000000' }).text, '<0,01%')
  assert.equal(cpqcRatio({ ad_cost: '9007199254740993', value: '9007199254740993' }).text, '100,00%')
})
