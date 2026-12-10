// ADR-0149: scheduled Shopee reads (Ads cost per day and orders) at the same Vietnam-time slots as Facebook/Google.
//
// Each slot reads every available shop (state ok) of every Team with a Shopee key once: today, or the last three days
// at the slots that refresh yesterday (orders change status, Ads costs settle late). Ranges stay inside the current
// month and never start before READ_FROM (01/12/2026); a shop whose month start no `ok` read covered yet is read from
// day 1. Costs are asked ≤ 30 days per call, orders ≤ 15 days (reader contract). Rows are upserted (orders by
// order_sn, so a later status overwrites); a failure is recorded and never removes earlier rows. A `reauthorize`
// answer marks the shop so the Leader sees it and authorizes again. Run by `shopee_sync --loop` in its own service.
import { atomic, currentDb, now as clockNow } from '@mrerp/core'
import { addDays, daysBetween, fromIsoDate, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyHead } from '../../../core/src/extra/crm-sales-py.js'
import { isDict, pyStr } from '../../../core/src/extra/crm-webcake-a-py.js'
import { slot_at } from './google_sync.js'
import { LOCAL, REFRESH_YESTERDAY } from './selective_sync.js'
import { READ_FROM, type ShopeeConnection, ShopeeReaderError, type ShopeeShop, type ShopeeSync, getConnection, read, readerTime } from './shopee_ads.js'

export { slot_at }
export const LOOKBACK_DAYS = 3
export const COST_SPAN = 30
export const ORDER_SPAN = 15
const LOCAL_OFFSET_MS = 7 * 3600_000

function refreshesYesterday(slot: Date): boolean {
  const ms = (((slot.getTime() + LOCAL_OFFSET_MS) % 86_400_000) + 86_400_000) % 86_400_000
  return REFRESH_YESTERDAY.some(([h, m]) => (h * 60 + m) * 60_000 === ms)
}

/** [start, end] cut into pieces of at most `span` days. */
export function chunks(start: string, end: string, span: number): [string, string][] {
  const out: [string, string][] = []
  for (let a = start; a <= end; a = addDays(a, span)) {
    const b = addDays(a, span - 1)
    out.push([a, b < end ? b : end])
  }
  return out
}

/** Dates to read for this slot (Vietnam dates; Shopee's own regions are at or ahead of Vietnam time). */
export async function window(shop: ShopeeShop, now: Date, slot: Date): Promise<[string, string]> {
  const end = zoneDate(now, LOCAL)
  const first = end.slice(0, 8) + '01'
  let start = refreshesYesterday(slot) ? addDays(end, -(LOOKBACK_DAYS - 1)) : end
  const covered = (await currentDb().query(`SELECT 1 FROM crm_domain_shopeesync WHERE shop_id = $1 AND state = 'ok'
    AND date_from <= $2 AND date_to >= $2 LIMIT 1`, [shop.uuid, first])).rows.length > 0
  if (!covered) start = first
  for (const floor of [first, READ_FROM]) if (start < floor) start = floor
  return [start, end]
}

export async function due_shops(slot: Date | null): Promise<ShopeeShop[]> {
  const params: unknown[] = []
  let notRead = ''
  if (slot) {
    params.push(slot)
    notRead = ` AND NOT EXISTS (SELECT 1 FROM crm_domain_shopeesync y WHERE y.shop_id = s.uuid AND y.kind = 'schedule' AND y.slot = $1)`
  }
  return (await currentDb().query<ShopeeShop>(`SELECT s.* FROM crm_domain_shopeeshop s JOIN crm_domain_shopeeconnection c ON c.uuid = s.connection_id
    WHERE s.available AND s.state = 'ok' AND NOT (c.source_revision = '')${notRead} ORDER BY c.team_uuid, s.shop_id`, params)).rows
}

