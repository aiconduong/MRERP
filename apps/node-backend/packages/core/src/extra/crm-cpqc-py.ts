// Small Python stand-ins used by the ported CRM CPQC modules (crm-cpqc): Decimal division with a context
// precision, json.dumps(sort_keys=True) with Python's default separators, sha256 hex, tuple ordering, uuid parsing.
import { createHash } from 'node:crypto'
import { PyDecimal } from './crm-sheet-a-pydecimal.js'

/** Decimal a / b under localcontext(prec) (ROUND_HALF_EVEN), with CPython's ideal-exponent rule for exact results. */
export function pyDiv(a: PyDecimal, b: PyDecimal, prec = 28): PyDecimal {
  if (!a.isFinite() || !b.isFinite()) throw new Error('decimal.InvalidOperation')
  if (b.isZero()) throw new Error('decimal.DivisionByZero')
  const sign = (a.sign ^ b.sign) as 0 | 1
  if (a.isZero()) return new PyDecimal(sign, 0n, a.exp - b.exp)
  const la = a.digits.length, lb = b.digits.length
  const shift = lb - la + prec + 1
  let exp = a.exp - b.exp - shift
  let coeff: bigint, rem: bigint
  if (shift >= 0) { const n = a.coef * 10n ** BigInt(shift); coeff = n / b.coef; rem = n % b.coef }
  else { const d = b.coef * 10n ** BigInt(-shift); coeff = a.coef / d; rem = a.coef % d }
  if (rem !== 0n) {
    if (coeff % 5n === 0n) coeff += 1n
  } else {
    const ideal = a.exp - b.exp
    while (exp < ideal && coeff % 10n === 0n) { coeff /= 10n; exp += 1 }
  }
  // _fix: round to the context precision.
  return roundTo(new PyDecimal(sign, coeff, exp), prec)
}

function roundTo(d: PyDecimal, prec: number): PyDecimal {
  const n = d.digits.length
  if (n <= prec) return d
  const drop = n - prec
  const div = 10n ** BigInt(drop)
  let q = d.coef / div
  const twice = (d.coef % div) * 2n
  if (twice > div || (twice === div && q % 2n === 1n)) q += 1n
  return new PyDecimal(d.sign, q, d.exp + drop)
}

/** json.dumps(value, sort_keys=...) with ensure_ascii=True and the default ', ' / ': ' separators. */
export function pyJsonDumps(value: unknown, { sort_keys = false } = {}): string {
  const esc = (s: string) => JSON.stringify(s).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  const enc = (v: unknown): string => {
    if (v === null || v === undefined) return 'null'
    if (typeof v === 'string') return esc(v)
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : (Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    if (typeof v === 'bigint') return v.toString()
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (v instanceof PyDecimal) return esc(v.toString())
    if (Array.isArray(v)) return '[' + v.map(enc).join(', ') + ']'
    const entries = Object.entries(v as object)
    if (sort_keys) entries.sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    return '{' + entries.map(([k, x]) => `${esc(k)}: ${enc(x)}`).join(', ') + '}'
  }
  return enc(value)
}

export const sha256hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

/** Python ordering of tuples/lists of strings and numbers. */
export function pyCmp(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = pyCmp(a[i], b[i])
      if (c) return c
    }
    return a.length - b.length
  }
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : a > b ? 1 : 0
  if (a instanceof PyDecimal && b instanceof PyDecimal) return a.cmp(b)
  return (a as any) < (b as any) ? -1 : (a as any) > (b as any) ? 1 : 0
}

/** str(uuid.UUID(str(value))) or null on ValueError/TypeError. */
export function pyUuidOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  let s = String(value).trim().replace('urn:', '').replace('uuid:', '')
  s = s.replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(s)) return null
  s = s.toLowerCase()
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}

/** uuid.uuid5(namespace, name) */
export function uuid5(namespace: string, name: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex')
  const h = createHash('sha1').update(Buffer.concat([ns, Buffer.from(name, 'utf8')])).digest()
  const b = h.subarray(0, 16)
  b[6] = (b[6] & 0x0f) | 0x50
  b[8] = (b[8] & 0x3f) | 0x80
  const x = b.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

export const NAMESPACE_URL = '6ba7b811-9dad-11d1-80b4-00c04fd430c8'
