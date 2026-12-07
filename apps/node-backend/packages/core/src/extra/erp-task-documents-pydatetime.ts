// Python datetime stand-in for ported code that needs Python's aware-datetime semantics: microseconds, the
// offset the value carries (DRF input -> Asia/Bangkok +07:00, Django ORM rows -> UTC +00:00), isoformat()/str(),
// timedelta arithmetic and replace(). Plus the DRF DateTimeField and URLField (Django URLValidator) parsers.
import { MSG } from '../http/errors.js'
import type { Errors } from '../http/fields.js'

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const BANGKOK = 7 * 60

export class PyDateTime {
  /** epoch seconds (integer), microseconds 0..999999, UTC offset in minutes */
  constructor(public readonly sec: number, public readonly us: number, public readonly off: number) {}

  /** A database value (Django returns aware datetimes in UTC). Accepts Postgres text, ISO text or a Date. */
  static fromDb(raw: string | Date | PyDateTime): PyDateTime {
    return PyDateTime.from(raw).astimezone(0)
  }

  /** Any Postgres/ISO text (offset kept), a Date (UTC) or a PyDateTime. */
  static from(raw: string | Date | PyDateTime): PyDateTime {
    if (raw instanceof PyDateTime) return raw
    if (raw instanceof Date) return PyDateTime.fromDate(raw)
    const p = parseIso(String(raw))
    if (!p) throw new Error(`Unparseable datetime: ${raw}`)
    return p.off === null ? p.at(BANGKOK) : p.at(p.off)
  }

  /** timezone.now(): a JS Date as an aware UTC datetime. */
  static fromDate(d: Date, off = 0): PyDateTime {
    const ms = d.getTime()
    const sec = Math.floor(ms / 1000)
    return new PyDateTime(sec, (ms - sec * 1000) * 1000, off)
  }

  /** datetime(year, month, day, hour, minute, second, us, tzinfo=offset) */
  static of(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, us = 0, off = BANGKOK): PyDateTime {
    const local = Date.UTC(year, month - 1, day, hour, minute, second) / 1000
    return new PyDateTime(local - off * 60, us, off)
  }

  private get local(): Date { return new Date((this.sec + this.off * 60) * 1000) }
  get year() { return this.local.getUTCFullYear() }
  get month() { return this.local.getUTCMonth() + 1 }
  get day() { return this.local.getUTCDate() }
  get hour() { return this.local.getUTCHours() }
  get minute() { return this.local.getUTCMinutes() }
  get second() { return this.local.getUTCSeconds() }

  astimezone(off: number): PyDateTime { return new PyDateTime(this.sec, this.us, off) }
  /** timezone.localtime(value) */
  localtime(): PyDateTime { return this.astimezone(BANGKOK) }
  /** .date() in the value's own offset, as 'YYYY-MM-DD'. */
  date(): string { return `${pad(this.year, 4)}-${pad(this.month)}-${pad(this.day)}` }
  /** timezone.localtime(value).date() */
  localdate(): string { return this.localtime().date() }

  addSeconds(seconds: number): PyDateTime { return new PyDateTime(this.sec + seconds, this.us, this.off) }
  addMinutes(minutes: number): PyDateTime { return this.addSeconds(minutes * 60) }
  addDays(days: number): PyDateTime { return this.addSeconds(days * 86400) }

  /** datetime.replace(year=, month=, day=) (raises like Python for an invalid date). */
  replace(o: { year?: number; month?: number; day?: number }): PyDateTime {
    const y = o.year ?? this.year, m = o.month ?? this.month, d = o.day ?? this.day
    if (m < 1 || m > 12 || d < 1 || d > monthDays(y, m)) throw new RangeError('day is out of range for month')
    return PyDateTime.of(y, m, d, this.hour, this.minute, this.second, this.us, this.off)
  }

  compare(other: PyDateTime): number { return this.sec !== other.sec ? this.sec - other.sec : this.us - other.us }
  equals(other: PyDateTime | null | undefined): boolean { return !!other && this.compare(other) === 0 }

