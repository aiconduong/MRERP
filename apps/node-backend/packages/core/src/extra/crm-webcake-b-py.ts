// Small CPython stand-ins for the Webcake webhook / attribution ports (key crm-webcake-b):
// json.dumps(value, sort_keys=True, ensure_ascii=False) + sha256 (webcake_webhook.digest), type(x).__name__ of a
// parsed JSON value, epoch milliseconds of a Postgres timestamptz text or Date, a case-insensitive header read,
// secrets.token_hex and a non-enumerable relation (Django's page.connection / report.source) on a plain DB row.
import { createHash, randomBytes } from 'node:crypto'

function pyNumRepr(x: number): string {
  if (Number.isNaN(x)) return 'NaN'
  if (!Number.isFinite(x)) return x > 0 ? 'Infinity' : '-Infinity'
  // JSON has no int/float split once parsed in JS: integral values are written as Python ints.
  if (Number.isInteger(x)) return BigInt(x).toString()
  const a = Math.abs(x)
  if (a >= 1e-4 && a < 1e16) return String(x)
  const [m, e] = x.toExponential().split('e')
  const n = Number(e)
  return `${m}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
}

function cpCmp(a: string, b: string): number {
  const x = [...a], y = [...b]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!
    if (d) return d < 0 ? -1 : 1
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1
}

/** json.dumps(value, sort_keys=True, ensure_ascii=False) with Python's default separators. */
export function pyJsonDumpsSortedU(value: unknown): string {
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (v === true) return 'true'
    if (v === false) return 'false'
    if (typeof v === 'number') return pyNumRepr(v)
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'string') return JSON.stringify(v)
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    if (v instanceof Date) throw new TypeError('Object of type datetime is not JSON serializable')
    if (typeof v === 'object') {
      const keys = Object.keys(v as object).filter(k => (v as any)[k] !== undefined).sort(cpCmp)
      return '{' + keys.map(k => JSON.stringify(k) + ': ' + enc((v as any)[k])).join(', ') + '}'
    }
    return JSON.stringify(String(v))
  }
  return enc(value)
}

/** hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest() */
export function sortedJsonDigest(value: unknown): string {
  return createHash('sha256').update(pyJsonDumpsSortedU(value), 'utf8').digest('hex')
}

/** type(value).__name__ for a value parsed from JSON. */
export function pyTypeName(value: unknown): string {
  if (value === null || value === undefined) return 'NoneType'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'float'
  if (typeof value === 'string') return 'str'
  if (Array.isArray(value)) return 'list'
  return 'dict'
}

/** Epoch milliseconds of a Date or a Postgres/ISO timestamp text ("2026-12-05 02:23:00.123456+00"). */
export function tsMs(value: Date | string): number {
  if (value instanceof Date) return value.getTime()
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(String(value).trim())
  if (!m) throw new Error('Unparseable timestamp')
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ':' + tz.slice(3)
  const frac = (m[3] ?? '').padEnd(3, '0').slice(0, 3)
  return Date.parse(`${m[1]}T${m[2]}.${frac}${tz}`)
}

/** request.headers.get(name, '') with HTTP's case-insensitive names. */
export function headerValue(headers: Record<string, unknown> | undefined | null, name: string): string {
  if (!headers) return ''
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v !== undefined && v !== null) return Array.isArray(v) ? String(v.at(-1)) : String(v)
  }
  return ''
}

/** secrets.token_hex(n) */
export const tokenHex = (n: number): string => randomBytes(n).toString('hex')

/** Attach a Django related object (page.connection, report.source) without it being written back by save(). */
export function withRel<T extends object>(obj: T, name: string, value: unknown): T {
  Object.defineProperty(obj, name, { value, enumerable: false, configurable: true, writable: true })
  return obj
}
