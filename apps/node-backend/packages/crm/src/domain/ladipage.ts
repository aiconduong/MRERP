// crm_domain/ladipage.py — ADR-0109 (user 26/11: Teams use both Webcake and LadiPage): a LadiPage form delivery
// becomes a Webcake-shaped order on the SAME receiving URL and the SAME Team key, then follows every Webcake rule
// (Ads code, repeats, blacklist, price, rate). Nothing in the gateway, buffer or Caddy changes.
//
// LadiPage "Lưu data về API" POSTs the form fields under the names the Leader maps, plus system fields: link,
// message_time, ladi_form_id, IP, utm_*, variant_url, fbc, fbq, user-agent, event_id, is_verified, otp_code,
// status_send. It has no order number and no page id, so:
// - order number: a stable 19-digit number from (ladi_form_id, page, phone, message_time). A resend of the same
//   submission gets the same number (no double count). 19 digits keep it outside Webcake's number-gap check,
//   which reads 1-18 digit numbers only (webcake_rejections.order_gaps);
// - page: a stable UUID from the page's host + path (query and fragment dropped, so UTM links are one page);
// - order time: message_time, else the time CRM received it.
// Customer facts (name, phone, address, note, IP, tracking) are never read as an Ads code.
//
// Datetimes are PyDateTime (wall clock + UTC offset) so isoformat() keeps the offset Python would print.
import { createHash } from 'node:crypto'
import { now } from '@mrerp/core'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { type PyDateTime, pyAstimezone, pyDatetimeFromIso, pyIsoformat, pyLocalize } from '../../../core/src/extra/crm-sales-py.js'
import { RE_D, RE_S, isDict, pyStr, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { ascii_digits } from './combo_price_v1.js'
import { parse_combo } from './webcake_form_mapping.js'

export const SOURCE = 'ladipage'
export const LOCAL = 'Asia/Ho_Chi_Minh'
export const SYSTEM = new Set(['link', 'message_time', 'ladi_form_id', 'ip', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term',
  'utm_content', 'variant_url', 'fbc', 'fbq', 'fbp', 'user-agent', 'user_agent', 'event_id', 'is_verified',
  'otp_code', 'status_send', 'form_config_id', 'url_page'])
export const NAME_KEYS = ['full_name', 'name', 'ho_ten', 'hoten', 'fullname'] as const
export const PHONE_KEYS = ['phone_number', 'phone', 'so_dien_thoai', 'sdt', 'mobile'] as const
export const CUSTOMER = new Set<string>(['email', 'address', 'dia_chi', 'note', 'ghi_chu', 'message', 'province', 'district', 'ward', 'city',
  'country', 'zip', ...NAME_KEYS, ...PHONE_KEYS])
export const PASSTHROUGH: Record<string, string> = {
  currency: 'currency', total_price: 'total_price', total: 'total_price',
  shipping_fee: 'shipping_fee', page_name: 'page_name', product: 'product',
}
export const FORMATS = ['%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S', '%d/%m/%Y %H:%M:%S', '%d/%m/%Y %H:%M', '%d-%m-%Y %H:%M:%S',
  '%Y/%m/%d %H:%M:%S', '%H:%M:%S %d/%m/%Y', '%H:%M %d/%m/%Y'] as const

/** `x not in (None, '')` */
const blank = (v: unknown) => v === null || v === undefined || v === ''

/** A LadiPage delivery: LadiPage's own system fields and no Webcake order number. */
export function is_ladipage(data: unknown): boolean {
  if (!isDict(data) || !blank(data.display_id)) return false
  const keys = new Set(Object.keys(data).map(k => String(k).toLowerCase()))
  return keys.has('ladi_form_id') || (keys.has('link') && keys.has('message_time'))
}

/** form-urlencoded (QueryDict) or JSON -> plain dict of str/number; lists become 'a, b'. */
export function flat(data: any): Record<string, any> {
  if (data && typeof data.lists === 'function') {
    const plain: Record<string, any> = {}
    for (const [k, v] of data.lists() as Iterable<[string, any[]]>) plain[k] = v.length === 1 ? v[0] : v
    data = plain
  }
  const result: Record<string, any> = {}
  for (const [key, raw] of Object.entries(data ?? {})) {
    let value: any = raw
    if (Array.isArray(value)) {
      value = value.filter(v => !blank(v)).map(v => pyStr(v)).join(', ')
    } else if (isDict(value)) {
      continue // LadiPage sends flat fields; a nested object is not a form field
    }
    result[String(key)] = value
  }
  return result
}

export function page_key(link: unknown): [string | null, string | null] {
  const parts = urlsplit(pyStrip(pyTruthy(link) ? pyStr(link) : ''))
  if (!['http', 'https'].includes(parts.scheme) || !parts.netloc) return [null, null]
  const host = parts.netloc.toLowerCase().split('@').at(-1)!
  const path = (parts.path || '/').replace(/\/+/g, '/').replace(/\/+$/, '') || '/'
  return [`${host}${path}`, `https://${host}${path}`]
}

/** A datetime.datetime value (aware unless offset is null). */
export type DateTimeValue = PyDateTime

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** A Date (timezone.now()) as an aware UTC datetime. */
export function fromDate(d: Date): PyDateTime {
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), us: d.getUTCMilliseconds() * 1000, offset: 0 }
}

