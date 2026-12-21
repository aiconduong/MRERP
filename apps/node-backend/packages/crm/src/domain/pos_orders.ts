// crm_domain/pos_orders.py — ADR-0111: a Pancake POS order becomes the LadiPage delivery it came from, then follows
// ADR-0109 unchanged.
//
// What a POS landing order looks like (one real order read on 28/11/2026): the form lands in the internal note as
// `field: value` lines (address, the priced choice, the Ads code, `link` with utm/fbclid), the POS amount is 0 while
// the order is still "Đơn Landing", and Webcake orders carry Webcake form names (radio_input_N…). So:
// - every note line is read, no field name is hard-coded; the Leader maps Ads code / product / link names;
// - the price is read from the priced choice in the note (revenue counts when the order is created, OD-36);
// - Webcake orders are left out (they already reach CRM by Webcake);
// - the order number is fixed per (shop, POS system_id), so a re-read or an edited order is never a second order.
//
// Real EDU orders read on dev 28/11 differ from that sample: the page link is the order's own `link`, the note has
// no Ads code nor price, the Ads code starts `utm_source` (LINHTX - …, THAOPV-VIT-…), the products are the order
// items and the amount is the COD amount (`money_to_collect`, items at 0). So when the note has none of them:
// - Ads code = first word of utm_source (or utm_campaign when it is one word), A–Z/0–9 only; the receiving rules
//   still decide whether that code is a person of the Team;
// - product = the item names; price = the COD amount in the order currency.
//
// Datetimes are PyDateTime (wall clock + UTC offset) so isoformat() prints what Python prints.
// Functions that read the database (campaign codes, Team settings) are async; the text rules stay synchronous.
import { atomic, currentDb, now } from '@mrerp/core'
import { PyValueError, parse_qs, urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { addDays, fromIsoDate, monotonic, pyIsoUtc, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { type PyDateTime, pyDatetimeFromIso, pyIsoformat } from '../../../core/src/extra/crm-sales-py.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict, pyStr, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import * as ladipage from './ladipage.js'
import { create, get, save } from './models.js'

export const LINE = /^\s*([^:\n]{1,60}?)\s*:\s?([^\n]*)$/u
export const WEBCAKE_FIELD = /^(radio|text|select|checkbox|number|textarea)_input_\p{Nd}+$/iu
export const MAP_TARGETS = ['ads', 'product', 'link'] as const
export const MAX_FIELDS = 60
export const CODE = /^[A-ZĐ][A-ZĐ0-9]{2,15}$/ // Đ: Vietnamese codes such as ĐAIGG

const fullmatch = (re: RegExp, s: string) => re.test(s)
/** str.rstrip() */
const pyRstrip = (s: string) => s.replace(/[\t\n\x0b\x0c\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u, '')
/** str[:n] by code points */
const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')
/** `x or ''` then str() */
const strOr = (v: unknown) => (pyTruthy(v) ? pyStr(v) : '')
/** dict.get() on a value Python would call .get() on (AttributeError for anything but a dict). */
function dictOf(v: unknown): Record<string, any> {
  if (!pyTruthy(v)) return {}
  if (!isDict(v)) throw new TypeError(`'${Array.isArray(v) ? 'list' : typeof v}' object has no attribute 'get'`)
  return v
}

/** Ads code written at the start of utm_source (or as the whole utm_campaign); else the nickname the ad put there
 * (ADR-0127). '' when the link names nobody. */
export function utm_code(link: unknown): string {
  const query = parse_qs(urlsplit(strOr(link)).query)
  const source = pyStrip((query.utm_source ?? [''])[0])
  const first = source ? source.split(/[\s\-_|/]+/u)[0].toUpperCase() : ''
  if (fullmatch(CODE, first)) return first
  const campaign = pyStrip((query.utm_campaign ?? [''])[0]).toUpperCase()
  if (fullmatch(CODE, campaign)) return campaign
  return nickname(source)
}

export const NICKNAME = /^[\p{L}\p{N}][\p{L}\p{N}]{1,29}$/u

/** ADR-0127 (user 03/12/2026: "theo cả bảng biệt danh"): Thai and Malaysia ads write a nickname, not the Ads code,
 * at the start of utm_source ('187👘77', '🌀may', '4Dtu01', 'H1', '2113'). Its first word (emoji and signs dropped) is
 * read as the order's code: the order counts for the Team under "Nhân sự mới · 187" (ADR-0122) until the Leader
 * picks who the nickname is (the same picker), which moves those orders to that person. '' for one letter or none. */
export function nickname(source: unknown): string {
  const words = strOr(source).match(/[\p{L}\p{N}]+/gu) ?? []
  const first = words.length ? words[0]!.toUpperCase() : ''
  return fullmatch(NICKNAME, first) ? first : ''
}

export const NOT_A_CODE = new Set(['ADS', 'LAN', 'THAI', 'MKT', 'TEST', 'SALE', 'PAGE', 'SHOP', 'TEAM', 'LEADER', 'ADMIN', 'FFM'])

/** ADR-0130 (user 03/12/2026: "Làm đi", "không xóa setting hiện tại, coi như là thêm 1 lớp filter"): the Thai Sheet
 * gives each order to the POS order's marketer (the Ads person POS assigned), not to the link. Their POS names carry
 * the Ads code ('Nguyễn Tất Đạt TATDAT ADS GG THÁI LAN', 'BHANH -  FB ADS THÁI LAN'): the one upper-case word of
 * letters/digits that is not ADS/LAN… is the order's code. '' when there is none or two ('Hưng Minh', 'Adam Stepien'):
 * then the link rule decides, as before. */
export function marketer_code(order: Record<string, any>): string {
  const marketer = order.marketer
  const name = isDict(marketer) ? marketer.name : null
  const text = strOr(name)
  const words = new Set(text.split(/[\s\-_|/(),.:;]+/u).filter(w => fullmatch(CODE, w) && !NOT_A_CODE.has(w)))
  return words.size === 1 ? [...words][0] : ''
}

export const CAMPAIGN_DAYS = 62 // campaigns read in the last two months name the orders of this month
export const CAMPAIGN_TTL = 600
export const _campaigns = new Map<string, [number, Map<string, string>]>()

const campaignKey = (platform: string, id: string) => `${platform}|${id}`

/** ADR-0133: {('google'|'facebook', campaign_id): code} for the campaigns CRM read for this Team's own Ads
 * accounts. The code is how the campaign name starts ('VIETANH - …' -> 'VIETANH'), the rule Google and Facebook
 * cost already follow. Kept ten minutes per Team: one POS read is hundreds of orders.
 * Keys are "<platform>|<campaign_id>". */
export async function team_campaigns(team: unknown): Promise<Map<string, string>> {
  const { unknown_code } = await import('./google_cost.js')
  const t = strOr(team)
  const hit = _campaigns.get(t)
  if (hit && hit[0] > monotonic()) return hit[1]
  const since = addDays(zoneDate(now(), 'Asia/Ho_Chi_Minh'), -CAMPAIGN_DAYS)
  const found = new Map<string, string>()
  const db = currentDb()
  const google = (await db.query<{ campaign_id: string; name: string }>(
    `SELECT d.campaign_id, d.name FROM crm_domain_googleadscampaignday d
       JOIN crm_domain_googleadsaccount a ON a.uuid = d.account_id
       JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid::text = $1 AND d.date >= $2 ORDER BY d.date`, [t, since])).rows
  const facebook = (await db.query<{ campaign_id: string; name: string }>(
    `SELECT d.campaign_id, d.name FROM crm_domain_campaignday d
       JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
       JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id
       JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid::text = $1 AND d.date >= $2 ORDER BY d.date`, [t, since])).rows
  const rows: [string, { campaign_id: string; name: string }][] = [
    ...google.map(r => ['google', r] as [string, typeof r]), ...facebook.map(r => ['facebook', r] as [string, typeof r])]
  for (const [platform, { campaign_id, name }] of rows) { // newest name last: a renamed campaign follows its new name
    const code = String(await unknown_code(name)).toUpperCase()
    if (fullmatch(CODE, code) && !NOT_A_CODE.has(code)) found.set(campaignKey(platform, String(campaign_id)), code)
    else found.delete(campaignKey(platform, String(campaign_id)))
  }
  _campaigns.set(t, [monotonic() + CAMPAIGN_TTL, found])
  return found
}

/** ADR-0133 (user 04/12/2026: "Duyệt, cả đơn đã tính"): the Ads code of the campaign the order's link came from,
 * when that campaign is one of the Team's own Google (gad_campaignid) or Facebook (campaign id in utm_campaign,
 * campaign_id, utm_id; or the ad in utm_content, through the ad cache) campaigns. '' when the link names no such
 * campaign, two campaigns, or the Team is not known: then the marketer and link rules decide as before. */
export async function campaign_code(team: unknown, link: unknown): Promise<string> {
  if (!pyTruthy(team)) return ''
  let query: Record<string, string[]>
  try {
    query = parse_qs(urlsplit(strOr(link)).query, { max_num_fields: 100 })
  } catch (e) {
    if (e instanceof PyValueError) return ''
    throw e
  }
  const digits = (keys: string[]) => {
    const out = new Set<string>()
    for (const k of keys) for (const v of query[k] ?? []) if (/^\p{Nd}{1,40}$/u.test(pyStrip(v))) out.add(pyStrip(v))
    return out
  }
  const campaigns = await team_campaigns(team)
  const codes = new Set<string | undefined>([...digits(['gad_campaignid'])].map(c => campaigns.get(campaignKey('google', c))))
  const facebook = digits(['campaign_id', 'utm_id', 'utm_campaign'])
  if (!facebook.size) {
    for (const ad of digits(['ad_id', 'utm_content'])) {
      const row = (await currentDb().query<{ evidence: any }>(
        'SELECT evidence FROM crm_domain_webcakeadsidentity WHERE key = $1 ORDER BY key LIMIT 1', ['ad:' + ad])).rows[0]
      const cached = row && pyTruthy(row.evidence) ? row.evidence : {}
      if (isDict(cached) && typeof cached.campaign_id === 'string') facebook.add(cached.campaign_id)
    }
  }
  for (const c of facebook) codes.add(campaigns.get(campaignKey('facebook', c)))
  codes.delete(undefined)
  return codes.size === 1 ? [...codes][0]! : ''
}

export function item_names(order: Record<string, any>): string[] {
  const names: string[] = []
  const items = Array.isArray(order.items) ? order.items : [] // a dict or text has no dict items either
  for (const item of items) {
    if (isDict(item)) {
      const variation = dictOf(item.variation_info).name
      const name = pyTruthy(variation) ? variation : item.name
      if (pyTruthy(name) && pyStrip(pyStr(name))) names.push(head(pyStrip(pyStr(name)), 120))
    }
  }
  return names
}

// 03/12/2026 (user: "Sửa và tính lại"): Pancake POS gives the money of THB and MYR shops in 1/100. Checked order by
// order against the Thai and Malaysia accounting Sheets: ฿1099 came as 109900, ฿470 as 47000, RM55 as 5500. PHP shops
// (Trend) give whole pesos (₱660 as 660). Another currency is read as it comes until a Sheet shows otherwise.
export const MINOR_UNITS: Record<string, number> = { THB: 100, MYR: 100 }

/** Decimal / int for an exact division by a power of ten (CPython keeps the ideal exponent). */
function divideExact(value: PyDecimal, scale: number): PyDecimal {
  const zeros = String(scale).length - 1 // 100 -> 2
  let coef = value.coef, exp = value.exp - zeros
  while (exp < value.exp && coef !== 0n && coef % 10n === 0n) { coef /= 10n; exp += 1 }
  if (coef === 0n) exp = value.exp
  return new PyDecimal(value.sign, coef, exp)
}

/** The POS amount in whole units of the order currency. PHP and unknown currencies are returned unchanged, so the
 * priced text of an order already counted stays byte for byte the same on a re-read. */
export function whole_units(value: number | PyDecimal | null, currency: string): number | PyDecimal | null {
  const scale = MINOR_UNITS[currency]
  if (value === null || value === undefined || !scale) return value
  const result = divideExact(PyDecimal.of(value as any), scale)
  if (result.exp >= 0) return result // result == result.to_integral(): to_integral() keeps it as is
  const unit = 10n ** BigInt(-result.exp)
  if (result.coef % unit === 0n) return new PyDecimal(result.sign, result.coef / unit, 0) // to_integral()
  let coef = result.coef, exp = result.exp // normalize()
  while (coef % 10n === 0n) { coef /= 10n; exp += 1 }
  return new PyDecimal(result.sign, coef, exp)
}

export function order_amount(order: Record<string, any>): number | null {
  for (const key of ['money_to_collect', 'total_price_after_sub_discount', 'cod']) {
    const value = order[key]
    if (typeof value === 'number' && value > 0) return value
  }
  return null
}

/** format(x, 'g') for a Python int/float (6 significant digits, trailing zeros dropped). */
function formatFloatG(x: number): string {
  if (x === 0) return '0'
  const [m, e] = x.toExponential(5).split('e')
  const exp = Number(e)
  if (exp >= -4 && exp < 6) {
    let s = x.toFixed(5 - exp)
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '')
    return s
  }
  const mant = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m
  return `${mant}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`
}

/** format(Decimal, 'g') with no precision. */
function formatDecimalG(d: PyDecimal): string {
  const digits = d.digits
  const left = d.exp + digits.length
  const dot = d.exp <= 0 && left > -6 ? left : 1
  let intpart: string, fracpart: string
  if (dot < 0) { intpart = '0'; fracpart = '0'.repeat(-dot) + digits }
  else if (dot > digits.length) { intpart = digits + '0'.repeat(dot - digits.length); fracpart = '' }
  else { intpart = digits.slice(0, dot) || '0'; fracpart = digits.slice(dot) }
  const exp = left - dot
  let out = (d.sign ? '-' : '') + intpart + (fracpart ? '.' + fracpart : '')
  if (exp !== 0) out += `e${exp < 0 ? '-' : '+'}${Math.abs(exp)}`
  return out
}

const formatG = (v: number | PyDecimal) => (v instanceof PyDecimal ? formatDecimalG(v) : formatFloatG(v))

export function note_text(order: Record<string, any>): string {
  const note = order.note
  return typeof note === 'string' ? note : ''
}

/** Every `field: value` line of a POS note, in order. A line that is not `field:` continues the previous value
 * (POS wraps long links). A trailing comma (POS joins fields with ',') is dropped. */
export function note_fields(text: unknown): Record<string, string> {
  const fields = new Map<string, string>()
  let last: string | null = null
  for (const raw of strOr(text).replaceAll('\r', '').split('\n')) {
    const line = pyStrip(raw)
    if (!line) continue
    const match = LINE.exec(line)
    if (match && !match[2].startsWith('//')) { // 'https://…' is a value, not a field
      last = pyStrip(match[1])
      if (fields.size >= MAX_FIELDS && !fields.has(last)) {
        last = null
        continue
      }
      fields.set(last, pyStrip(match[2]))
    } else if (last) {
      fields.set(last, fields.get(last)! + line)
    }
  }
  const out: Record<string, string> = {}
  for (const [k, v] of fields) out[k] = v.endsWith(',') ? pyRstrip(v.slice(0, -1)) : v
  return out
}

/** ADR-0138 (user 04/12/2026, "CRM đọc từ POS"): a Team that turned off "only LadiPage" (no Webcake webhook, e.g.
 * Malaysia) also counts the orders Webcake made in POS. Every other Team leaves them to the Webcake webhook. */
export async function takes_webcake(team: unknown): Promise<boolean> {
  if (!pyTruthy(team)) return false
  const r = await currentDb().query(
    'SELECT 1 FROM crm_domain_posconnection WHERE team_uuid = $1 AND NOT only_ladipage LIMIT 1', [String(team)])
  return r.rows.length > 0
}

/** A Webcake preview page (https://www.webcake.me/preview/<page uuid>), whatever source POS names for the order. */
function preview_page(link: unknown): string | null {
  return /^https:\/\/www\.webcake\.me\/preview\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?(?:[?#]|$)/i.exec(pyStrip(strOr(link)))?.[1].toLowerCase() ?? null
}

export function is_webcake(order: Record<string, any>, fields: Record<string, string>): boolean {
  if (preview_page(pyTruthy(fields.link) ? fields.link : order.link)) return true
  const source = ['order_sources_name', 'order_sources', 'account_name'].map(k => strOr(order[k])).join(' ').toLowerCase()
  return source.includes('webcake') || Object.keys(fields).some(k => WEBCAKE_FIELD.test(k))
}

/** POS times are UTC ISO without a zone (Open API introduction). */
export function created_at(order: Record<string, any>): PyDateTime | null {
  const text = pyStrip(strOr(order.inserted_at))
  const moment = pyDatetimeFromIso(text.replaceAll('Z', '+00:00'))
  if (moment === null) return null
  if (moment.offset === null) moment.offset = 0
  return moment
}

type Order = Record<string, any>
type FieldMap = Record<string, any> | null | undefined

/** [LadiPage-shaped delivery dict, null] or [null, reason]. Nothing is sent anywhere. */
export async function to_delivery(order: Order, shop_id: unknown, field_map: FieldMap = null, team: unknown = null): Promise<[Record<string, any>, null] | [null, string]> {
  const system_id = strOr(pyTruthy(order.system_id) ? order.system_id : order.id)
  if (!/^\p{Nd}{1,30}$/u.test(system_id)) return [null, 'pos_invalid_order']
  let fields: Record<string, string> = note_fields(note_text(order))
  const webcake = is_webcake(order, fields)
  if (webcake) {
    if (!(await takes_webcake(team))) return [null, 'pos_webcake_order']
    // ADR-0138: the bare Webcake form fields (radio_input_N) are not a price nor an Ads code; the COD amount prices it.
    fields = Object.fromEntries(Object.entries(fields).filter(([k]) => !WEBCAKE_FIELD.test(k)))
  }
  for (const [target, source] of Object.entries(pyTruthy(field_map) ? field_map! : {})) {
    if ((MAP_TARGETS as readonly string[]).includes(target) && typeof source === 'string'
        && Object.prototype.hasOwnProperty.call(fields, source) && fields[source] !== '') {
      fields[target] = fields[source]
    }
  }
  const link: unknown = pyTruthy(fields.link) ? fields.link : order.link
  if (!Object.prototype.hasOwnProperty.call(fields, 'ads')) { // a form Ads field left empty stays empty (not revenue)
    // the Team's own campaign in the link (ADR-0133), else the POS marketer (ADR-0130), else the link
    const code = (await campaign_code(team, link)) || marketer_code(order) || utm_code(link)
    if (code) fields.ads = code
  }
  const names = item_names(order)
  if (!pyTruthy(fields.product) && names.length) fields.product = names[0]
  // ADR-0138: a Webcake note carries the page link, whose query ("?fbclid=12…") is not a priced choice. LadiPage
  // orders keep the old rule so an order already counted reads back byte for byte the same.
  const priced = Object.entries(fields).some(([k, v]) => !(webcake && (k.toLowerCase() === 'link' || v.includes('://')))
    && typeof v === 'string' && /=[\s]*\p{Nd}/u.test(v))
  const currency = strOr(order.order_currency).toUpperCase()
  const amount = whole_units(order_amount(order), currency)
  const amountTruthy = amount !== null && (amount instanceof PyDecimal ? !amount.isZero() : amount !== 0)
  if (!priced && amountTruthy && /^[A-Z]{3}$/.test(currency)) {
    // Worded like the EDU priced choices ('Buy 2 "A" "B" = 1299 PHP + Free Shipping') so every Team price rule
    // (books_php_v1 included) reads it. The COD amount is what the customer pays: nothing is added for shipping.
    const tq = order.total_quantity
    const quantity = tq === true ? 'True' : typeof tq === 'number' && Number.isInteger(tq) && tq > 0 ? String(tq) : String(Math.max(names.length, 1))
    const titles = names.map(n => '"' + n.replaceAll('"', "'") + '"').join(' ') || '"POS"'
    fields.goi = `Buy ${quantity} ${titles} = ${formatG(amount!)} ${currency} + Free Shipping`
  }
  const moment = created_at(order)
  if (!pyTruthy(link)) return [null, 'pos_missing_link']
  if (moment === null) return [null, 'pos_invalid_order']
  const data: Record<string, any> = {}
  for (const [k, v] of Object.entries(fields)) if (!['link', 'message_time', 'ladi_form_id'].includes(k.toLowerCase())) data[k] = v
  Object.assign(data, { link: pyStrip(pyStr(link)), message_time: pyIsoformat(moment), ladi_form_id: `pos-${pyStr(shop_id)}` })
  const phone = pyTruthy(order.bill_phone_number) ? order.bill_phone_number : dictOf(order.shipping_address).phone_number
  const name = pyTruthy(order.bill_full_name) ? order.bill_full_name : dictOf(order.shipping_address).full_name
  if (pyTruthy(phone)) data.phone = pyStr(phone)
  if (pyTruthy(name)) data.name = pyStr(name)
  // The POS delivery address (user 08/12), unless the form note already wrote one.
  if (!Object.keys(data).some(k => ['address', 'dia_chi'].includes(k.toLowerCase()) && pyTruthy(data[k]))) {
    const shipping = dictOf(order.shipping_address)
    const address = pyTruthy(shipping.full_address) ? shipping.full_address : shipping.address
    if (typeof address === 'string' && address.trim()) data.address = address.trim()
  }
  return [data, null]
}

// ADR-0134 (user 04/12/2026): POS status 6 is "Đã hủy". Only CRM's own POS reader may send this status (webcake_webhook).
export const CANCELED = 'pos_canceled'
export const CANCELED_STATUS = 6

/** [Webcake-shaped payload ready for the receiving path, null] or [null, reason]. */
export async function to_payload(order: Order, shop_id: unknown, field_map: FieldMap = null, team: unknown = null): Promise<[Record<string, any>, null] | [null, string]> {
  const [data, reason] = await to_delivery(order, shop_id, field_map, team)
  if (reason) return [null, reason]
  const [payload, error] = ladipage.to_webcake(data)
  if (error) return [null, error]
  // The page's own uuid, as the Webcake webhook sends it: any other page_id is refused (conflicting_page_identity),
  // and one refused order stopped the Malaysia and Trend Ads shops from 15/12 to 18/12/2026.
  const page = preview_page(payload!.location)
  if (page) payload!.page_id = page
  payload!.display_id = ladipage.order_number('pos', pyStr(shop_id), pyStr(pyTruthy(order.system_id) ? order.system_id : order.id), '')
  if (typeof order.status === 'number' && Number.isInteger(order.status) && order.status === CANCELED_STATUS) payload!.status = CANCELED
  return [payload!, null]
}

export function masked(phone: unknown): string {
  const digits = strOr(phone).replace(/\P{Nd}/gu, '')
  const cps = Array.from(digits)
  return cps.length >= 7 ? cps.slice(0, 4).join('') + '•••' + cps.slice(-3).join('') : ''
}

/** What the Leader checks before revenue counts. Never the customer name; the phone is masked. */
export async function preview_row(order: Order, shop_id: unknown, field_map: FieldMap = null, team: unknown = null): Promise<Record<string, any>> {
  const [payload, reason] = await to_payload(order, shop_id, field_map, team)
  const moment = created_at(order)
  const row: Record<string, any> = { shop_id: pyStr(shop_id), order: strOr(order.id), time: moment ? pyIsoformat(moment) : '', reason: reason || '' }
  if (payload === null) return row
  const { ads_code } = await import('./webcake_attribution.js')
  const { parse_combo, selected_fields } = await import('./webcake_form_mapping.js')
  const [code] = (await ads_code(payload)) as any
  let priced: Record<string, any> | null = null
  for (const [, value] of selected_fields(payload)) {
    const parsed: any = typeof value === 'string' && value.includes('=') ? parse_combo(value) : null
    if (pyTruthy(parsed) && parsed.amount !== null && parsed.amount !== undefined) {
      priced = parsed
      break
    }
  }
  const [key] = ladipage.page_key(payload.location)
  let ad_ref: boolean
  try { // the Facebook ad/campaign in the link: the reviewer is shown the person it points to (ADR-0098)
    const { ids } = await import('./webcake_order_attribution.js')
    ad_ref = pyTruthy(await ids(payload))
  } catch {
    ad_ref = false
  }
  const p = priced ?? {}
  Object.assign(row, {
    page: key || '', ads: code || '', ad_ref,
    product: (pyTruthy(p.combo) ? p.combo : pyTruthy(payload.product) ? payload.product : '') || '',
    amount: priced ? pyStr(priced.amount) : '',
    currency: (pyTruthy(p.currency) ? p.currency : pyTruthy(payload.currency) ? payload.currency : '') || '',
    phone: masked(payload.phone_number),
  })
  return row
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

/** The Team key's receiving configuration, exactly what the receiving URL builds for a LadiPage delivery. */
export async function team_config(team: unknown): Promise<Record<string, any> | null> {
  const { require_active } = await import('./webcake_configuration_state.js')
  const { config } = await import('./webcake_test.js')
  const c: Record<string, any> = await config()
  if (!(pyTruthy(dictOf(c.report_webhook ?? {}).enabled) && c.dynamic_webhook_connections === true)) return null
  // The Team key is either the shared Team transport (pilot) or the Team's own connection without a person.
  const pilots = ((c.shared_ads_pilots ?? []) as any[]).filter(p => p.enabled === true && pyStr(p.team_uuid) === pyStr(team))
  const db = currentDb()
  if (pilots.length === 1) {
    const anchorId = pilots[0].anchor_connection
    let anchor: any = null
    if (anchorId !== null && anchorId !== undefined) {
      if (!UUID_RE.test(pyStr(anchorId))) throw new PyValueError(`“${pyStr(anchorId)}” is not a valid UUID.`)
      anchor = (await db.query('SELECT * FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 ORDER BY uuid LIMIT 1', [pyStr(anchorId)])).rows[0] ?? null
    }
    if (anchor) {
      require_active(anchor, 'team')
      return { ...c, _shared_ads_pilot: pilots[0] }
    }
  }
  const connection = (await db.query(
    `SELECT * FROM crm_domain_webcakeemployeeconnection
      WHERE team_uuid = $1 AND employee_uuid IS NULL AND enabled ORDER BY uuid LIMIT 1`, [String(team)])).rows[0]
  if (!connection) return null
  require_active(connection, 'team')
  return { ...c, _connection_id: String(connection.uuid) }
}

/** The moment the Team's CRM report starts (its receiving key's binding). Earlier days are the accounting Sheet's
 * (Team -> Webcake cutover), so a POS read-back never adds orders before it. */
export async function team_start(config: Record<string, any>): Promise<PyDateTime | null> {
  const pilot = config._shared_ads_pilot
  if (pyTruthy(pilot)) { // the shared Team key: each person's report starts on the pilot's day (webcake_shared_ads)
    const day = fromIsoDate(pyStr(pilot.new_employee_report_from))
    if (day === null) return null
    const parsed = pyDatetimeFromIso(`${day}T00:00:00`)
    if (parsed === null) return null
    parsed.offset = 7 * 60 // datetime.combine(..., time.min, ZONE): Asia/Ho_Chi_Minh
    return parsed
  }
  let connection: any = null
  if (pyTruthy(config._connection_id)) {
    connection = (await currentDb().query('SELECT policy FROM crm_domain_webcakeemployeeconnection WHERE uuid = $1 ORDER BY uuid LIMIT 1',
      [String(config._connection_id)])).rows[0] ?? null
  }
  const policy = connection ? dictOf(connection.policy) : {}
  const start = connection ? dictOf(policy.report_binding).new_orders_from : null
  if (!pyTruthy(start)) return null
  return pyDatetimeFromIso(String(start)) // Django parse_datetime: None when the text is not a datetime
}

/** Write the order through the same path as a LadiPage delivery (pages, Ads code, repeats, blacklist, price). */
export async function ingest(config: Record<string, any>, payload: Record<string, any>, shop_id: unknown): Promise<unknown> {
  const { receive } = await import('./webcake_webhook.js')
  // pos_source: the newest POS version of an order not counted yet replaces the older one (02/12/2026).
  const trace = head(`pos-${pyStr(shop_id)}`, 64)
  const request = { headers: { 'X-Request-ID': trace, 'x-request-id': trace }, data: payload, pos_source: true }
  return (receive as any)(request, config, payload)
}

/** One-off (02/12/2026): POS orders held at content_conflict before the fix take their newest POS version and are
 * checked again. Orders with counted money or a reviewer's decision are left alone. Returns how many. */
export async function requeue_conflicts(actor: string | null = null): Promise<number> {
  const { digest } = await import('./webcake_webhook.js')
  let done = 0
  const pks = (await currentDb().query<{ uuid: string }>(
    `SELECT uuid FROM crm_domain_webcakewebhookinbox
      WHERE reason = 'content_conflict' AND last_trace_id LIKE 'pos-%' AND NOT state = 'accepted'`)).rows.map(r => r.uuid)
  for (const pk of pks) {
    await atomic(async () => {
      const row = await get('WebcakeWebhookInbox', { uuid: pk }, { forUpdate: true })
      if (!row) throw new Error('WebcakeWebhookInbox matching query does not exist.')
      if (row.state === 'accepted' || row.review_decision || row.reason !== 'content_conflict') return
      const newest = (await currentDb().query(
        'SELECT payload FROM crm_domain_webcakedeliveryevidence WHERE receipt_id = $1 ORDER BY received_at DESC, id DESC LIMIT 1', [pk])).rows[0]
      if (!newest) return
      const before = { payload_hash: row.payload_hash, state: row.state, reason: row.reason }
      row.payload = newest.payload
      row.payload_hash = await digest(newest.payload)
      row.state = 'pending'
      row.reason = 'received'
      row.next_attempt_at = pyIsoUtc(now())
      await save('WebcakeWebhookInbox', row, { update_fields: ['payload', 'payload_hash', 'state', 'reason', 'next_attempt_at'] })
      await create('Audit', {
        actor_uuid: actor || row.employee_uuid || row.team_uuid, action: 'webcake_webhook.pos_requeued',
        kind: 'webcake', object_uuid: row.uuid, before, after: { payload_hash: row.payload_hash },
      })
      done += 1
    })
  }
  return done
}
