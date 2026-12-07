// crm_domain/review_detail.py — 26/11/2026 (user: "làm thật theo mockup"): the short facts shown when a review row is opened.
// Read-only helpers over data the CRM already keeps: the Webcake order code, customer, what the form said, page,
// Ads code and click id. Nothing here changes an order or decides revenue.
import { currentDb } from '@mrerp/core'
import { PyValueError, parse_qs, urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { isDict, pyHead, pyLength, pyStrip, pyTail, pyTruthy } from '../../../core/src/extra/crm-sales-py.js'
import { pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { ads_code } from './webcake_attribution.js'
import { customer_data } from './webcake_customer.js'

export const ADS_KEYS = new Set(['radio_input_3', 'ads', 'marketer'])
export const CHOICE_KEYS = ['product_name', 'order_option'] as const

/** str(value) of a JSON scalar as Python prints it. */
function pyStrJson(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloatStr(v)
  if (typeof v === 'string') return v
  return JSON.stringify(v)
}
/** str(value or '') */
const strOr = (v: unknown) => (pyTruthy(v) ? pyStrJson(v) : '')

/** 0917716313 -> 0917•••313; short or empty numbers stay as they are. */
export function masked(phone: unknown): string {
  const digits = pyStrip(strOr(phone))
  return pyLength(digits) < 8 ? digits : `${pyHead(digits, 4)}•••${pyTail(digits, 3)}`
}

/** The ad click id of the landing link (fbclid / gclid), shortened; '' without one. */
export function click_id(location: unknown): string {
  let query: Record<string, string[]>
  try {
    query = parse_qs(urlsplit(strOr(location)).query)
  } catch (e) {
    if (e instanceof PyValueError) return ''
    throw e
  }
  for (const key of ['fbclid', 'gclid', 'gbraid', 'wbraid']) {
    const value = (query[key] ?? [''])[0]
    if (value) return pyLength(value) > 12 ? `${key} ${pyHead(value, 6)}…${pyTail(value, 3)}` : `${key} ${value}`
  }
  return ''
}

/** User 01/12/2026: the page the customer ordered on, as in "Đã ghi nhận" (marketing.landing_url). Only http(s). */
export function landing_link(location: unknown): string {
  const link = pyStrip(strOr(location))
  let parts
  try {
    parts = urlsplit(link)
  } catch (e) {
    if (e instanceof PyValueError) return ''
    throw e
  }
  return ['http', 'https'].includes(parts.scheme) && parts.netloc ? pyHead(link, 2000) : ''
}

/** What the customer picked on the form (product / package options), as written; '' when nothing. */
export function form_choice(payload: unknown): string {
  const fields = isDict(payload) ? payload.fields : null
  if (!isDict(fields)) return ''
  const radio = fields.radio
  const containers: Record<string, any>[] = [...(isDict(radio) ? [radio] : []), fields]
  const picked: string[] = []
  for (const container of containers) {
    const keys = [...CHOICE_KEYS.filter(k => k in container),
      ...Object.keys(container).filter(k => k.startsWith('radio_input_') && !ADS_KEYS.has(k)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))]
    for (const key of keys) {
      const value = container[key]
      if (typeof value === 'string' && pyStrip(value) && !picked.includes(pyStrip(value))) picked.push(pyStrip(value))
    }
  }
  return pyHead(picked.join(' / '), 300)
}

export function employee_codes(ctx: any): Record<string, any> {
  const own = 'performance_employees' in ctx ? ctx.performance_employees : ('employees' in ctx ? ctx.employees : [])
  const people = [...own, ...('former_employees' in ctx ? ctx.former_employees : [])]
  const out: Record<string, any> = {}
  for (const e of people) if (pyTruthy(e.uuid)) out[pyStrJson(e.uuid)] = 'code' in e ? e.code : ''
  return out
}

/** (amount, currency) the CRM read for the order: its normalized price, else the raw form total. */
export function money(row: any): [string | null, any] {
  const normalized = isDict(row.normalized) ? row.normalized : {}
  const amountValue = normalized.amount
  if (amountValue !== null && amountValue !== undefined && amountValue !== '') return [pyStrJson(amountValue), normalized.currency || '']
  const payload = pyTruthy(row.payload) ? row.payload : {}
  const total = payload.total_price
  return [total !== null && total !== undefined && total !== '' ? pyStrJson(total) : null, payload.currency || '']
}

/** One order in a line: code, time, page, Ads, phone, product, money. */
export function brief(row: any, codes: Record<string, any>, full_phone = false): Record<string, any> {
  const payload = pyTruthy(row.payload) ? row.payload : {}
  const customer = customer_data(payload)
  const [amount, currency] = money(row)
  const [form_code] = ads_code(payload)
  return {
    display_id: row.display_id, ordered_at: payload.inserted_at || '',
    // The form's Ads code first (what Ads staff see on Webcake), the ERP code only without one.
    page_name: payload.page_name || '', ads_code: form_code || (codes[pyStrJson(row.employee_uuid)] ?? ''),
    name: customer.full_name, phone: full_phone ? customer.phone_number : masked(customer.phone_number),
    product: row.product || (pyTruthy(row.normalized) ? row.normalized : {}).combo || form_choice(payload),
    amount, currency, state: row.state,
  }
}

/** Extra facts of an order waiting for review (the row already carries customer and address). */
export function receipt_facts(row: any, codes: Record<string, any>): Record<string, any> {
  const payload = pyTruthy(row.payload) ? row.payload : {}
  const [form_code] = ads_code(payload)
  return {
    page_name: payload.page_name || '', ads_code: form_code || (codes[pyStrJson(row.employee_uuid)] ?? ''),
    click: click_id(payload.location), choice: form_choice(payload),
    link: landing_link(payload.location),
  }
}

/** For an order dropped as a repeat: the order of the same group that was kept (counted), if any. */
export async function kept_order(row: any, codes: Record<string, any>): Promise<Record<string, any> | null> {
  if (!row.duplicate_group || row.state !== 'excluded' || !String(row.reason).includes('duplicate')) return null
  const kept = (await currentDb().query<any>(
    `SELECT * FROM crm_domain_webcakewebhookinbox WHERE duplicate_group = $1 AND state = 'accepted' AND NOT (uuid = $2)
     ORDER BY received_at, uuid LIMIT 1`, [row.duplicate_group, row.uuid])).rows[0]
  return kept ? brief(kept, codes, true) : null
}

/** Each skipped number gets the Team's received orders just before and just after it (masked phone). */
export async function gap_neighbors(gaps: any[], organizations: Iterable<string>, team: string, codes: Record<string, any>): Promise<void> {
  if (!gaps.length) return
  const numbers = gaps.map(g => pyIntStrict(g.display_id)).sort((a, b) => a - b)
  const lo = numbers[0], hi = numbers[numbers.length - 1]
  const window: string[] = []
  if (hi - lo <= 5000) for (let n = lo - 50; n < hi + 51; n++) window.push(String(n))
  const rows = (await currentDb().query<any>(
    'SELECT * FROM crm_domain_webcakewebhookinbox WHERE organization_id = ANY($1::text[]) AND team_uuid = $2 AND display_id = ANY($3::text[])',
    [[...organizations].map(String), team, window])).rows
  const best = new Map<number, any>()
  for (const r of rows) {
    const n = pyIntStrict(r.display_id)
    if (!best.has(n) || r.state === 'accepted') best.set(n, r)
  }
  const seen = [...best.keys()].sort((a, b) => a - b)
  const bisectLeft = (x: number) => { let i = 0; while (i < seen.length && seen[i] < x) i++; return i }
  const bisectRight = (x: number) => { let i = 0; while (i < seen.length && seen[i] <= x) i++; return i }
  for (const g of gaps) {
    const n = pyIntStrict(g.display_id)
    const i = bisectLeft(n)
    g.before = i > 0 ? brief(best.get(seen[i - 1]), codes) : null
    const j = bisectRight(n)
    g.after = j < seen.length ? brief(best.get(seen[j]), codes) : null
  }
}

/** int(str) (raises like Python on non-integers). */
function pyIntStrict(v: unknown): number {
  if (typeof v === 'number' && Number.isInteger(v)) return v
  const s = pyStrip(String(v))
  if (!/^[+-]?\d+(?:_\d+)*$/.test(s)) throw new Error(`invalid literal for int() with base 10: '${String(v)}'`)
  return Number(s.replace(/_/g, ''))
}
