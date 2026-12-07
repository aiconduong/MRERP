// Python 3.12 standard-library behaviour the readers depend on (json.dumps, urllib.parse,
// date.fromisoformat, float(), email.utils.parsedate_to_datetime, uuid.UUID, base64 strict).
// Kept inside the service: the reader images are standalone and import nothing from the platform.
import { randomBytes } from 'node:crypto'

/** Python ValueError / TypeError / KeyError / AttributeError: a generic error (never a reader error). */
export class PyValueError extends Error { constructor(message = 'ValueError') { super(message); this.name = 'ValueError' } }
export class PyTypeError extends Error { constructor(message = 'TypeError') { super(message); this.name = 'TypeError' } }

// Python str.isspace() / re `\s` for str.
const WS = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
export const PY_WS_CLASS = WS
const WS_ANY = new RegExp(`[${WS}]`)
const WS_LEAD = new RegExp(`^[${WS}]+`)
const WS_TRAIL = new RegExp(`[${WS}]+$`)
export function has_space(s: string): boolean { return WS_ANY.test(s) }
export function py_strip(s: string): string { return s.replace(WS_LEAD, '').replace(WS_TRAIL, '') }

/** Number of code points (Python len of str). */
export function py_len(s: string): number { let n = 0; for (const _ of s) n++; return n }
/** s[:n] on code points. */
export function py_slice(s: string, start: number, end?: number): string { return Array.from(s).slice(start, end).join('') }

export function is_dict(x: unknown): x is Record<string, any> {
  return typeof x === 'object' && x !== null && !Array.isArray(x) && !(x instanceof PyFloat)
}
/** Python truthiness of a JSON value. */
export function truthy(x: unknown): boolean {
  if (x === null || x === undefined || x === false || x === 0 || x === '') return false
  if (Array.isArray(x)) return x.length > 0
  if (x instanceof PyFloat) return x.v !== 0
  if (typeof x === 'object') return Object.keys(x as object).length > 0
  return true
}
/** dict.get(key, default) with the AttributeError a non-dict raises. */
export function dget(x: unknown, key: string, fallback: any = null): any {
  if (!is_dict(x)) throw new PyTypeError("'object' has no attribute 'get'")
  return Object.prototype.hasOwnProperty.call(x, key) ? x[key] : fallback
}
/** x[key] with KeyError/TypeError. */
export function ditem(x: unknown, key: string): any {
  if (!is_dict(x)) throw new PyTypeError('not subscriptable')
  if (!Object.prototype.hasOwnProperty.call(x, key)) throw new PyValueError('KeyError')
  return x[key]
}
/** isinstance(x, int): JSON integers and booleans (bool is an int in Python). */
export function is_int(x: unknown): x is number | boolean {
  return typeof x === 'boolean' || (typeof x === 'number' && Number.isInteger(x))
}
/** isinstance(x, (int, float)) and not bool. */
export function is_number(x: unknown): x is number { return typeof x === 'number' }
/** Python dict equality for flat string/number dicts. */
export function dict_eq(a: unknown, b: Record<string, unknown>): boolean {
  if (!is_dict(a)) return false
  const ka = Object.keys(a), kb = Object.keys(b)
  return ka.length === kb.length && kb.every(k => Object.prototype.hasOwnProperty.call(a, k) && a[k] === b[k])
}
/** set(a) == set(b) for key sets. */
export function same_keys(keys: Iterable<string>, expected: string[]): boolean {
  const s = new Set(keys)
  return s.size === expected.length && expected.every(k => s.has(k))
}

// ---------------- json ----------------

/** A Python float value (prints as 1.0, not 1). */
export class PyFloat { constructor(readonly v: number) {} }
/** Object keys whose numbers are Python floats (non-enumerable marker). */
export const FLOAT_KEYS = Symbol('python-float-keys')
export function mark_float(obj: object, key: string, isFloat: boolean): void {
  let set = (obj as any)[FLOAT_KEYS] as Set<string> | undefined
  if (!set) { set = new Set(); Object.defineProperty(obj, FLOAT_KEYS, { value: set, enumerable: false }) }
  if (isFloat) set.add(key); else set.delete(key)
}
/** max() over (value, is_float) pairs, keeping the first maximum like Python. */
export function pmax(...items: [number, boolean][]): [number, boolean] {
  let best = items[0]
  for (const item of items.slice(1)) if (item[0] > best[0]) best = item
  return best
}