/** Reserve this shop's slot so two ticks never read it twice (the unique slot index). */
export async function claim(shop: ShopeeShop, slot: Date, start: string, end: string, now: Date): Promise<ShopeeSync | null> {
  try {
    return await atomic(async () => (await currentDb().query<ShopeeSync>(`INSERT INTO crm_domain_shopeesync
      (kind, slot, shop_id, date_from, date_to, state, error_code, rows, started_at, finished_at)
      VALUES ('schedule', $1, $2, $3, $4, 'running', '', 0, $5, $5) RETURNING *`, [slot, shop.uuid, start, end, now])).rows[0])
  } catch (e: any) {
    if (e?.code === '23505') return null
    throw e
  }
}

/** A Shopee date: ISO or the Ads API's DD-MM-YYYY. */
export function shopeeDate(value: unknown): string | null {
  const s = pyStr(value ?? '')
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s)
  return fromIsoDate(m ? `${m[3]}-${m[2]}-${m[1]}` : s)
}

/** A non-negative amount as a decimal string, or null. */
export function amount(value: unknown): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  const s = typeof value === 'number' ? String(value) : value.trim()
  if (!/^\d{1,15}(\.\d{1,5})?$/.test(s)) return null
  return PyDecimal.of(s).quantize('0.00001').toFixedPy()
}

const count = (value: unknown): number => {
  const n = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : 0
}

const ORDER_SN = /^[A-Za-z0-9]{1,64}$/

/**
 * Read one shop's costs and orders for [start, end] and upsert them (ADR-0149). Every attempt is recorded as a
 * ShopeeSync; a refusal writes nothing else (earlier rows stay). Returns the finished sync row.
 */
