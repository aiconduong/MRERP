// Small Python/Django stand-ins for the Webcake review / rejection ports (key crm-webcake-d):
// SQL literals for querysets kept as WHERE fragments, Python repr() of JSON values (str(dict) searches),
// DRF's JSON encoding of an aware datetime that keeps its own offset, and microsecond instants.
import { pyFloatStr } from './crm-sheet-a-pydecimal.js'
import { pyIsoformat, type PyDateTime } from './crm-sales-py.js'
import { tsKey } from './crm-facebook-helpers.js'

/** SQL string literal (standard_conforming_strings). */
export const sqlLit = (v: unknown): string => `'${String(v).replace(/'/g, "''")}'`

/** `column IN (...)` for uuid values; Django's `__in=[]` matches nothing. */
export function sqlUuidIn(column: string, values: Iterable<unknown>): string {
  const list = [...values].map(v => `${sqlLit(v)}::uuid`)
  return list.length ? `${column} IN (${list.join(', ')})` : 'FALSE'
}

/** `column IN (...)` for text values. */
export function sqlTextIn(column: string, values: Iterable<unknown>): string {
  const list = [...values].map(v => sqlLit(v))
  return list.length ? `${column} IN (${list.join(', ')})` : 'FALSE'
}

const NOT_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u

/** repr(str) as CPython prints it. */
export function pyReprStr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'"
  let out = quote
  for (const ch of s) {
    const cp = ch.codePointAt(0)!
    if (ch === quote || ch === '\\') out += '\\' + ch
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (ch !== ' ' && NOT_PRINTABLE.test(ch)) {
      out += cp < 0x100 ? '\\x' + cp.toString(16).padStart(2, '0') : cp < 0x10000 ? '\\u' + cp.toString(16).padStart(4, '0') : '\\U' + cp.toString(16).padStart(8, '0')
    } else out += ch
  }
  return out + quote
}

/** repr() of a JSON-like value (dict/list/str/int/float/bool/None). */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e16 ? String(v) : pyFloatStr(v)
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'string') return pyReprStr(v)
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']'
  if (typeof v === 'object') return '{' + Object.entries(v as object).map(([k, x]) => `${pyReprStr(k)}: ${pyRepr(x)}`).join(', ') + '}'
  return String(v)
}

/** rest_framework JSONEncoder for an aware datetime: isoformat(), "+00:00" written as "Z". */
export function drfPyDateTime(dt: PyDateTime | null): string | null {
  if (dt === null) return null
  const iso = pyIsoformat(dt)
  return iso.endsWith('+00:00') ? iso.slice(0, -6) + 'Z' : iso
}

/** Microseconds since the epoch of a timestamptz text / Date. */
export const instantUs = (raw: string | Date): bigint => tsKey(raw)

/** An instant (µs since epoch) as ISO text with microseconds, UTC (for SQL parameters). */
export function usIso(us: bigint): string {
  const ms = Number(us / 1000n)
  const micro = Number(((us % 1_000_000n) + 1_000_000n) % 1_000_000n)
  const d = new Date(ms)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}.${p(micro, 6)}+00:00`
}

/** A Date as µs since the epoch. */
export const dateUs = (d: Date): bigint => BigInt(d.getTime()) * 1000n

/** Membership in a Python set/frozenset port (Set or array). */
export function pyIn(container: unknown, value: unknown): boolean {
  if (container instanceof Set) return container.has(value)
  if (Array.isArray(container)) return container.includes(value)
  if (container && typeof container === 'object') return Object.prototype.hasOwnProperty.call(container, String(value))
  return false
}
