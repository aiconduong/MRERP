// Small Python stand-ins shared by the POS re-read management commands (key crm-pos-b).
import { ApiError } from '../http/errors.js'
import { PyDecimal } from './crm-sheet-a-pydecimal.js'

/** Counter.most_common(n): count descending, ties in first-insertion order (Python's sort is stable). */
export function mostCommon<K>(counter: Map<K, number>, n?: number): [K, number][] {
  const out = [...counter.entries()].sort((a, b) => b[1] - a[1])
  return n === undefined ? out : out.slice(0, n)
}

/** counter[key] += by */
export function bump<K>(counter: Map<K, number>, key: K, by = 1): void {
  counter.set(key, (counter.get(key) ?? 0) + by)
}

/** except rest_framework.exceptions.ValidationError (DRF ParseError is a 400 too, but not a ValidationError). */
export function isDrfValidationError(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 400 && e.code !== 'parse_error'
}

/** repr(str) */
export function pyReprStr(s: string): string {
  if (s.includes("'") && !s.includes('"')) return `"${s.replace(/\\/g, '\\\\')}"`
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** str(dict) of a {str: int} dict, insertion order. */
export function pyDictReprStrInt(d: Map<string, number>): string {
  return '{' + [...d.entries()].map(([k, v]) => `${pyReprStr(k)}: ${v}`).join(', ') + '}'
}

/** format(Decimal, ',.0f'): ROUND_HALF_EVEN to an integer, thousands separated by ','. */
export function pyFormatThousands0f(d: PyDecimal): string {
  const q = d.quantize('1', 'ROUND_HALF_EVEN').toFixedPy()
  const neg = q.startsWith('-')
  const digits = neg ? q.slice(1) : q
  return (neg ? '-' : '') + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** format(Decimal, 'g') with no precision (as CPython's Decimal.__format__). */
export function pyDecimalFormatG(d: PyDecimal): string {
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

/** datetime.combine(day, time.min, ZoneInfo('Asia/Ho_Chi_Minh')) as epoch milliseconds (fixed +07:00). */
export function hcmMidnightMs(day: string): number {
  return Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) - 7 * 3_600_000
}

/** django.db.models.ProtectedError */
export class ProtectedError extends Error {
  constructor() { super('protected'); this.name = 'ProtectedError' }
}
