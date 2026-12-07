// Python stand-ins used by the ported CRM sales modules (crm-sales): str.split()/casefold(), json.dumps with
// ensure_ascii=False, uuid.UUID(), int(str), datetime.fromisoformat + ZoneInfo localisation, str(exc.detail) and
// settings.MEDIA_ROOT. Small and dependency free so other CRM modules can reuse them.
import { join } from 'node:path'
import type { ApiError } from '../http/errors.js'
import { currentConfig } from '../runtime.js'

/** Characters str.split() (no argument) splits on. */
const WS = '\\t\\n\\x0b\\x0c\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const WS_RUN = new RegExp(`[${WS}]+`, 'g')
const WS_EDGE = new RegExp(`^[${WS}]+|[${WS}]+$`, 'g')

/** ' '.join(s.split()) */
export const pySplitJoin = (s: string): string => s.replace(WS_EDGE, '').replace(WS_RUN, ' ')
/** s.split() */
export const pySplit = (s: string): string[] => { const t = s.replace(WS_EDGE, ''); return t ? t.split(WS_RUN) : [] }
/** s.strip() */
export const pyStrip = (s: string): string => s.replace(WS_EDGE, '')

/** str.casefold() (full case folding; upper-then-lower covers ß, ς, ligatures and the other folds MRE text meets). */
export const pyCasefold = (s: string): string => s.toUpperCase().toLowerCase()

/** s[:n] / s[-n:] by code points. */
export const pyHead = (s: string, n: number): string => Array.from(s).slice(0, n).join('')
export const pyTail = (s: string, n: number): string => { const a = Array.from(s); return a.slice(Math.max(0, a.length - n)).join('') }
export const pyLength = (s: string): number => Array.from(s).length

/** json.dumps(value, ensure_ascii=False[, sort_keys=True]) with Python's default separators. */
export function pyJsonDumpsUnicode(value: unknown, { sort_keys = false } = {}): string {
  const str = (s: string) => JSON.stringify(s)
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (v === true) return 'true'
    if (v === false) return 'false'
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'string') return str(v)
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    if (typeof v === 'object') {
      let keys = Object.keys(v as object)
      if (sort_keys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      return '{' + keys.map(k => str(k) + ': ' + enc((v as any)[k])).join(', ') + '}'
    }
    return str(String(v))
  }
  return enc(value)
}

/** str(uuid.UUID(raw)); throws when Python raises ValueError/TypeError/AttributeError. */
export function pyUuid(raw: unknown): string {
  if (typeof raw !== 'string') throw new TypeError('one of the hex, bytes, bytes_le, fields, or int arguments must be given')
  const hex = raw.replace(/urn:/g, '').replace(/uuid:/g, '').replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9A-Fa-f]{32}$/.test(hex)) throw new Error('badly formed hexadecimal UUID string')
  const h = hex.toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** int(value) for a query-string value (whitespace, sign and '_' between digits allowed); null on ValueError. */
export function pyInt(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isInteger(raw) ? raw : Math.trunc(raw)
  if (typeof raw !== 'string') return null
  const s = pyStrip(raw)
  if (!/^[+-]?\d+(?:_\d+)*$/.test(s)) return null
  return Number(s.replace(/_/g, ''))
}

/** Offset (minutes east of UTC) of `zone` at the instant `ms`. */
export function zoneOffsetMinutes(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find(p => p.type === t)!.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000)
}

/** A datetime: wall-clock fields plus the UTC offset in minutes (null = naive). */
export interface PyDateTime { y: number; mo: number; d: number; h: number; mi: number; s: number; us: number; offset: number | null }

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** dt.replace(tzinfo=ZoneInfo(zone)) for a naive datetime (fold=0: the offset before a transition). */
export function pyLocalize(dt: PyDateTime, zone: string): PyDateTime {
  const wall = Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s)
  const before = zoneOffsetMinutes(wall - 86_400_000, zone), after = zoneOffsetMinutes(wall + 86_400_000, zone)
  const fits = (o: number) => zoneOffsetMinutes(wall - o * 60000, zone) === o
  const offset = fits(before) ? before : fits(after) ? after : before
  return { ...dt, offset }
}