export function float_repr(n: number): string {
  if (Number.isNaN(n)) return 'NaN'
  if (n === Infinity) return 'Infinity'
  if (n === -Infinity) return '-Infinity'
  if (n === 0) return Object.is(n, -0) ? '-0.0' : '0.0'
  const [mant, expS] = n.toExponential().split('e')
  const exp = Number(expS)
  const neg = mant.startsWith('-')
  const digits = mant.replace('-', '').replace('.', '')
  let s: string
  if (exp >= -4 && exp < 16) {
    if (exp >= 0) {
      const ip = digits.slice(0, exp + 1).padEnd(exp + 1, '0')
      s = ip + '.' + (digits.slice(exp + 1) || '0')
    } else s = '0.' + '0'.repeat(-exp - 1) + digits
  } else {
    s = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '') + 'e' + (exp < 0 ? '-' : '+') + String(Math.abs(exp)).padStart(2, '0')
  }
  return (neg ? '-' : '') + s
}

function int_repr(n: number): string {
  return Math.abs(n) < 1e21 ? String(n === 0 ? 0 : n) : BigInt(n).toString()
}

function quote_json(s: string): string {
  let out = '"'
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c === 0x22) out += '\\"'
    else if (c === 0x5c) out += '\\\\'
    else if (c === 0x0a) out += '\\n'
    else if (c === 0x0d) out += '\\r'
    else if (c === 0x09) out += '\\t'
    else if (c === 0x08) out += '\\b'
    else if (c === 0x0c) out += '\\f'
    else if (c < 0x20 || c > 0x7e) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += s[i]
  }
  return out + '"'
}

export interface DumpOptions { sort_keys?: boolean; separators?: [string, string] }

/** json.dumps(obj) with ensure_ascii=True (default separators ', ' and ': '). */
export function dumps(obj: unknown, options: DumpOptions = {}): string {
  const [item, key] = options.separators ?? [', ', ': ']
  const enc = (x: unknown, asFloat = false): string => {
    if (x === null || x === undefined) return 'null'
    if (x === true) return 'true'
    if (x === false) return 'false'
    if (x instanceof PyFloat) return float_repr(x.v)
    if (typeof x === 'number') return asFloat || !Number.isInteger(x) ? float_repr(x) : int_repr(x)
    if (typeof x === 'bigint') return x.toString()
    if (typeof x === 'string') return quote_json(x)
    if (Array.isArray(x)) return x.length ? '[' + x.map(v => enc(v)).join(item) + ']' : '[]'
    if (x instanceof Map) return enc(Object.fromEntries(x))
    if (typeof x === 'object') {
      const floats = (x as any)[FLOAT_KEYS] as Set<string> | undefined
      let keys = Object.keys(x as object)
      if (options.sort_keys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      if (!keys.length) return '{}'
      return '{' + keys.map(k => quote_json(k) + key + enc((x as any)[k], floats?.has(k) ?? false)).join(item) + '}'
    }
    throw new PyTypeError('Object is not JSON serializable')
  }
  return enc(obj)
}

/** json.loads(bytes): UTF-8 (BOM allowed); invalid input raises a ValueError. */
export function loads(raw: Uint8Array | string): any {
  let text: string
  if (typeof raw === 'string') text = raw
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw) } catch { throw new PyValueError('UnicodeDecodeError') }
  }
  try { return JSON.parse(text) } catch { throw new PyValueError('JSONDecodeError') }
}

// ---------------- urllib.parse ----------------

