// crm_domain/sales_amount.py: report sales include merchandise and known shipping; native prices stay intact.
// Money values are PyDecimal (core/extra/crm-sheet-a-pydecimal): same exponent/str() as Python's Decimal.
import { currentDb, now } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict } from '../../../core/src/extra/crm-sales-py.js'
import { FOREIGN } from './currencies.js'

export const SALES_POLICY = 'goods-plus-shipping-v1'
export const FX = {
  currency: 'PHP', target: 'VND', rate: '398',
  source: 'user_confirmed', checked_on: '2026-11-07', provisional: false,
}
export const USD_DEFAULT = '26250' // GG unit's USD/VND box until a Leader/CEO sets it (plan approved 20/11/2026)

/** str(value) as Python prints the JSON-like scalars the callers pass. */
function pyScalarStr(value: unknown): string {
  if (value instanceof PyDecimal) return value.toString()
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return String(value)
    return PyDecimal.of(value).toString()
  }
  if (typeof value === 'bigint') return value.toString()
  return String(value)
}

/** Decimal(str(value)) when finite and >= 0, else null. Booleans and None are null. */
export function money(value: unknown): PyDecimal | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value === 'object' && !(value instanceof PyDecimal)) return null // Decimal(str(dict/list)) raises
  try {
    const result = PyDecimal.of(pyScalarStr(value))
    return result.isFinite() && result.ge('0') ? result : null
  } catch {
    return null
  }
}

/** Known subtotal + completeness, never disguise unknown shipping as confirmed zero. */
export function sales_amount(amount: unknown, shipping: unknown): [PyDecimal | null, boolean] {
  const goods = money(amount), ship = money(shipping)
  if (goods === null) return [null, false]
  return [goods.add(ship !== null ? ship : PyDecimal.of('0')), ship !== null]
}

export function webcake_shipping(details: any): PyDecimal | null {
  const normalized = details?.normalized
  if (isDict(normalized) && normalized.version !== undefined && pyTruthyScalar(normalized.version)) return money(normalized.shipping)
  return money(details?.shipping_fee)
}

function pyTruthyScalar(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (isDict(v)) return Object.keys(v).length > 0
  return true
}

interface RateRow { id: number; team_uuid: string; month: string; rate: string; version: number; updated_at: string; unit: string; usd_rate: string | null; rates: any }

/** str(value) of a rates JSON value. */
const rateStr = (v: unknown) => typeof v === 'string' ? v : pyScalarStr(v === null ? 'None' : v === true ? 'True' : v === false ? 'False' : v)

/** ADR-0108: each extra currency keeps the latest box set on or before the month (same carry-over as PHP). */
export function other_rates(rows: RateRow[], month: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const row of rows.filter(r => r.month <= month).sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))) {
    for (const [currency, value] of Object.entries(isDict(row.rates) ? row.rates : {})) found[currency] = rateStr(value)
  }
  return found
}

async function rateRows(team: string, unit: string): Promise<RateRow[]> {
  return (await currentDb().query<RateRow>(
    'SELECT * FROM crm_domain_salesexchangerate WHERE team_uuid = $1 AND unit = $2 ORDER BY id', [team, unit])).rows
}

const byMonthDesc = (a: RateRow, b: RateRow) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0)

/** rate_config(team, month, unit='') */
export async function rate_config(team: string, month: string, unit = ''): Promise<Record<string, any>> {
  team = String(team)
  unit = unit || ''
  const rows = await rateRows(team, unit)
  const whole_rows = unit ? await rateRows(team, '') : rows
  const row = rows.find(r => r.month === month) ?? null
  // User-confirmed 17/11/2026: the rate follows the box the CEO/accountant last set;
  // a new month keeps the latest earlier month's rate until someone changes it.
  const carried = row ? null : (rows.filter(r => r.month < month).sort(byMonthDesc)[0] ?? null)
  // User 20/11/2026: the unit's USD/VND box (Google costs). Its own carry-over; 26250 until first set.
  // ADR-0108: a unit without its own USD box uses the whole Team's, like the PhP/VND box below.
  let usd = rows.filter(r => r.month <= month && r.usd_rate !== null).sort(byMonthDesc)[0] ?? null
  if (usd === null && unit) usd = whole_rows.filter(r => r.month <= month && r.usd_rate !== null).sort(byMonthDesc)[0] ?? null
  const usd_part = {
    usd_rate: usd ? String(usd.usd_rate) : USD_DEFAULT, usd_default: usd === null,
    usd_carried_from: usd && usd.month !== month ? usd.month : null,
  }
  // ADR-0108: one table of every currency's rate to VND; a currency nobody set is absent (never guessed).
  const extra = { ...(unit ? other_rates(whole_rows, month) : {}), ...other_rates(rows, month) }
  if (unit && !row && !carried) {
    // User 20/11/2026: a unit (FB / GG) has its own box; until it is first set it shows the Team's.
    const whole = await rate_config(team, month)
    return {
      ...whole, version: 0, unit, ...usd_part,
      rates: { ...extra, VND: '1', PHP: whole.rate, USD: usd_part.usd_rate },
    }
  }
  const source = row ?? carried
  const php = source ? String(source.rate) : FX.rate
  return {
    ...FX, rate: php,
    version: row ? row.version : 0, month, unit: unit || '',
    carried_from: carried ? carried.month : null,
    // updated_at is UTC (USE_TZ); .date() keeps the UTC calendar day.
    checked_on: source ? utcDate(source.updated_at) : FX.checked_on, ...usd_part,
    rates: { ...extra, VND: '1', PHP: php, USD: usd_part.usd_rate },
  }
}