/** The instant of an aware datetime, in microseconds since the epoch. */
export function instantUs(dt: PyDateTime): bigint {
  const ms = Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s) - (dt.offset ?? 0) * 60_000
  return BigInt(ms) * 1000n + BigInt(dt.us)
}

const toDt = (v: Date | PyDateTime): PyDateTime => v instanceof Date ? fromDate(v) : v

function validDate(y: number, m: number, d: number): boolean {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

// time.strptime directive patterns (CPython _strptime), compiled case-insensitive; a space matches \s+.
const DIRECTIVE: Record<string, string> = {
  Y: `(?<Y>${RE_D}${RE_D}${RE_D}${RE_D})`,
  m: `(?<m>1[0-2]|0[1-9]|[1-9])`,
  d: `(?<d>3[01]|[12]${RE_D}|0[1-9]|[1-9]| [1-9])`,
  H: `(?<H>2[0-3]|[0-1]${RE_D}|${RE_D})`,
  M: `(?<M>[0-5]${RE_D}|${RE_D})`,
  S: `(?<S>6[0-1]|[0-5]${RE_D}|${RE_D})`,
}
const STRPTIME = new Map(FORMATS.map(f => [f, new RegExp('^' + f.replace(/%([YmdHMS])|( )|([^%\s])/g, (_, dir, sp, lit) =>
  dir ? DIRECTIVE[dir] : sp ? `${RE_S}+` : lit.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) + '$', 'iu')]))

/** datetime.strptime(text, fmt) for the FORMATS above; null on ValueError. */
export function strptime(text: string, fmt: string): PyDateTime | null {
  const m = STRPTIME.get(fmt as any)?.exec(text)
  if (!m) return null
  const g = m.groups!
  const num = (s: string | undefined, dflt: number) => s === undefined ? dflt : Number(ascii_digits(s.trim()))
  const y = num(g.Y, 1900), mo = num(g.m, 1), d = num(g.d, 1), h = num(g.H, 0), mi = num(g.M, 0), s = num(g.S, 0)
  if (!validDate(y, mo, d) || s > 59) return null
  return { y, mo, d, h, mi, s, us: 0, offset: null }
}

const EPOCH_DIGITS = new RegExp(`^${RE_D}{10}(?:${RE_D}{3})?$`, 'u')

/** order_time(value, received=None) -> [moment, read from the form] */
export function order_time(value: unknown, received: Date | PyDateTime | null = null): [PyDateTime, boolean] {
  const recv = toDt(received ?? now())
  const text = pyStrip(pyTruthy(value) ? pyStr(value) : '')
  if (!text) return [recv, false]
  if (EPOCH_DIGITS.test(text)) {
    const digits = ascii_digits(text)
    const n = BigInt(digits)
    const us = digits.length === 13 ? n * 1000n : n * 1_000_000n
    const ms = Number(us / 1000n)
    const utc = fromDate(new Date(ms))
    utc.us = Number(us % 1_000_000n)
    return [pyAstimezone(utc, LOCAL), true]
  }
  let parsed: PyDateTime | null = pyDatetimeFromIso(text.replaceAll('Z', '+00:00'))
  if (parsed === null) {
    for (const fmt of FORMATS) {
      parsed = strptime(text, fmt)
      if (parsed) break
    }
  }
  if (parsed === null) return [recv, false]
  if (parsed.offset === null) parsed = pyLocalize(parsed, LOCAL) // LadiPage shows Vietnam time
  // A clock far in the future is not trusted (the webhook rejects > 5 minutes ahead).
  if (instantUs(parsed) > instantUs(recv) + 5n * 60_000_000n) return [recv, false]
  return [parsed, true]
}

export function order_number(form_id: unknown, key: unknown, phone: unknown, moment_text: unknown): string {
  const digits = (pyTruthy(phone) ? pyStr(phone) : '').replace(new RegExp(`[^${RE_D.slice(0)}]`, 'gu'), '')
  const raw = `${pyStr(form_id)}|${pyStr(key)}|${digits}|${pyStr(moment_text)}`
  const value = BigInt('0x' + createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 15)) % 10n ** 18n
  return '9' + value.toString().padStart(18, '0') // 19 digits: never a Webcake number
}