  private offsetText(): string {
    const sign = this.off < 0 ? '-' : '+'
    const a = Math.abs(this.off)
    return `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  }
  /** datetime.isoformat(sep) */
  isoformat(sep = 'T'): string {
    const base = `${pad(this.year, 4)}-${pad(this.month)}-${pad(this.day)}${sep}${pad(this.hour)}:${pad(this.minute)}:${pad(this.second)}`
    return `${base}${this.us ? '.' + pad(this.us, 6) : ''}${this.offsetText()}`
  }
  /** str(datetime) */
  toString(): string { return this.isoformat(' ') }
  /** SQL parameter (timestamptz). */
  toJSON(): string { return this.isoformat() }
  toDate(): Date { return new Date(this.sec * 1000 + Math.floor(this.us / 1000)) }
}

export const monthDays = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

interface Parsed { at(off: number): PyDateTime; off: number | null }

/** datetime.fromisoformat / django.utils.dateparse.parse_datetime (the common ISO 8601 shapes). */
function parseIso(value: string): Parsed | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,6})\d{0,6})?)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(value.trim())
  if (!m) return null
  const [y, mo, d, h = '0', mi = '0', s = '0'] = m.slice(1, 7)
  const frac = m[7] ?? ''
  const Y = +y, M = +mo, D = +d, H = +h, MI = +mi, S = +s
  if (M < 1 || M > 12 || D < 1 || D > monthDays(Y, M) || H > 23 || MI > 59 || S > 59) return null
  if (m[4] === undefined && m[8] !== undefined) return null
  let off: number | null = null
  const tz = m[8]
  if (tz) {
    if (tz.toUpperCase() === 'Z') off = 0
    else {
      const t = /^([+-])(\d{2}):?(\d{2})?$/.exec(tz)!
      off = (t[1] === '-' ? -1 : 1) * (Number(t[2]) * 60 + Number(t[3] ?? 0))
    }
  }
  const us = Number(frac.padEnd(6, '0') || 0)
  return { off, at: (o: number) => PyDateTime.of(Y, M, D, H, MI, S, us, o) }
}

const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const push = (errors: Errors, name: string, msg: string) => { (errors[name] as string[] | undefined)?.push(msg) ?? (errors[name] = [msg]) }

interface Common { required?: boolean; allowNull?: boolean; partial?: boolean }

function present(data: any, name: string, errors: Errors, kind: string, o: Common): { skip: boolean; value: unknown } {
  const has = data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, name)
  if (!has) {
    if (!o.partial && (o.required ?? true)) push(errors, name, fmt(`${kind}.required`))
    return { skip: true, value: undefined }
  }
  const value = data[name]
  if (value === null) {
    if (!o.allowNull) push(errors, name, fmt(`${kind}.null`))
    return { skip: true, value: null }
  }
  return { skip: false, value }
}

/**
 * DRF DateTimeField (ISO 8601 input, USE_TZ, TIME_ZONE Asia/Bangkok): naive values become +07:00, aware values are
 * converted to +07:00 (enforce_timezone), like the validated_data Python code receives.
 */
export function dateTimeField(data: any, name: string, errors: Errors, o: Common = {}): PyDateTime | null | undefined {
  const p = present(data, name, errors, 'DateTimeField', o)
  if (p.skip) return p.value as null | undefined
  const parsed = typeof p.value === 'string' ? parseIso(p.value) : null
  if (!parsed) {
    push(errors, name, fmt('DateTimeField.invalid', { format: 'YYYY-MM-DDThh:mm[:ss[.uuuuuu]][+HH:MM|-HH:MM|Z]' }))
    return undefined
  }
  return parsed.at(parsed.off ?? BANGKOK).astimezone(BANGKOK)
}

// ---------------------------------------------------------------- django.core.validators.URLValidator
const ul = '¡-￿'
const ipv4_re = '(?:0|25[0-5]|2[0-4][0-9]|1[0-9]?[0-9]?|[1-9][0-9]?)(?:\\.(?:0|25[0-5]|2[0-4][0-9]|1[0-9]?[0-9]?|[1-9][0-9]?)){3}'
const ipv6_re = '\\[[0-9a-f:.]+\\]'
const hostname_re = `[a-z${ul}0-9](?:[a-z${ul}0-9-]{0,61}[a-z${ul}0-9])?`
const domain_re = `(?:\\.(?!-)[a-z${ul}0-9-]{1,63}(?<!-))*`
const tld_re = `\\.(?!-)(?:[a-z${ul}-]{2,63}|xn--[a-z0-9]{1,59})(?<!-)\\.?`
const host_re = `(${hostname_re}${domain_re}${tld_re}|localhost)`
const URL_RE = new RegExp(
  '^(?:[a-z0-9.+-]*)://' + '(?:[^\\s:@/]+(?::[^\\s:@/]*)?@)?' + `(?:${ipv4_re}|${ipv6_re}|${host_re})` + '(?::[0-9]{1,5})?' + '(?:[/?#][^\\s]*)?$',
  'iu',
)
const SCHEMES = ['http', 'https', 'ftp', 'ftps']

/** Python urllib.parse.urlsplit (scheme, netloc, username, password, hostname) for http-like URLs. */
export function urlsplit(value: string): { scheme: string; netloc: string; username: string | null; password: string | null; hostname: string | null } {
  let rest = value, scheme = ''
  const i = value.indexOf(':')
  if (i > 0 && /^[a-zA-Z][a-zA-Z0-9+.-]*$/.test(value.slice(0, i))) { scheme = value.slice(0, i).toLowerCase(); rest = value.slice(i + 1) }
  let netloc = ''
  if (rest.startsWith('//')) {
    const after = rest.slice(2)
    const end = after.search(/[/?#]/)
    netloc = end < 0 ? after : after.slice(0, end)
  }
  let username: string | null = null, password: string | null = null
  let hostport = netloc
  const at = netloc.lastIndexOf('@')
  if (at >= 0) {
    const userinfo = netloc.slice(0, at)
    hostport = netloc.slice(at + 1)
    const c = userinfo.indexOf(':')
    if (c >= 0) { username = userinfo.slice(0, c); password = userinfo.slice(c + 1) } else username = userinfo
  }
  let hostname: string | null = null
  if (hostport.startsWith('[')) hostname = hostport.slice(1, hostport.indexOf(']') >= 0 ? hostport.indexOf(']') : undefined).toLowerCase()
  else hostname = hostport.split(':')[0].toLowerCase()
  return { scheme, netloc, username, password, hostname: hostname || null }
}

/** URLValidator()(value): true when Django accepts the URL. */
export function is_valid_url(value: unknown, max_length = 2048): boolean {
  if (typeof value !== 'string' || value.length > max_length) return false
  if (/[\t\r\n]/.test(value)) return false
  const scheme = value.split('://')[0].toLowerCase()
  if (!SCHEMES.includes(scheme)) return false
  if (!URL_RE.test(value)) return false
  const host = urlsplit(value).hostname ?? ''
  if (host.length > 253) return false
  return true
}

/** DRF URLField (CharField + URLValidator); returns the trimmed string. */
export function urlField(data: any, name: string, errors: Errors, o: Common & { maxLength?: number; allowBlank?: boolean } = {}): string | null | undefined {
  const p = present(data, name, errors, 'URLField', o)
  if (p.skip) return p.value as null | undefined
  const v = p.value
  if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) { push(errors, name, fmt('CharField.invalid')); return undefined }
  const s = String(v).trim()
  if (s === '') {
    if (!o.allowBlank) { push(errors, name, fmt('URLField.blank')); return undefined }
    return ''
  }
  let ok = true
  if (o.maxLength !== undefined && s.length > o.maxLength) { push(errors, name, fmt('URLField.max_length', { max_length: o.maxLength })); ok = false }
  if (!is_valid_url(s)) { push(errors, name, fmt('URLField.invalid')); ok = false }
  return ok ? s : undefined
}

/** Python's round() on a float (half to even). */
export function py_round(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d > 0.5) return f + 1
  if (d < 0.5) return f
  return f % 2 === 0 ? f : f + 1
}