export async function read_shop(shop: ShopeeShop, start: string, end: string, kind: string, record: ShopeeSync | null = null): Promise<ShopeeSync> {
  const connection: ShopeeConnection = await getConnection(shop.connection_id)
  const started = clockNow()

  const finish = async (values: Record<string, unknown>): Promise<ShopeeSync> => {
    const db = currentDb()
    if (record !== null) {
      const keys = Object.keys(values)
      return (await db.query<ShopeeSync>(`UPDATE crm_domain_shopeesync SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
        [record.id, ...keys.map(k => values[k])])).rows[0]
    }
    const row: Record<string, unknown> = { shop_id: shop.uuid, kind, slot: null, date_from: start, date_to: end, started_at: started, state: '', error_code: '', rows: 0, ...values }
    const keys = Object.keys(row)
    return (await db.query<ShopeeSync>(`INSERT INTO crm_domain_shopeesync (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map(k => row[k]))).rows[0]
  }

  const costs: Record<string, unknown>[] = []
  const orders = new Map<string, Record<string, unknown>>()
  const base = { shop: String(shop.shop_id), revision: connection.source_revision }
  try {
    if (!connection.source_revision) throw new ShopeeReaderError('not_configured')
    for (const [a, b] of chunks(start, end, COST_SPAN)) {
      const result = await read(connection.source_id, 'costs', { ...base, from: a, to: b })
      if (!Array.isArray(result.data)) throw new ShopeeReaderError('invalid_data')
      const currency = pyHead(typeof result.currency === 'string' ? result.currency : '', 8)
      for (const r of result.data) {
        if (!isDict(r)) continue
        const day = shopeeDate(r.date)
        const expense = amount(r.expense)
        if (day === null || day < a || day > b || expense === null) continue
        costs.push({ date: day, currency, expense, impression: count(r.impression), clicks: count(r.clicks),
          direct_order: count(r.direct_order), direct_gmv: amount(r.direct_gmv) ?? '0' })
      }
    }
    for (const [a, b] of chunks(start, end, ORDER_SPAN)) {
      const result = await read(connection.source_id, 'orders', { ...base, from: a, to: b })
      if (!Array.isArray(result.data)) throw new ShopeeReaderError('invalid_data')
      for (const r of result.data) {
        if (!isDict(r) || typeof r.order_sn !== 'string' || !ORDER_SN.test(r.order_sn)) continue
        const created = readerTime(r.create_time)
        const total = amount(r.total_amount)
        if (created === null || total === null) continue
        const day = zoneDate(created, LOCAL) // ADR-0149: sales by order date, Vietnam time
        if (day < READ_FROM) continue
        // Only these fields are kept; buyer data is never read or stored.
        orders.set(r.order_sn, { order_sn: r.order_sn, create_time: created, order_date: day, order_status: pyHead(typeof r.order_status === 'string' ? r.order_status : '', 32),
          total_amount: total, currency: pyHead(typeof r.currency === 'string' ? r.currency : '', 8), update_time: readerTime(r.update_time) })
      }
    }
  } catch (e) {
    if (e instanceof ShopeeReaderError) {
      await atomic(async () => {
        if (e.code === 'reauthorize') await currentDb().query(`UPDATE crm_domain_shopeeshop SET state = 'reauthorize' WHERE uuid = $1`, [shop.uuid])
        await finish({ state: 'error', error_code: e.code, finished_at: clockNow() })
      })
    }
    throw e
  }
  const at = clockNow()
  return await atomic(async () => {
    const db = currentDb()
    for (const c of costs) {
      await db.query(`INSERT INTO crm_domain_shopeecostday (shop_id, date, currency, expense, impression, clicks, direct_order, direct_gmv, read_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (shop_id, date) DO UPDATE SET currency = EXCLUDED.currency, expense = EXCLUDED.expense,
        impression = EXCLUDED.impression, clicks = EXCLUDED.clicks, direct_order = EXCLUDED.direct_order, direct_gmv = EXCLUDED.direct_gmv, read_at = EXCLUDED.read_at`,
      [shop.uuid, c.date, c.currency, c.expense, c.impression, c.clicks, c.direct_order, c.direct_gmv, at])
    }
    for (const o of orders.values()) {
      await db.query(`INSERT INTO crm_domain_shopeeorder (shop_id, order_sn, create_time, order_date, order_status, total_amount, currency, update_time, read_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (shop_id, order_sn) DO UPDATE SET create_time = EXCLUDED.create_time,
        order_date = EXCLUDED.order_date, order_status = EXCLUDED.order_status, total_amount = EXCLUDED.total_amount, currency = EXCLUDED.currency,
        update_time = EXCLUDED.update_time, read_at = EXCLUDED.read_at`,
      [shop.uuid, o.order_sn, o.create_time, o.order_date, o.order_status, o.total_amount, o.currency, o.update_time, at])
    }
    return await finish({ state: 'ok', error_code: '', rows: costs.length + orders.size, finished_at: at })
  })
}

const tail = (shop: ShopeeShop) => String(shop.shop_id).slice(-4)

/** Read what the current slot still owes. Returns the number of shops read successfully. */
export async function tick(now: Date | null = null): Promise<number> {
  now = now ?? clockNow()
  const slot = slot_at(now)
  if (slot === null) return 0
  let done = 0
  for (const shop of await due_shops(slot)) {
    const [start, end] = await window(shop, now, slot)
    if (start > end) continue
    const placeholder = await claim(shop, slot, start, end, now)
    if (placeholder === null) continue
    try {
      await read_shop(shop, start, end, 'schedule', placeholder)
      done += 1
    } catch (error) {
      if (error instanceof ShopeeReaderError) {
        console.warn('shopee_sync_failed', { shop: tail(shop), code: error.code })
      } else {
        await currentDb().query(`UPDATE crm_domain_shopeesync SET state = 'error', error_code = 'unexpected', finished_at = $2 WHERE id = $1`, [placeholder.id, clockNow()])
        console.error('shopee_sync_unexpected', (error as Error)?.name)
      }
    }
  }
  return done
}

/** One pass reading every due shop from `since` (inside the current month, not before READ_FROM) to today. Returns [ok, failed]. */
export async function backfill(since: string, now: Date | null = null): Promise<[number, number]> {
  now = now ?? clockNow()
  const end = zoneDate(now, LOCAL)
  let start = since
  for (const floor of [end.slice(0, 8) + '01', READ_FROM]) if (start < floor) start = floor
  if (start > end || daysBetween(start, end) < 0) return [0, 0]
  let ok = 0, failed = 0
  for (const shop of await due_shops(null)) {
    try {
      await read_shop(shop, start, end, 'backfill')
      ok += 1
    } catch (error) {
      if (!(error instanceof ShopeeReaderError)) throw error
      failed += 1
      console.warn('shopee_backfill_failed', { shop: tail(shop), code: error.code })
    }
  }
  return [ok, failed]
}