function pct(c: string): string { return '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0') }
/** urllib.parse.quote(s, safe='') */
export function quote(s: string, safe = ''): string {
  let out = encodeURIComponent(s).replace(/[!'()*]/g, pct)
  for (const c of safe) out = out.split(pct(c)).join(c)
  return out
}
/** urllib.parse.quote_plus */
export function quote_plus(s: string): string { return quote(s, ' ').replace(/ /g, '+') }
/** urllib.parse.urlencode(dict) */
export function urlencode(params: Record<string, unknown>): string {
  return Object.entries(params).map(([k, v]) => `${quote_plus(k)}=${quote_plus(py_str(v))}`).join('&')
}
/** str(x) for JSON-like values. */
export function py_str(x: unknown): string {
  if (typeof x === 'string') return x
  return py_repr(x)
}
export function py_repr(x: unknown): string {
  if (x === null || x === undefined) return 'None'
  if (x === true) return 'True'
  if (x === false) return 'False'
  if (x instanceof PyFloat) return float_repr(x.v).replace('Infinity', 'inf').replace('NaN', 'nan')
  if (typeof x === 'number') return Number.isInteger(x) ? int_repr(x) : float_repr(x).replace('Infinity', 'inf').replace('NaN', 'nan')
  if (typeof x === 'string') return "'" + x.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"
  if (Array.isArray(x)) return '[' + x.map(py_repr).join(', ') + ']'
  if (typeof x === 'object') return '{' + Object.entries(x as object).map(([k, v]) => py_repr(k) + ': ' + py_repr(v)).join(', ') + '}'
  return String(x)
}

/** urllib.parse.unquote(s) (utf-8, errors='replace'). */
export function unquote(s: string): string {
  if (!s.includes('%')) return s
  return s.replace(/[\x00-\x7f]+/g, run => {
    const bytes: number[] = []
    for (let i = 0; i < run.length; i++) {
      if (run[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(run.slice(i + 1, i + 3))) { bytes.push(parseInt(run.slice(i + 1, i + 3), 16)); i += 2 }
      else bytes.push(run.charCodeAt(i))
    }
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
  })
}

/** urllib.parse.parse_qsl(qs, keep_blank_values=True, strict_parsing=strict). */
export function parse_qsl(qs: string, strict: boolean): [string, string][] {
  const out: [string, string][] = []
  for (const nameValue of qs ? qs.split('&') : []) {
    if (!nameValue && !strict) continue
    const nv = nameValue.split('=')
    const pair = nv.length > 1 ? [nv[0], nv.slice(1).join('=')] : [nv[0]]
    if (pair.length !== 2) {
      if (strict) throw new PyValueError('bad query field')
      pair.push('')
    }
    out.push([unquote(pair[0].replace(/\+/g, ' ')), unquote(pair[1].replace(/\+/g, ' '))])
  }
  return out
}

export interface SplitResult { scheme: string; netloc: string; path: string; query: string; fragment: string }
const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/
/** urllib.parse.urlsplit (3.12). */
export function urlsplit(input: string): SplitResult {
  let url = input.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '')
  let scheme = '', netloc = '', query = '', fragment = ''
  const i = url.indexOf(':')
  if (i > 0 && /^[A-Za-z]/.test(url[0]) && SCHEME_CHARS.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase(); url = url.slice(i + 1)
  }
  if (url.slice(0, 2) === '//') {
    let delim = url.length
    for (const c of '/?#') { const w = url.indexOf(c, 2); if (w >= 0) delim = Math.min(delim, w) }
    netloc = url.slice(2, delim); url = url.slice(delim)
    if ((netloc.includes('[') && !netloc.includes(']')) || (netloc.includes(']') && !netloc.includes('['))) throw new PyValueError('Invalid IPv6 URL')
  }
  const h = url.indexOf('#')
  if (h >= 0) { fragment = url.slice(h + 1); url = url.slice(0, h) }
  const q = url.indexOf('?')
  if (q >= 0) { query = url.slice(q + 1); url = url.slice(0, q) }
  return { scheme, netloc, path: url, query, fragment }
}

// ---------------- datetime ----------------

function is_leap(y: number): boolean { return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) }
function days_in_month(y: number, m: number): number { return [31, is_leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] }
function ymd(y: number, m: number, d: number): string {
  if (!(y >= 1 && y <= 9999) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= days_in_month(y, m))) throw new PyValueError('date out of range')
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
function utc(y: number, m: number, d: number): Date { const t = new Date(Date.UTC(2000, m - 1, d)); t.setUTCFullYear(y); return t }

/** date.fromisoformat(s) (CPython 3.12 C implementation); returns str(date). */
export function fromisoformat(s: unknown): string {
  if (typeof s !== 'string') throw new PyTypeError('fromisoformat: argument must be str')
  const bytes = Buffer.from(s, 'utf8')
  const len = bytes.length
  if (len !== 7 && len !== 8 && len !== 10) throw new PyValueError('Invalid isoformat string')
  let p = 0
  const digits = (n: number): number => {
    let v = 0
    for (let k = 0; k < n; k++) {
      const c = bytes[p + k]
      if (c === undefined || c < 0x30 || c > 0x39) throw new PyValueError('Invalid isoformat string')
      v = v * 10 + (c - 0x30)
    }
    p += n
    return v
  }
  const year = digits(4)
  const sep = bytes[p] === 0x2d
  if (sep) p++
  if (bytes[p] === 0x57) {
    p++
    const week = digits(2)
    let day = 1
    if (p < len) {
      if (sep && bytes[p++] !== 0x2d) throw new PyValueError('Invalid isoformat string')
      day = digits(1)
    }
    if (week <= 0 || week >= 53) {
      let out = true
      if (week === 53) {
        const first = (utc(year, 1, 1).getUTCDay() + 6) % 7 // Monday = 0
        if (first === 3 || (first === 2 && is_leap(year))) out = false
      }
      if (out) throw new PyValueError('Invalid week')
    }
    if (day <= 0 || day >= 8) throw new PyValueError('Invalid weekday')
    // ISO week 1 starts on the Monday of the week holding 4 January.
    const jan4 = utc(year, 1, 4)
    const monday = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86400000
    const t = new Date(monday + ((week - 1) * 7 + (day - 1)) * 86400000)
    return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
  }
  const month = digits(2)
  if (sep && bytes[p++] !== 0x2d) throw new PyValueError('Invalid isoformat string')
  const day = digits(2)
  return ymd(year, month, day)
}
/** (end - start).days for two ISO dates. */
export function days_between(start: string, end: string): number {
  const ms = (s: string) => utc(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10))).getTime()
  return Math.round((ms(end) - ms(start)) / 86400000)
}
/** datetime.now(ZoneInfo(zone)).date() as an ISO string. */
export function date_in(zone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const get = (t: string) => parts.find(x => x.type === t)!.value
  return `${get('year').padStart(4, '0')}-${get('month')}-${get('day')}`
}
/** date.today() in the process time zone. */
export function local_today(at: Date): string {
  return ymd(at.getFullYear(), at.getMonth() + 1, at.getDate())
}

