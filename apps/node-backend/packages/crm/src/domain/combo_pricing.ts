// crm_domain/combo_pricing.py — manual combo price of a company order (accepted order, pending source row or
// import preview row) and the order list's sales summary (one accepted order once, separate currency totals).
import { type Ctx, atomic, charField, choiceField, currentDb, decimalField, defineView, intField, notFound, now, validationError } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { createAudit } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { pyStrCmp, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { pyEqual } from '../../../core/src/extra/crm-sales-py.js'
import { CURRENCIES, extract } from './combo_price_v1.js'
import { allowed_batch, require_write, scope } from './policy.js'
import { sales_amount, webcake_shipping } from './sales_amount.js'
import { Conflict } from './services.js'

export interface PriceInputData { version: number; amount: string; currency: string; shipping: string | null; reason: string }

/** class PriceInput(serializers.Serializer) */
export function PriceInput(data: any): PriceInputData {
  const errors: Record<string, unknown> = {}
  const version = intField(data, 'version', errors, { min: 1 })
  const amount = decimalField(data, 'amount', errors, { maxDigits: 18, decimalPlaces: 2, min: 0 })
  const currency = choiceField(data, 'currency', errors, CURRENCIES)
  const shipping = decimalField(data, 'shipping', errors, { maxDigits: 18, decimalPlaces: 2, min: 0, allowNull: true, default: null })
  const reason = charField(data, 'reason', errors, { maxLength: 1000, allowBlank: false })
  if (Object.keys(errors).length) throw validationError(errors)
  return { version: version!, amount: amount!, currency: currency!, shipping: shipping ?? null, reason: reason! }
}

export function validated(request: Ctx): [PriceInputData, Record<string, any>] {
  const v = PriceInput(request.data)
  const price = {
    amount: v.amount, currency: v.currency,
    shipping: v.shipping !== null ? v.shipping : null,
    source: 'manual', confirmed_by: request.auth['employee_uuid'], confirmed_at: pyIsoUtc(now()),
  }
  return [v, price]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** WriteLock.objects.select_for_update().get(pk=1) */
async function lockWrite(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

/** OrderPriceView.post(request, uuid, source=False). urls.py mounts it twice: company-orders/<uuid>/price/ with
 * {"source": True} (CompanyOrderPriceView below) and orders/<uuid>/price/ (OrderPriceView). */
export async function order_price(request: Ctx, uuid: string, source = false): Promise<unknown> {
  return atomic(async () => {
    const db = currentDb()
    require_write(request.auth, 'orders')
    const [v, price] = validated(request)
    await lockWrite()
    const where = source ? "uuid = $1 AND state IN ('accepted', 'pending')" : "order_id = $1 AND state = 'accepted'"
    const s = UUID_RE.test(uuid)
      ? (await db.query<any>(`SELECT * FROM crm_domain_companyordersource WHERE ${scope(null, request.auth)} AND ${where} FOR UPDATE`, [uuid])).rows[0]
      : undefined
    if (!s) throw notFound()
    if (!pyEqual(s.version, v.version)) throw Conflict()
    const before = s.pricing
    s.pricing = price; s.version += 1
    await db.query('UPDATE crm_domain_companyordersource SET pricing = $1, version = $2 WHERE uuid = $3', [JSON.stringify(s.pricing), s.version, s.uuid])
    await createAudit({
      actor_uuid: request.auth['employee_uuid'], action: 'company_order.price', kind: s.order_id ? 'orders' : 'company_orders',
      object_uuid: s.order_id || s.uuid, before, after: price, reason: v.reason,
    })
    if (source) return { pricing: s.pricing, version: s.version }
    const { payload } = await import('./views.js')
    const order = (await db.query<any>('SELECT * FROM crm_domain_order WHERE uuid = $1', [s.order_id])).rows[0]
    return await payload(order, request.auth, true)
  })
}

export const OrderPriceView = defineView({ post: (ctx: Ctx) => order_price(ctx, ctx.params.uuid, false) })
/** path("company-orders/<uuid:uuid>/price/", OrderPriceView.as_view(), {"source": True}) */
export const CompanyOrderPriceView = defineView({ post: (ctx: Ctx) => order_price(ctx, ctx.params.uuid, true) })

/** PreviewPriceView.post(request, uuid, row_number) */
export async function preview_price(request: Ctx, uuid: string, row_number: number): Promise<unknown> {
  return atomic(async () => {
    const db = currentDb()
    require_write(request.auth, 'orders')
    const [v, price] = validated(request)
    const batch = UUID_RE.test(uuid)
      ? (await db.query<any>(`SELECT *, (expires_at <= $3) AS _expired FROM crm_domain_importbatch WHERE uuid = $1 AND kind = $2 FOR UPDATE`, [uuid, 'company_orders', now()])).rows[0]
      : undefined
    if (!batch) throw notFound()
    const expired = batch._expired
    delete batch._expired
    allowed_batch(batch, request.auth)
    if (!pyEqual(batch.version, v.version)) throw Conflict()
    if (batch.committed_at || expired) throw validationError('Đợt nhập đã xác nhận hoặc hết hạn.')
    const row = (batch.rows as any[]).find(r => pyEqual(r.row_number, row_number) && ['ready', 'pending'].includes(r.state))
    if (row === undefined) throw validationError('Dòng không thể sửa giá.')
    const fallback = extract(row.package ?? null)
    const before = Object.prototype.hasOwnProperty.call(row, 'pricing') ? row.pricing : fallback
    row.pricing = price; batch.version += 1
    await db.query('UPDATE crm_domain_importbatch SET rows = $1, version = $2 WHERE uuid = $3', [JSON.stringify(batch.rows), batch.version, batch.uuid])
    await createAudit({
      actor_uuid: request.auth['employee_uuid'], action: 'company_order.preview_price', kind: 'company_orders',
      object_uuid: batch.uuid, before: { row_number, ...before }, after: { row_number, ...price }, reason: v.reason,
    })
    const { company_payload } = await import('./company_orders.js')
    return company_payload(batch, request.auth)
  })
}

export const PreviewPriceView = defineView({ post: (ctx: Ctx) => preview_price(ctx, ctx.params.uuid, Number(ctx.params.row_number)) })

/** A queryset of orders: SQL whose first column is the order primary key (crm_domain_order.uuid). */
export interface OrderQuerySet { sql: string; params: unknown[] }

interface Bucket { key: string; name: string; count: number; priced_count: number; currencies: Map<string, PyDecimal>; date?: string; employee_uuid?: string | null }

/** One accepted order once, separate currency totals; never mutate VND reports.
 *
 * Reads only the columns the totals need. Loading whole orders with their Webcake source `details`
 * and company source `row` JSON made the orders list take ~2 s on a few thousand orders (23/11/2026). */
export async function sales_summary(qs: OrderQuerySet): Promise<Record<string, any[]>> {
  const db = currentDb()
  const kinds = ['total', 'employee', 'employee_day', 'team', 'date', 'product'] as const
  const buckets: Record<string, Map<string, Bucket>> = Object.fromEntries(kinds.map(k => [k, new Map()]))
  const ids = `SELECT pk FROM (${qs.sql}) AS _ids(pk)`
  const products_of = new Map<string, Set<string>>()
  for (const r of (await db.query<{ order_id: string; product: string }>(
    `SELECT order_id, product FROM crm_domain_orderline WHERE order_id IN (${ids})`, qs.params)).rows) {
    if (!products_of.has(r.order_id)) products_of.set(r.order_id, new Set())
    products_of.get(r.order_id)!.add(r.product)
  }
  const rows = (await db.query<any>(
    `SELECT o.uuid AS pk, o.date, o.employee_uuid, o.employee_name, o.team_uuid, o.team_name, cs.pricing AS company_source__pricing,
            w.id AS webcake_report__id, w.amount AS webcake_report__amount, w.currency AS webcake_report__currency,
            s.details -> 'normalized' AS _normalized, s.details -> 'shipping_fee' AS _shipping_fee
       FROM crm_domain_order o
       LEFT JOIN crm_domain_companyordersource cs ON cs.order_id = o.uuid
       LEFT JOIN crm_domain_webcakereportorder w ON w.order_id = o.uuid
       LEFT JOIN crm_domain_webcakesourceorder s ON s.id = w.source_id
      WHERE o.uuid IN (${ids})`, qs.params)).rows
  for (const o of rows) {
    let p: Record<string, any> = pyTruthy(o.company_source__pricing) ? o.company_source__pricing : {}
    if (o.webcake_report__id !== null && o.webcake_report__id !== undefined) {
      p = {
        amount: o.webcake_report__amount, currency: o.webcake_report__currency,
        shipping: webcake_shipping({ normalized: o._normalized ?? null, shipping_fee: o._shipping_fee ?? null }),
      }
    }
    // A multi-product order has no allocation: keep it as one basket.
    const products = [...(products_of.get(o.pk) ?? [])].sort(pyStrCmp)
    const day = String(o.date), employee = o.employee_uuid as string | null
    const employeeStr = employee === null ? 'None' : String(employee)
    const dimensions: Record<string, [string, string]> = {
      total: ['all', 'Tất cả'], employee: [employeeStr, o.employee_name || 'Chưa phân công'],
      employee_day: [`${day}:${employeeStr}`, o.employee_name || 'Chưa phân công'],
      team: [String(o.team_uuid), o.team_name], date: [day, day],
      product: [products.join(' / '), products.join(' / ') || 'Chưa có sản phẩm'],
    }
    for (const [kind, [key, label]] of Object.entries(dimensions)) {
      let b = buckets[kind].get(key)
      if (!b) { b = { key, name: label, count: 0, priced_count: 0, currencies: new Map() }; buckets[kind].set(key, b) }
      if (kind === 'employee_day') { b.date = day; b.employee_uuid = employee ? String(employee) : null }
      b.count += 1
      if (p.amount !== null && p.amount !== undefined && pyTruthy(p.currency)) {
        const [total, complete] = sales_amount(p.amount, p.shipping ?? null)
        if (total === null) throw new TypeError("unsupported operand type(s) for +=: 'decimal.Decimal' and 'NoneType'")
        b.priced_count += Number(complete)
        const c = String(p.currency)
        b.currencies.set(c, (b.currencies.get(c) ?? PyDecimal.of('0')).add(total))
      }
    }
  }
  buckets.employee_day = new Map([...buckets.employee_day.entries()].sort((a, b) => pyStrCmp(b[0], a[0])))
  const out: Record<string, any[]> = {}
  for (const kind of kinds) {
    out[kind] = [...buckets[kind].values()].map(b => ({
      ...b, currencies: Object.fromEntries([...b.currencies.entries()].map(([c, v]) => [c, v.toFixedPy()])),
    }))
  }
  return out
}
