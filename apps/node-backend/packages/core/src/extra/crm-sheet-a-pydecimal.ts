// Python decimal.Decimal stand-in that keeps the exponent (trailing zeros), like Python does:
// Decimal('1.50') + Decimal('1') == Decimal('2.50'), str() and format(x, 'f') identical to CPython.
// decimal.js normalises trailing zeros away, so it cannot reproduce str(Decimal) output.
// Supports what the ported Sheet code needs: parse, add/sub/mul with a context precision (ROUND_HALF_EVEN),
// quantize (HALF_EVEN / HALF_UP), compare, str, format 'f'.

export type PyRounding = 'ROUND_HALF_EVEN' | 'ROUND_HALF_UP'

/** decimal.InvalidOperation (conversion syntax, etc.). Not a ValueError in Python. */
export class PyInvalidOperation extends Error {
  constructor(msg = 'decimal.InvalidOperation') { super(msg); this.name = 'InvalidOperation' }
}

export class PyDecimal {
  /** sign 1 = negative; coef >= 0; special: NaN / sNaN / Infinity. */
  constructor(readonly sign: 0 | 1, readonly coef: bigint, readonly exp: number, readonly special: null | 'NaN' | 'sNaN' | 'Inf' = null) {}

  /** Decimal(str) — Python syntax: optional sign, digits with '.', exponent, NaN/Infinity, surrounding whitespace, '_' between digits. */
  static of(value: string | number | bigint | PyDecimal): PyDecimal {
    if (value instanceof PyDecimal) return value
    if (typeof value === 'bigint') return new PyDecimal(value < 0n ? 1 : 0, value < 0n ? -value : value, 0)
    if (typeof value === 'number') {
      if (Number.isInteger(value)) return PyDecimal.of(BigInt(value))
      // Decimal(str(float)) as the Python code does (it never passes floats directly).
      return PyDecimal.of(pyFloatStr(value))
    }
    const s = value.trim().replace(/(?<=\d)_(?=\d)/g, '')
    const m = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s)
    if (m) {
      const sign = m[1] === '-' ? 1 : 0
      const whole = m[2] ?? '', frac = m[3] ?? m[4] ?? ''
      const digits = (whole + frac) || '0'
      return new PyDecimal(sign, BigInt(digits), Number(m[5] ?? 0) - frac.length)
    }
    const sp = /^([+-])?(nan|snan|inf|infinity)(\d*)$/i.exec(s)
    if (sp) {
      const sign = sp[1] === '-' ? 1 : 0
      const w = sp[2].toLowerCase()
      if (w.startsWith('inf') && !sp[3]) return new PyDecimal(sign, 0n, 0, 'Inf')
      if (w === 'nan') return new PyDecimal(sign, BigInt(sp[3] || '0'), 0, 'NaN')
      if (w === 'snan') return new PyDecimal(sign, BigInt(sp[3] || '0'), 0, 'sNaN')
    }
    throw new PyInvalidOperation(`[<class 'decimal.ConversionSyntax'>]`)
  }

  isFinite() { return this.special === null }
  isZero() { return this.special === null && this.coef === 0n }
  get digits() { return this.coef.toString() }
  /** adjusted() exponent */
  adjusted() { return this.exp + this.digits.length - 1 }

  private needFinite() { if (this.special) throw new PyInvalidOperation('[<class \'decimal.InvalidOperation\'>]') }

  /** Python Decimal.__str__ (to_sci_string). */
  toString(): string {
    const sign = this.sign ? '-' : ''
    if (this.special === 'Inf') return sign + 'Infinity'
    if (this.special === 'NaN') return sign + 'NaN' + (this.coef ? this.coef.toString() : '')
    if (this.special === 'sNaN') return sign + 'sNaN' + (this.coef ? this.coef.toString() : '')
    const d = this.digits
    const left = this.exp + d.length
    const dot = this.exp <= 0 && left > -6 ? left : 1
    let intpart: string, fracpart: string
    if (dot <= 0) { intpart = '0'; fracpart = '.' + '0'.repeat(-dot) + d }
    else if (dot >= d.length) { intpart = d + '0'.repeat(dot - d.length); fracpart = '' }
    else { intpart = d.slice(0, dot); fracpart = '.' + d.slice(dot) }
    const e = left === dot ? '' : 'E' + (left - dot >= 0 ? '+' : '') + String(left - dot)
    return sign + intpart + fracpart + e
  }

  /** format(x, 'f') */
  toFixedPy(): string {
    if (this.special === 'Inf') return (this.sign ? '-' : '') + 'inf'
    if (this.special) return (this.sign ? '-' : '') + 'nan'
    let self: PyDecimal = this
    if (self.coef === 0n && self.exp > 0) self = new PyDecimal(self.sign, 0n, 0)
    const d = self.digits
    const dot = self.exp + d.length
    let intpart: string, fracpart: string
    if (dot < 0) { intpart = '0'; fracpart = '0'.repeat(-dot) + d }
    else if (dot > d.length) { intpart = d + '0'.repeat(dot - d.length); fracpart = '' }
    else { intpart = d.slice(0, dot) || '0'; fracpart = d.slice(dot) }
    return (self.sign ? '-' : '') + intpart + (fracpart ? '.' + fracpart : '')
  }

  /** a.compare(b): -1 / 0 / 1 (finite and infinities; NaN raises like Python's ordering ops). */
  cmp(other: PyDecimal | string | number): number {
    const b = PyDecimal.of(other as any)
    if (this.special === 'NaN' || this.special === 'sNaN' || b.special === 'NaN' || b.special === 'sNaN') throw new PyInvalidOperation('comparison involving NaN')
    const inf = (x: PyDecimal) => x.special === 'Inf' ? (x.sign ? -1 : 1) : 0
    if (inf(this) || inf(b)) return Math.sign(inf(this) - inf(b))
    const e = Math.min(this.exp, b.exp)
    const av = (this.sign ? -1n : 1n) * this.coef * 10n ** BigInt(this.exp - e)
    const bv = (b.sign ? -1n : 1n) * b.coef * 10n ** BigInt(b.exp - e)
    return av < bv ? -1 : av > bv ? 1 : 0
  }
  eq(o: PyDecimal | string | number) {
    const b = PyDecimal.of(o as any)
    if (this.special === 'NaN' || this.special === 'sNaN' || b.special === 'NaN' || b.special === 'sNaN') return false
    return this.cmp(b) === 0
  }
  lt(o: PyDecimal | string | number) { return this.cmp(o) < 0 }
  le(o: PyDecimal | string | number) { return this.cmp(o) <= 0 }
  gt(o: PyDecimal | string | number) { return this.cmp(o) > 0 }
  ge(o: PyDecimal | string | number) { return this.cmp(o) >= 0 }

  abs(): PyDecimal { return new PyDecimal(0, this.coef, this.exp, this.special) }
  neg(): PyDecimal { return new PyDecimal(this.sign ? 0 : 1, this.coef, this.exp, this.special) }

  /** a + b with the context precision (default 28), ROUND_HALF_EVEN. */
  add(other: PyDecimal | string | number, prec = 28): PyDecimal {
    const b = PyDecimal.of(other as any)
    this.needFinite(); b.needFinite()
    const e = Math.min(this.exp, b.exp)
    const av = (this.sign ? -1n : 1n) * this.coef * 10n ** BigInt(this.exp - e)
    const bv = (b.sign ? -1n : 1n) * b.coef * 10n ** BigInt(b.exp - e)
    const r = av + bv
    const sign: 0 | 1 = r < 0n ? 1 : r > 0n ? 0 : (this.sign && b.sign ? 1 : 0)
    return roundPrec(new PyDecimal(sign, r < 0n ? -r : r, e), prec)
  }
  sub(other: PyDecimal | string | number, prec = 28): PyDecimal { return this.add(PyDecimal.of(other as any).neg(), prec) }
  mul(other: PyDecimal | string | number, prec = 28): PyDecimal {
    const b = PyDecimal.of(other as any)
    this.needFinite(); b.needFinite()
    return roundPrec(new PyDecimal((this.sign ^ b.sign) as 0 | 1, this.coef * b.coef, this.exp + b.exp), prec)
  }

  /** quantize(Decimal(q), rounding) — raises InvalidOperation when the result exceeds the precision. */
  quantize(q: PyDecimal | string, rounding: PyRounding = 'ROUND_HALF_EVEN', prec = 28): PyDecimal {
    this.needFinite()
    const target = PyDecimal.of(q).exp
    const out = rescale(this, target, rounding)
    if (out.digits.length > prec) throw new PyInvalidOperation('[<class \'decimal.InvalidOperation\'>]')
    return out
  }
}