/** The one currency the priced choices name (RM59, 599 PHP…); '' when none or several. */
export function guess_currency(values: Iterable<unknown>): string {
  const found = new Set<string>()
  for (const value of values) {
    if (typeof value === 'string' && value.includes('=')) {
      const parsed = parse_combo(value)
      if (parsed && pyTruthy(parsed.currency)) found.add(parsed.currency)
    }
  }
  return found.size === 1 ? [...found][0] : ''
}

/** str[:n] by code points */
const head = (s: string, n: number) => Array.from(s).slice(0, n).join('')

/** uuid.uuid5(uuid.NAMESPACE_URL, name) */
export function uuid5_url(name: string): string {
  const ns = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex')
  const h = createHash('sha1').update(ns).update(name, 'utf8').digest().subarray(0, 16)
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

/** datetime.strftime('%Y-%m-%dT%H:%M') */
const minuteStamp = (dt: PyDateTime) => `${pad(dt.y, 4)}-${pad(dt.mo)}-${pad(dt.d)}T${pad(dt.h)}:${pad(dt.mi)}`

/** LadiPage delivery -> [Webcake-shaped payload, null] or [null, error code]. */
export function to_webcake(input: any, received: Date | PyDateTime | null = null): [Record<string, any>, null] | [null, string] {
  const data = flat(input)
  const lower: Record<string, string> = {}
  for (const k of Object.keys(data)) lower[k.toLowerCase()] = k
  const has = (n: string) => Object.prototype.hasOwnProperty.call(lower, n)
  const get = (...names: readonly string[]): any => {
    for (const n of names) if (has(n) && !blank(data[lower[n]])) return data[lower[n]]
    return null
  }
  const [key, location] = page_key(get('link', 'url_page'))
  if (!key) return [null, 'ladipage_missing_link']
  let full_link = pyStrip(pyStr(get('link', 'url_page')))
  if (!full_link.startsWith('https://')) {
    const query = urlsplit(full_link).query
    full_link = location! + (query ? '?' + query : '')
  }
  const raw_time = get('message_time')
  const [moment] = order_time(raw_time, received)
  const phone = get(...PHONE_KEYS)
  const stamp = raw_time !== null ? pyStr(raw_time) : minuteStamp(toDt(received ?? now()))
  const fields: Record<string, string> = {}
  for (const [original, value] of Object.entries(data)) {
    const name = original.toLowerCase()
    if (SYSTEM.has(name) || CUSTOMER.has(name) || Object.prototype.hasOwnProperty.call(PASSTHROUGH, name)) continue
    if (typeof value === 'string' || typeof value === 'number') fields[head(original, 100)] = head(pyStr(value), 1500)
  }
  const form_id = get('ladi_form_id')
  const page_name = get('page_name')
  const payload: Record<string, any> = {
    display_id: order_number(pyTruthy(form_id) ? form_id : '', key, phone, stamp),
    inserted_at: pyIsoformat(moment),
    location: full_link,
    page_id: uuid5_url('ladipage:' + key),
    page_name: head(pyTruthy(page_name) ? pyStr(page_name) : key, 200),
    full_name: get(...NAME_KEYS),
    phone_number: phone,
    status: 0,
    fields: { radio: fields },
    source_platform: SOURCE,
  }
  for (const [name, target] of Object.entries(PASSTHROUGH)) {
    if (has(name) && target !== 'page_name' && !blank(data[lower[name]])) payload[target] = data[lower[name]]
  }
  // The customer's address (user 08/12): street, then the area parts the form sends, as text. Never an Ads code.
  const parts = [get('address', 'dia_chi'), get('ward'), get('district'), get('city'), get('province'), get('zip')]
    .map(v => (v === null ? '' : pyStrip(pyStr(v)))).filter(Boolean)
  if (parts.length) payload.address = head([...new Set(parts)].join(', '), 500)
  if (blank(payload.currency)) payload.currency = guess_currency(Object.values(fields))
  if (!pyTruthy(payload.currency)) delete payload.currency
  return [payload, null]
}

/** Field NAMES of a delivery (never values): kept for the first deliveries of a page to check LadiPage's format. */
export function shape(data: any): string[] {
  return Object.keys(flat(data)).map(k => head(String(k), 60)).sort(pyStrCmp).slice(0, 80)
}