function utcDate(raw: string | Date): string {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10)
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(raw.trim())
  if (!m || !m[3] || m[3] === 'Z' || /^\+00(:?00)?$/.test(m[3])) return raw.slice(0, 10)
  let tz = m[3]
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  return new Date(Date.parse(`${m[1]}T${m[2].split('.')[0]}${tz}`)).toISOString().slice(0, 10)
}

/** `rate` is a rate_config() result (any currency) or, as before, the PHP/VND rate itself. */
export function vnd(amount: PyDecimal | null, currency: string, rate: any = null): PyDecimal | null {
  if (amount === null || amount === undefined) return null
  if (currency === 'VND') return amount
  if (isDict(rate) && !(rate instanceof PyDecimal)) {
    const table: Record<string, any> = 'rates' in rate ? rate.rates : rate
    const value = table?.[currency]
    return value !== null && value !== undefined && value !== '' ? amount.mul(PyDecimal.of(pyScalarStr(value))) : null
  }
  if (currency === 'PHP') return amount.mul(PyDecimal.of(rate !== null && rate !== undefined ? pyScalarStr(rate) : FX.rate))
  return null
}

export interface OrderMoney { native: PyDecimal | null; complete: boolean; converted: PyDecimal | null }

/**
 * 18/12/2026: one Webcake order's sales (goods + shipping, webcake_shipping) and its VND value at `rates[month]`,
 * exactly as sales_amount + vnd. Orders with the same price, shipping, currency and month are worked out once
 * (PyDecimal is immutable, so the cached result is shared).
 */
export function order_sales(rates: Record<string, any>): (row: { amount: unknown; currency: string; n_version: unknown; n_shipping: unknown; shipping_fee: unknown }, month: string) => OrderMoney {
  const seen = new Map<string, OrderMoney>()
  return (row, month) => {
    const key = JSON.stringify([month, row.currency, row.amount, row.n_version, row.n_shipping, row.shipping_fee])
    let hit = seen.get(key)
    if (!hit) {
      const shipping = webcake_shipping({ normalized: { version: row.n_version, shipping: row.n_shipping }, shipping_fee: row.shipping_fee })
      const [native, complete] = sales_amount(row.amount, shipping)
      hit = { native, complete, converted: vnd(native, row.currency, rates[month]) }
      seen.set(key, hit)
    }
    return hit
  }
}

/** ADR-0108: currencies the Team really uses (its ad accounts and its orders), so the rate box asks for each. */
export async function team_currencies(team: string): Promise<string[]> {
  const db = currentDb()
  const found = new Set<string>()
  for (const r of (await db.query<{ currency: string }>(
    `SELECT a.currency FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
     WHERE c.team_uuid = $1 AND a.available`, [team])).rows) found.add(r.currency)
  for (const r of (await db.query<{ currency: string }>(
    `SELECT a.currency FROM crm_domain_googleadsaccount a JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
     WHERE c.team_uuid = $1 AND NOT a.manager`, [team])).rows) found.add(r.currency)
  const since = new Date(now().getTime() - 62 * 86_400_000)
  for (const r of (await db.query<{ currency: unknown }>(
    `SELECT DISTINCT normalized -> 'currency' AS currency FROM crm_domain_webcakewebhookinbox
     WHERE team_uuid = $1 AND received_at >= $2`, [team, since.toISOString()])).rows) {
    if (typeof r.currency === 'string') found.add(r.currency)
  }
  const foreign = new Set<string>(FOREIGN as readonly string[])
  return [...found].filter(c => foreign.has(c)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
