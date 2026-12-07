// crm_domain/page_today.py: User 28/11: the Webcake page table shows each page's orders and sales of the day, like the
// LadiPage table (ADR-0109). Same money rules as the LadiPage tile and the report: accepted orders only, goods +
// shipping, the Team's month rate box, the company's 90 % sales display. Never a customer name or phone.
import { currentDb, now } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { rate_config, sales_amount, vnd, webcake_shipping } from './sales_amount.js'

export const DISPLAY = PyDecimal.of('0.9') // ADR-0075
const ZONE = 'Asia/Ho_Chi_Minh' // webcake_test.ZONE

/** {page_id: {orders: n, sales: '123' | null}} for the VN day; pages without an order are left out. */
export async function today_by_page(team: string, page_ids: Iterable<string>, day: string | null = null): Promise<Record<string, { orders: number; sales: string | null }>> {
  const pages = [...page_ids].map(String)
  if (!pages.length) return {}
  day = day || zoneDate(now(), ZONE)
  const rate = await rate_config(team, String(day).slice(0, 7))
  const cells = new Map<string, [number, PyDecimal, boolean]>() // page -> orders, VND, any unknown amount
  const rows = (await currentDb().query<any>(
    `SELECT b.page_id AS binding__page_id, r.amount, r.currency,
            s.details -> 'normalized' -> 'version' AS version, s.details -> 'normalized' -> 'shipping' AS shipping,
            s.details -> 'shipping_fee' AS shipping_fee
       FROM crm_domain_webcakereportorder r
       JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id
       JOIN crm_domain_webcakesourceorder s ON s.id = r.source_id
      WHERE b.page_id = ANY($1::uuid[]) AND r.state = 'accepted' AND NOT s.known_test AND r.date = $2`, [pages, day])).rows
  for (const row of rows) {
    const shipping = webcake_shipping({ normalized: { version: row.version, shipping: row.shipping }, shipping_fee: row.shipping_fee })
    const [native] = sales_amount(row.amount, shipping)
    const money = vnd(native, row.currency, rate)
    const key = String(row.binding__page_id)
    const cell = cells.get(key) ?? [0, PyDecimal.of('0'), false]
    cells.set(key, cell)
    cell[0] += 1
    if (money === null) cell[2] = true
    else cell[1] = cell[1].add(money)
  }
  const out: Record<string, { orders: number; sales: string | null }> = {}
  for (const [page, [count, money, unknown]] of cells) {
    out[page] = { orders: count, sales: unknown && money.isZero() ? null : money.mul(DISPLAY).quantize('1').toFixedPy() }
  }
  return out
}
