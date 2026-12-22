// ADR-0149: Shopee numbers of a Team per holder and day, for the Shopee block of the report (also added into the main CPQC table by cpqc_shopee.ts, ADR-0176).
//
// Each shop-day goes to the shop's holder valid that day (latest valid_from <= day); no holder = null ("Chưa nhận
// diện"). Cost is the shop's "Chi phí Dịch vụ Hiển thị" in the shop's currency (conversion to VND is the caller's,
// with the Team's monthly rate). Orders count by order date (Vietnam time) and revenue is the order total.
//
// Assumption (to check against the live app, ADR-0149 Consequences): an order is canceled when Shopee's order_status
// is CANCELLED or IN_CANCEL; every other status counts.
import { currentDb } from '@mrerp/core'

export const CANCELED_STATUSES = ['CANCELLED', 'IN_CANCEL'] as const

export interface ShopeeDay {
  employee_uuid: string | null
  date: string
  currency: string
  /** decimal strings, 2 places */
  cost: string
  orders: number
  revenue: string
}

export async function shopee_days(team_uuid: string, start: string, end: string): Promise<ShopeeDay[]> {
  const rows = (await currentDb().query<any>(`
    WITH shops AS (
      SELECT s.uuid FROM crm_domain_shopeeshop s JOIN crm_domain_shopeeconnection c ON c.uuid = s.connection_id WHERE c.team_uuid = $1
    ), days AS (
      SELECT d.shop_id, d.date AS day, d.currency, d.expense AS cost, 0 AS orders, 0::numeric AS revenue
        FROM crm_domain_shopeecostday d WHERE d.shop_id IN (SELECT uuid FROM shops) AND d.date BETWEEN $2 AND $3
      UNION ALL
      SELECT o.shop_id, o.order_date, o.currency, 0::numeric, count(*)::int, sum(o.total_amount)
        FROM crm_domain_shopeeorder o WHERE o.shop_id IN (SELECT uuid FROM shops) AND o.order_date BETWEEN $2 AND $3
          AND NOT (o.order_status = ANY($4::text[]))
        GROUP BY o.shop_id, o.order_date, o.currency
    ), owned AS (
      SELECT (SELECT w.employee_uuid FROM crm_domain_shopeeshopowner w WHERE w.shop_id = days.shop_id AND w.valid_from <= days.day
              ORDER BY w.valid_from DESC LIMIT 1) AS employee_uuid, days.* FROM days
    )
    SELECT employee_uuid, day::text AS date, currency, round(sum(cost), 2)::text AS cost, sum(orders)::int AS orders, round(sum(revenue), 2)::text AS revenue
      FROM owned GROUP BY employee_uuid, day, currency ORDER BY day, employee_uuid NULLS LAST, currency`,
  [team_uuid, start, end, [...CANCELED_STATUSES]])).rows
  return rows.map(r => ({ employee_uuid: r.employee_uuid === null ? null : String(r.employee_uuid), date: String(r.date), currency: r.currency,
    cost: String(r.cost), orders: Number(r.orders), revenue: String(r.revenue) }))
}