// ---------------- float() / int() ----------------

const FLOAT_RE = /^[+-]?(?:(?:\d(?:_?\d)*)?\.?\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?|\d(?:_?\d)*\.(?:[eE][+-]?\d(?:_?\d)*)?|inf|infinity|nan)$/i
/** float(x) for str/number/bool; raises ValueError/TypeError like Python. */
export function py_float(x: unknown): number {
  if (typeof x === 'number') return x
  if (x instanceof PyFloat) return x.v
  if (typeof x === 'boolean') return x ? 1 : 0
  if (typeof x !== 'string') throw new PyTypeError('float() argument must be a string or a real number')
  const s = py_strip(x)
  if (!FLOAT_RE.test(s)) throw new PyValueError('could not convert string to float')
  const body = s.replace(/_/g, '').toLowerCase()
  const sign = body.startsWith('-') ? -1 : 1
  const bare = body.replace(/^[+-]/, '')
  if (bare === 'inf' || bare === 'infinity') return sign * Infinity
  if (bare === 'nan') return NaN
  return Number(body)
}
/** int(s) for str (base 10) with Python's sign/underscore rules. */
export function py_int(s: string): number {
  const t = py_strip(s)
  if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new PyValueError('invalid literal for int()')
  return Number(t.replace(/_/g, ''))
}
/** int(s, 16) as BigInt. */
export function py_int16(s: string): bigint {
  let t = py_strip(s)
  let neg = false
  if (t[0] === '+' || t[0] === '-') { neg = t[0] === '-'; t = t.slice(1) }
  if (/^0[xX]/.test(t)) { t = t.slice(2); if (t.startsWith('_')) t = t.slice(1) }
  if (!/^[0-9A-Fa-f]+(?:_[0-9A-Fa-f]+)*$/.test(t)) throw new PyValueError('invalid literal for int() with base 16')
  const v = BigInt('0x' + t.replace(/_/g, ''))
  return neg ? -v : v
}

