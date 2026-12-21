// 18/12/2026: the cost report converts ~25k Webcake orders per Team; orders with the same price are converted once.
import { describe, expect, it } from 'vitest'
import { order_sales, sales_amount, vnd, webcake_shipping } from './sales_amount.js'

const rates: Record<string, any> = {
  '2026-12': { rate: '398', rates: { VND: '1', PHP: '398', USD: '26250', THB: '750.5', MYR: 5600 } },
  '2026-11': { rate: '400', rates: { VND: '1', PHP: '400', USD: '26000' } },
}

/** The per-order code apply_report_sales ran before 18/12/2026. */
function old_way(row: any, month: string) {
  const shipping = webcake_shipping({ normalized: { version: row.n_version, shipping: row.n_shipping }, shipping_fee: row.shipping_fee })
  const [native, complete] = sales_amount(row.amount, shipping)
  return { native, complete, converted: vnd(native, row.currency, rates[month]) }
}

const rows: any[] = [
  { amount: '1000.00', currency: 'PHP', n_version: 1, n_shipping: '50', shipping_fee: '99' },
  { amount: '1000.00', currency: 'PHP', n_version: null, n_shipping: null, shipping_fee: '99' },
  { amount: '1000.00', currency: 'PHP', n_version: null, n_shipping: null, shipping_fee: null },
  { amount: '1000', currency: 'PHP', n_version: null, n_shipping: null, shipping_fee: 99 },
  { amount: '0', currency: 'VND', n_version: 2, n_shipping: 0, shipping_fee: null },
  { amount: '250000', currency: 'VND', n_version: 2, n_shipping: '30000', shipping_fee: null },
  { amount: '1290', currency: 'THB', n_version: null, n_shipping: null, shipping_fee: '0' },
  { amount: '129', currency: 'MYR', n_version: null, n_shipping: null, shipping_fee: '10.5' },
  { amount: '10', currency: 'EUR', n_version: null, n_shipping: null, shipping_fee: '1' },
  { amount: '-5', currency: 'PHP', n_version: null, n_shipping: null, shipping_fee: '1' },
  { amount: null, currency: 'PHP', n_version: null, n_shipping: null, shipping_fee: '1' },
  { amount: '12', currency: 'PHP', n_version: 1, n_shipping: { x: 1 }, shipping_fee: '1' },
  { amount: '12', currency: 'PHP', n_version: 1, n_shipping: true, shipping_fee: '1' },
]

describe('order_sales', () => {
  it('gives exactly the old per-order result for every month and currency', () => {
    const convert = order_sales(rates)
    for (const month of ['2026-12', '2026-11']) {
      for (const row of rows) {
        const want = old_way(row, month), got = convert(row, month)
        expect(got.complete).toBe(want.complete)
        expect(got.native?.toString() ?? null).toBe(want.native?.toString() ?? null)
        expect(got.converted?.toString() ?? null).toBe(want.converted?.toString() ?? null)
      }
    }
  })

  it('converts an order with the same price, shipping, currency and month only once', () => {
    const convert = order_sales(rates)
    const a = convert({ ...rows[0] }, '2026-12'), b = convert({ ...rows[0] }, '2026-12')
    expect(b).toBe(a)
    expect(convert({ ...rows[0] }, '2026-11')).not.toBe(a)
  })
})
