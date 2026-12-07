// Small Python stand-ins shared by the ported CRM product/combo/LadiPage reports (crm-products-b):
// truthiness that knows PyDecimal, Decimal(x) for report values, `0 + x` sums, copy.deepcopy for JSON-like
// reports, tuple ordering, the data of a DRF Response, and iteration over cpqc.converted() traces.
import { PyDecimal, pyFloatStr } from './crm-sheet-a-pydecimal.js'

/** bool(x): None/False/0/''/[]/{} and Decimal zero are falsy. */
export function truth(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false
  if (typeof v === 'number' && Number.isNaN(v)) return true // bool(float('nan')) is True
  if (typeof v === 'bigint') return v !== 0n
  if (v instanceof PyDecimal) return !v.isZero()
  if (Array.isArray(v)) return v.length > 0
  if (v instanceof Map || v instanceof Set) return v.size > 0
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.keys(v as object).length > 0
  return true
}

/** Decimal(x) for the values reports carry (str, int, Decimal; floats as Decimal(str(float)) never occur). */
export function dec(v: unknown): PyDecimal {
  if (v instanceof PyDecimal) return v
  if (typeof v === 'number') return PyDecimal.of(Number.isInteger(v) ? String(v) : pyFloatStr(v))
  if (typeof v === 'bigint') return PyDecimal.of(v)
  if (v === null || v === undefined) throw new TypeError("conversion from NoneType to Decimal is not supported")
  return PyDecimal.of(String(v))
}

/** `(current or 0) + Decimal(amount)`: int 0 + Decimal keeps Python's exponent rules. */
export function addOrZero(current: PyDecimal | null | undefined, amount: unknown): PyDecimal {
  const base = current !== null && current !== undefined && truth(current) ? current : PyDecimal.of('0')
  return base.add(dec(amount))
}

/** sum(values, Decimal(0)) */
export function decSum(values: Iterable<unknown>): PyDecimal {
  let total = PyDecimal.of('0')
  for (const v of values) total = total.add(dec(v))
  return total
}

/** Decimal(a) == Decimal(b) with None == None. */
export function decEq(a: unknown, b: unknown): boolean {
  const x = a === null || a === undefined ? null : dec(a)
  const y = b === null || b === undefined ? null : dec(b)
  if (x === null || y === null) return x === y
  return x.eq(y)
}

/** copy.deepcopy for JSON-like report data (PyDecimal values are immutable and kept). */
export function deepcopy<T>(v: T, memo = new Map<unknown, unknown>()): T {
  if (Array.isArray(v) || (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)) {
    if (memo.has(v)) return memo.get(v) as T
    const out: any = Array.isArray(v) ? [] : {}
    memo.set(v, out)
    for (const [k, x] of Object.entries(v as object)) out[k] = deepcopy(x, memo)
    return out
  }
  return v
}

/** Python ordering of tuples of str/int/bool/Decimal (None only compares equal to None). */
export function tupleCmp(a: unknown[], b: unknown[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i]
    let c = 0
    if (x instanceof PyDecimal || y instanceof PyDecimal) c = dec(x).cmp(dec(y))
    else if (typeof x === 'boolean' || typeof y === 'boolean' || typeof x === 'number' || typeof y === 'number') c = Math.sign(Number(x) - Number(y))
    else if (x === y) c = 0
    else if (x === null || x === undefined || y === null || y === undefined) throw new TypeError("'<' not supported between instances")
    else c = String(x) < String(y) ? -1 : 1
    if (c) return c
  }
  return a.length - b.length
}

/** response.data of a DRF Response returned by a (decorated) view method. */
export function responseData(r: any): any {
  if (r && typeof r === 'object' && 'body' in r && 'status' in r && 'headers' in r) return r.body
  if (r && typeof r === 'object' && 'data' in r && 'status_code' in r) return r.data
  return r
}

/** Iterate cpqc.converted() traces ({(employee, day): entries}) as [employee, day, entries], whatever map shape
 * the cpqc port uses: a Map or object keyed "<employee>|<day>" (manual_ad_cost.cell_key) or a Map keyed by tuples. */
export function traceItems(traces: any): [string, string, any[]][] {
  const out: [string, string, any[]][] = []
  if (!traces) return out
  const split = (k: unknown): [string, string] => {
    if (Array.isArray(k)) return [String(k[0]), String(k[1])]
    const s = String(k), i = s.lastIndexOf('|')
    return [s.slice(0, i), s.slice(i + 1)]
  }
  const entries: Iterable<[unknown, any]> = traces instanceof Map ? traces.entries() : Object.entries(traces)
  for (const [k, v] of entries) {
    const [e, d] = split(k)
    out.push([e, d, v])
  }
  return out
}
