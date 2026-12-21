// Reads the stock of one Pancake POS shop (GET only, through pos_client's guarded opener). Nothing schedules this yet.
import { SHOP, _get } from './pos_client.js'
import { MINOR_UNITS } from './pos_orders.js'
import { type StockLine, parse_stock } from './stock.js'
import { SyncError } from './webcake_sync.js'

const MAX_STOCK_PAGES = 100
const failed = (code: string): Error => new (SyncError as any)(code)

export async function read_stock(key: string, shop: string, get: typeof _get = _get): Promise<StockLine[]> {
  if (!SHOP.test(shop)) throw failed('invalid_response')
  const warehouses = (await get(`shops/${shop}/warehouses`, key)).data
  const variations: any[] = []
  for (let page = 1; ; page++) {
    const data = await get(`shops/${shop}/products/variations`, key, { page_number: page, page_size: 100 })
    if (!Array.isArray(data.data) || !Number.isInteger(data.total_pages)) throw failed('invalid_response')
    if (data.total_pages > MAX_STOCK_PAGES) throw failed('page_limit') // said at once, never a silent cut
    variations.push(...data.data)
    if (page >= data.total_pages || !data.data.length) break
  }
  try { return parse_stock(warehouses, variations) } catch { throw failed('invalid_response') }
}

export interface PosOrder {
  id: string; at: number; updated: number; status: number; items: { name: string; quantity: number }[]
  name: string; phone: string; address: string; carrier: string; tracking: string; ship: string
  cod: number; currency: string; recon: string; recon_cod: number
}
export interface PosMove { id: string; at: number; kind: 'in' | 'out' | 'sold' | 'back' | 'other'; code: string; sku: string; quantity: number; warehouse: string }
type Get = typeof _get

/** POS writes UTC without saying so ('2026-12-11T03:00:00'). */
const moment = (v: unknown): number => { const s = String(v), t = Date.parse(/(z|[+-]\d\d:?\d\d)$/i.test(s) ? s : s + 'Z'); if (Number.isNaN(t)) throw failed('invalid_response'); return t }
const seconds = (ms: number) => Math.trunc(ms / 1000)

async function every_page(path: string, key: string, query: Record<string, unknown>, number: string, get: Get): Promise<any[]> {
  const out: any[] = []
  for (let page = 1; ; page++) {
    const data = await get(path, key, { ...query, [number]: page })
    if (!Array.isArray(data.data) || !Number.isInteger(data.total_pages)) throw failed('invalid_response')
    if (data.total_pages > MAX_STOCK_PAGES) throw failed('page_limit')
    out.push(...data.data)
    if (page >= data.total_pages || !data.data.length) return out
  }
}

/** The shops a key can open. */
export async function read_shops(key: string, get: Get = _get): Promise<{ shop: string; name: string }[]> {
  const { shops } = await get('shops', key)
  if (!Array.isArray(shops) || !shops.every(s => SHOP.test(String(s?.id)))) throw failed('invalid_response')
  return shops.map(s => ({ shop: String(s.id), name: String(s.name ?? '').slice(0, 200) }))
}

/** Carrier money that came back: POS fills `reconciliation` once the Team has matched the carrier's statement. */
const RECON = ['shipping_fee_paid', 'paid', 'mismatch']
const word = (v: unknown, n = 200) => typeof v === 'string' || typeof v === 'number' ? Array.from(String(v).trim()).slice(0, n).join('') : ''

/** Orders changed between two moments (ms). */
export async function read_orders(key: string, shop: string, start: number, end: number, get: Get = _get): Promise<PosOrder[]> {
  const rows = await every_page(`shops/${shop}/orders`, key, { page_size: 50, updateStatus: 'updated_at', startDateTime: seconds(start), endDateTime: seconds(end) }, 'page_number', get)
  return rows.map(o => {
    if (!o?.id || !Number.isInteger(o.status) || !Array.isArray(o.items)) throw failed('invalid_response')
    const to = o.shipping_address ?? {}, ship = o.partner ?? {}, currency = word(o.order_currency, 8).toUpperCase(), recon = o.reconciliation?.status_reconciliation
    const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v / (MINOR_UNITS[currency] ?? 1) : 0
    return {
      id: String(o.id), at: moment(o.inserted_at), updated: moment(o.updated_at ?? o.inserted_at), status: o.status,
      items: o.items.map((i: any) => ({ name: String(i?.variation_info?.name ?? i?.variation_id ?? ''), quantity: Number(i?.quantity) || 0 })),
      name: word(o.bill_full_name || to.full_name), phone: word(o.bill_phone_number || to.phone_number, 30).replace(/[^\d+]/g, ''), address: word(to.full_address || to.address, 400),
      carrier: word(ship.partner_name), tracking: word(ship.extend_code), ship: word(ship.partner_status, 40),
      cod: money(o.money_to_collect ?? o.cod), currency, recon: RECON.includes(recon) ? recon : '', recon_cod: money(o.reconciliation?.cod_amount),
    }
  })
}

/** What went into and out of the warehouses (POS stock history, real stock). */
export async function read_moves(key: string, shop: string, start: number, end: number, get: Get = _get): Promise<PosMove[]> {
  const rows = await every_page(`shops/${shop}/inventory_histories`, key, { page_size: 100, type: 'actual_remain', startDate: seconds(start), endDate: seconds(end) }, 'page', get)
  return rows.map(m => {
    const quantity = Number(m?.quantity)
    if (!m?.id || !Number.isFinite(quantity)) throw failed('invalid_response')
    // POS says 'Nhập kho…' or 'Xuất kho…' (its documents say import/export) with a signed quantity; `table_name` tells
    // what caused it: an order going out is a sale, an order coming in is a return.
    const type = String(m.type).toLowerCase(), way = type === 'import' || type.startsWith('nhập') || quantity > 0 ? 'in' : type === 'export' || type.startsWith('xuất') || quantity < 0 ? 'out' : 'other'
    const kind = m.table_name === 'orders' && way !== 'other' ? (way === 'in' ? 'back' : 'sold') : way
    // POS's own id is too long for a JavaScript number, so many rows look alike by it; the moment is told to the microsecond
    return { id: [m.id, m.record_id, m.variation_now?.id, m.warehouse?.id, quantity, m.inserted_at].join('|'), at: moment(m.inserted_at), kind, code: String(m.ref_display_id ?? ''), sku: String(m.variation_now?.id ?? ''), quantity: Math.abs(quantity), warehouse: String(m.warehouse?.name ?? '') }
  })
}