/** str(uuid.UUID(value)) */
export function uuid_str(value: unknown): string {
  if (typeof value !== 'string') throw new PyTypeError('one of the hex, bytes, bytes_le, fields, or int arguments must be given')
  let hex = value.split('urn:').join('').split('uuid:').join('')
  hex = hex.replace(/^[{}]+/, '').replace(/[{}]+$/, '').split('-').join('')
  if (py_len(hex) !== 32) throw new PyValueError('badly formed hexadecimal UUID string')
  const n = py_int16(hex)
  if (n < 0n || n >= 1n << 128n) throw new PyValueError('int is out of range')
  const h = n.toString(16).padStart(32, '0')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** base64.b64decode(value, validate=True) (strict mode, 3.12). */
export function b64decode_strict(value: string): Buffer {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new PyValueError('Incorrect padding')
  return Buffer.from(value, 'base64')
}
export function token_hex(n: number): string { return randomBytes(n).toString('hex') }
export function token_urlsafe(n: number): string { return randomBytes(n).toString('base64url') }

// ---------------- email.utils.parsedate_to_datetime ----------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const ZONES: Record<string, number> = { UT: 0, UTC: 0, GMT: 0, Z: 0, AST: -400, ADT: -300, EST: -500, EDT: -400, CST: -600, CDT: -500, MST: -700, MDT: -600, PST: -800, PDT: -700 }

/**
 * parsedate_to_datetime(data) then `- datetime.now(timezone.utc)`: returns epoch milliseconds for an aware
 * date; raises ValueError for an invalid date and TypeError for a naive one (the subtraction fails).
 */
export function parsedate_epoch_ms(input: string): number {
  if (!input) throw new PyValueError('Invalid date value or format')
  let data = input.split(new RegExp(`[${WS}]+`)).filter(Boolean)
  if (!data.length) throw new PyValueError('Invalid date value or format')
  if (data[0].endsWith(',') || DAYS.includes(data[0].toLowerCase())) data.shift()
  else { const i = data[0].lastIndexOf(','); if (i >= 0) data[0] = data[0].slice(i + 1) }
  if (data.length === 3) { const stuff = data[0].split('-'); if (stuff.length === 3) data = [...stuff, ...data.slice(1)] }
  if (data.length === 4) {
    const s = data[3]
    let i = s.indexOf('+')
    if (i === -1) i = s.indexOf('-')
    if (i > 0) data.splice(3, 1, s.slice(0, i), s.slice(i)); else data.push('')
  }
  if (data.length < 5) throw new PyValueError('Invalid date value or format')
  let [dd, mm, yy, tm, tz] = data.slice(0, 5)
  if (!(dd && mm && yy)) throw new PyValueError('Invalid date value or format')
  mm = mm.toLowerCase()
  if (!MONTHS.includes(mm)) { [dd, mm] = [mm, dd.toLowerCase()]; if (!MONTHS.includes(mm)) throw new PyValueError('Invalid date value or format') }
  let month = MONTHS.indexOf(mm) + 1
  if (month > 12) month -= 12
  if (dd.endsWith(',')) dd = dd.slice(0, -1)
  if (yy.indexOf(':') > 0) [yy, tm] = [tm, yy]
  if (yy.endsWith(',')) { yy = yy.slice(0, -1); if (!yy) throw new PyValueError('Invalid date value or format') }
  if (!/^\p{Nd}/u.test(yy)) [yy, tz] = [tz, yy]
  if (tm.endsWith(',')) tm = tm.slice(0, -1)
  let parts = tm.split(':')
  let thh: string, tmm: string, tss: string
  if (parts.length === 2) { [thh, tmm] = parts; tss = '0' }
  else if (parts.length === 3) [thh, tmm, tss] = parts
  else if (parts.length === 1 && parts[0].includes('.')) {
    parts = parts[0].split('.')
    if (parts.length === 2) { [thh, tmm] = parts; tss = '0' } else if (parts.length === 3) [thh, tmm, tss] = parts
    else throw new PyValueError('Invalid date value or format')
  } else throw new PyValueError('Invalid date value or format')
  let year: number, day: number, hh: number, mi: number, ss: number
  try { year = py_int(yy); day = py_int(dd); hh = py_int(thh); mi = py_int(tmm); ss = py_int(tss) } catch { throw new PyValueError('Invalid date value or format') }
  if (year < 100) year += year > 68 ? 1900 : 2000
  let offset: number | null = null
  const zone = tz.toUpperCase()
  if (zone in ZONES) offset = ZONES[zone]
  else {
    try { offset = py_int(zone) } catch { offset = null }
    if (offset === 0 && zone.startsWith('-')) offset = null
  }
  if (offset) {
    const sign = offset < 0 ? -1 : 1
    const abs = Math.abs(offset)
    offset = sign * (Math.floor(abs / 100) * 3600 + (abs % 100) * 60)
  }
  ymd(year, month, day)
  if (!(hh >= 0 && hh <= 23 && mi >= 0 && mi <= 59 && ss >= 0 && ss <= 59)) throw new PyValueError('time out of range')
  if (offset === null) throw new PyTypeError("can't subtract offset-naive and offset-aware datetimes")
  if (Math.abs(offset) >= 86400) throw new PyValueError('offset out of range')
  return utc(year, month, day).getTime() + ((hh * 60 + mi) * 60 + ss - offset) * 1000
}