/** aware.astimezone(ZoneInfo(zone)) */
export function pyAstimezone(dt: PyDateTime, zone: string): PyDateTime {
  const ms = Date.UTC(dt.y, dt.mo - 1, dt.d, dt.h, dt.mi, dt.s) - (dt.offset ?? 0) * 60000
  const offset = zoneOffsetMinutes(ms, zone)
  const t = new Date(ms + offset * 60000)
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds(), us: dt.us, offset }
}

/** dt.isoformat() */
export function pyIsoformat(dt: PyDateTime): string {
  let out = `${pad(dt.y, 4)}-${pad(dt.mo)}-${pad(dt.d)}T${pad(dt.h)}:${pad(dt.mi)}:${pad(dt.s)}${dt.us ? '.' + pad(dt.us, 6) : ''}`
  if (dt.offset !== null) {
    const o = Math.abs(dt.offset)
    out += `${dt.offset < 0 ? '-' : '+'}${pad(Math.floor(o / 60))}:${pad(o % 60)}`
  }
  return out
}

/** dt.date().isoformat() */
export const pyDateOf = (dt: PyDateTime): string => `${pad(dt.y, 4)}-${pad(dt.mo)}-${pad(dt.d)}`

/** str(naive datetime) */
export const pyStrDateTime = (dt: PyDateTime): string => pyIsoformat(dt).replace('T', ' ')

function validDate(y: number, m: number, d: number): boolean {
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate() || (m === 2 && d === 29 && (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)))
}

/** datetime.fromisoformat(s) (Python 3.11+, the common forms); null when Python raises ValueError. */
export function pyDatetimeFromIso(s: string): PyDateTime | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ](\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,](\d{1,6})\d*)?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?)?$/.exec(s)
  if (!m) return null
  if ((s.slice(0, 10).includes('-')) !== /^\d{4}-/.test(s)) return null
  const [y, mo, d] = [+m[1], +m[2], +m[3]]
  if (!validDate(y, mo, d)) return null
  const h = +(m[4] ?? 0), mi = +(m[5] ?? 0), sec = +(m[6] ?? 0)
  if (h > 23 || mi > 59 || sec > 59) return null
  const us = m[7] ? Number(m[7].padEnd(6, '0')) : 0
  let offset: number | null = null
  if (m[8]) {
    if (m[8] === 'Z') offset = 0
    else {
      const digits = m[8].slice(1).replace(/:/g, '')
      const oh = +digits.slice(0, 2), om = +(digits.slice(2, 4) || 0)
      if (oh > 23 || om > 59) return null
      offset = (m[8][0] === '-' ? -1 : 1) * (oh * 60 + om)
    }
  }
  return { y, mo, d, h, mi, s: sec, us, offset }
}

/** str(exc.detail) for a DRF exception: ValidationError('x') -> "[ErrorDetail(string='x', code='invalid')]". */
export function pyDetailStr(e: ApiError): string {
  const repr = (s: string) => (s.includes("'") && !s.includes('"')) ? `"${s.replace(/\\/g, '\\\\')}"` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  const data = e.data
  if (typeof data === 'string') return data
  if (Array.isArray(data)) return '[' + data.map(x => `ErrorDetail(string=${repr(String(x))}, code='invalid')`).join(', ') + ']'
  return JSON.stringify(data)
}

/** settings.MEDIA_ROOT of the CRM (CRM_MEDIA_ROOT, default BASE_DIR / 'media'). */
export function crmMediaRoot(): string {
  let cfg: any
  try { cfg = currentConfig<any>() } catch { cfg = undefined }
  return cfg?.extra?.CRM_MEDIA_ROOT ?? cfg?.mediaRoot ?? process.env.CRM_MEDIA_ROOT ?? join(process.cwd(), 'media')
}

/** Python truthiness of a JSON-like value. */
export function pyTruthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.keys(v as object).length > 0
  return true
}

/** isinstance(v, dict) for JSON values. */
export const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date)

/** Python == between JSON-like values (dict key order ignored; 1 == 1.0 == True). */
export function pyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if ((typeof a === 'number' || typeof a === 'boolean') && (typeof b === 'number' || typeof b === 'boolean')) return Number(a) === Number(b)
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => pyEqual(x, b[i]))
  if (isDict(a) && isDict(b)) {
    const ka = Object.keys(a), kb = Object.keys(b)
    return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && pyEqual(a[k], b[k]))
  }
  if (a === undefined) return b === null
  if (b === undefined) return a === null
  return false
}