function rescale(d: PyDecimal, exp: number, rounding: PyRounding): PyDecimal {
  if (exp <= d.exp) return new PyDecimal(d.sign, d.coef * 10n ** BigInt(d.exp - exp), exp)
  const div = 10n ** BigInt(exp - d.exp)
  let q = d.coef / div
  const rem = d.coef % div
  const twice = rem * 2n
  if (twice > div || (twice === div && (rounding === 'ROUND_HALF_UP' || q % 2n === 1n))) q += 1n
  return new PyDecimal(d.sign, q, exp)
}

function roundPrec(d: PyDecimal, prec: number): PyDecimal {
  const n = d.digits.length
  if (n <= prec) return d
  return rescale(d, d.exp + (n - prec), 'ROUND_HALF_EVEN')
}

/** sum(values, Decimal(0)) */
export function pySum(values: Iterable<PyDecimal | string>, prec = 28): PyDecimal {
  let total = PyDecimal.of('0')
  for (const v of values) total = total.add(PyDecimal.of(v as any), prec)
  return total
}

/** Python str(float) (repr): shortest round-trip, exponent form outside 1e-4 <= |x| < 1e16. */
export function pyFloatStr(x: number): string {
  if (Number.isNaN(x)) return 'nan'
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf'
  if (Number.isInteger(x) && Math.abs(x) < 1e16) return x.toFixed(1)
  const a = Math.abs(x)
  if (a >= 1e-4 && a < 1e16) return String(x)
  const [m, e] = x.toExponential().split('e')
  const n = Number(e)
  return `${m}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
}
