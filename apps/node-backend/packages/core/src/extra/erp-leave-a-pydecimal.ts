// Minimal Python decimal.Decimal (default context: prec 28, ROUND_HALF_EVEN) that keeps the exponent, so str()
// matches Python exactly ("26.0" stays "26.0", "0.50" + "1" == "1.50"). Only what the ported modules need:
// parsing, str(), comparison, +, -, / and as_tuple().exponent. decimal.js normalises trailing zeros, hence this.

const PREC = 28

export class InvalidOperation extends Error {
  constructor(msg = 'decimal.InvalidOperation') { super(msg) }
}

export class PyDecimal {
  /** sign 0 positive / 1 negative, coefficient digits, exponent; special: 'n' NaN, 'N' sNaN, 'F' infinity */
  constructor(readonly sign: 0 | 1, readonly coeff: bigint, readonly exp: number, readonly special: '' | 'n' | 'N' | 'F' = '') {}

  /** Decimal(value): str (Python grammar, underscores and surrounding whitespace allowed), int (number/bigint). */
  static of(value: string | number | bigint | PyDecimal): PyDecimal {
    if (value instanceof PyDecimal) return value
    if (typeof value === 'bigint') return new PyDecimal(value < 0n ? 1 : 0, value < 0n ? -value : value, 0)
    if (typeof value === 'number') {
      if (!Number.isInteger(value)) throw new Error('PyDecimal.of(number) only accepts Python ints; pass the str() of a float.')
      return PyDecimal.of(BigInt(value))
    }
    const s = value.trim().replace(/_/g, '')
    const m = /^([-+])?(?:(?=\d|\.\d)(\d*)(?:\.(\d*))?(?:E([-+]?\d+))?|(Inf(?:inity)?)|(s)?NaN(\d*))$/i.exec(s)
    if (!m) throw new InvalidOperation('Invalid literal for Decimal')
    const sign = m[1] === '-' ? 1 : 0
    if (m[5]) return new PyDecimal(sign, 0n, 0, 'F')
    if (m[0].toLowerCase().includes('nan')) return new PyDecimal(sign, 0n, 0, m[6] ? 'N' : 'n')
    const intpart = m[2] ?? '', frac = m[3] ?? ''
    const exp = Number(m[4] ?? '0') - frac.length
    return new PyDecimal(sign, BigInt((intpart + frac) || '0'), exp)
  }

  /** Decimal(float): the exact binary value (Decimal(0.1) == 0.1000000000000000055511151231257827...). */
  static fromFloat(n: number): PyDecimal {
    if (Number.isNaN(n)) return new PyDecimal(0, 0n, 0, 'n')
    if (!Number.isFinite(n)) return new PyDecimal(n < 0 ? 1 : 0, 0n, 0, 'F')
    if (Number.isInteger(n)) return PyDecimal.of(BigInt(n))
    const view = new DataView(new ArrayBuffer(8))
    view.setFloat64(0, n)
    const bits = view.getBigUint64(0)
    const sign = Number(bits >> 63n) as 0 | 1
    const e = Number((bits >> 52n) & 0x7ffn)
    let mant = bits & ((1n << 52n) - 1n)
    let exp2: number
    if (e === 0) exp2 = -1074; else { mant |= 1n << 52n; exp2 = e - 1075 }
    while (mant % 2n === 0n && exp2 < 0) { mant /= 2n; exp2++ }
    // mant * 2^exp2 with exp2 < 0  ==  mant * 5^-exp2 * 10^exp2
    return new PyDecimal(sign, mant * 5n ** BigInt(-exp2), exp2)
  }

  /** Decimal(x) for JSON-ish values: str, int (bigint or integral number) and float. */
  static from(value: unknown): PyDecimal {
    if (value instanceof PyDecimal) return value
    if (typeof value === 'bigint') return PyDecimal.of(value)
    if (typeof value === 'number') return Number.isInteger(value) ? PyDecimal.of(BigInt(value)) : PyDecimal.fromFloat(value)
    if (typeof value === 'boolean') return PyDecimal.of(value ? 1n : 0n)
    if (typeof value === 'string') return PyDecimal.of(value)
    throw new TypeError(`conversion from ${value === null ? 'NoneType' : typeof value} to Decimal is not supported`)
  }

  isFinite() { return this.special === '' }
  isZero() { return this.isFinite() && this.coeff === 0n }
  /** as_tuple().exponent */
  get exponent() { return this.exp }

  private digits() { return this.coeff.toString() }

  /** str(Decimal) */
  toString(): string {
    const sign = this.sign ? '-' : ''
    if (this.special === 'F') return sign + 'Infinity'
    if (this.special === 'n') return sign + 'NaN'
    if (this.special === 'N') return sign + 'sNaN'
    const int = this.digits()
    const leftdigits = this.exp + int.length
    let dotplace: number
    if (this.exp <= 0 && leftdigits > -6) dotplace = leftdigits
    else dotplace = 1
    let intpart: string, fracpart: string
    if (dotplace <= 0) { intpart = '0'; fracpart = '.' + '0'.repeat(-dotplace) + int }
    else if (dotplace >= int.length) { intpart = int + '0'.repeat(dotplace - int.length); fracpart = '' }
    else { intpart = int.slice(0, dotplace); fracpart = '.' + int.slice(dotplace) }
    const e = leftdigits === dotplace ? '' : 'E' + (leftdigits - dotplace >= 0 ? '+' : '') + String(leftdigits - dotplace)
    return sign + intpart + fracpart + e
  }

  toJSON() { return this.toString() }

  private requireFinite() { if (!this.isFinite()) throw new InvalidOperation('Operation on a special Decimal') }

  /** Numeric comparison: -1, 0, 1 (raises on NaN like Python's ordering operators). */
  cmp(other: PyDecimal | number | bigint | string): number {
    const o = PyDecimal.of(other as any)
    if (this.special === 'n' || this.special === 'N' || o.special === 'n' || o.special === 'N') throw new InvalidOperation('comparison involving NaN')
    if (this.special === 'F' || o.special === 'F') {
      const a = this.special === 'F' ? (this.sign ? -Infinity : Infinity) : 0
      const b = o.special === 'F' ? (o.sign ? -Infinity : Infinity) : 0
      if (this.special !== 'F') return -Math.sign(b)
      if (o.special !== 'F') return Math.sign(a)
      return a === b ? 0 : a < b ? -1 : 1
    }
    const e = Math.min(this.exp, o.exp)
    const a = (this.sign ? -1n : 1n) * this.coeff * 10n ** BigInt(this.exp - e)
    const b = (o.sign ? -1n : 1n) * o.coeff * 10n ** BigInt(o.exp - e)
    return a === b ? 0 : a < b ? -1 : 1
  }
  lt(o: PyDecimal | number | bigint | string) { return this.cmp(o) < 0 }
  gt(o: PyDecimal | number | bigint | string) { return this.cmp(o) > 0 }
  eq(o: PyDecimal | number | bigint | string) { return this.cmp(o) === 0 }

  /** Decimal._fix with the default context (precision only; exponent limits are never reached here). */
  static fix(sign: 0 | 1, coeff: bigint, exp: number): PyDecimal {
    let digits = coeff.toString()
    if (digits.length <= PREC) return new PyDecimal(sign, coeff, exp)
    const drop = digits.length - PREC
    const div = 10n ** BigInt(drop)
    let q = coeff / div
    const r = coeff % div
    const half = div / 2n
    if (r > half || (r === half && q % 2n === 1n)) q += 1n
    exp += drop
    digits = q.toString()
    if (digits.length > PREC) { q /= 10n; exp += 1 }
    return new PyDecimal(sign, q, exp)
  }

  add(other: PyDecimal | number | bigint | string): PyDecimal {
    const o = PyDecimal.of(other as any)
    this.requireFinite(); o.requireFinite()
    const e = Math.min(this.exp, o.exp)
    const a = (this.sign ? -1n : 1n) * this.coeff * 10n ** BigInt(this.exp - e)
    const b = (o.sign ? -1n : 1n) * o.coeff * 10n ** BigInt(o.exp - e)
    const s = a + b
    if (s === 0n) return PyDecimal.fix(this.sign && o.sign ? 1 : 0, 0n, e)
    return PyDecimal.fix(s < 0n ? 1 : 0, s < 0n ? -s : s, e)
  }

  neg(): PyDecimal { return new PyDecimal(this.sign ? 0 : 1, this.coeff, this.exp, this.special) }
  sub(other: PyDecimal | number | bigint | string): PyDecimal { return this.add(PyDecimal.of(other as any).neg()) }

  /** Decimal.__truediv__ */
  div(other: PyDecimal | number | bigint | string): PyDecimal {
    const o = PyDecimal.of(other as any)
    this.requireFinite(); o.requireFinite()
    if (o.coeff === 0n) throw new InvalidOperation('division by zero')
    const sign = (this.sign ^ o.sign) as 0 | 1
    if (this.coeff === 0n) return PyDecimal.fix(sign, 0n, this.exp - o.exp)
    const shift = o.digits().length - this.digits().length + PREC + 1
    let exp = this.exp - o.exp - shift
    let coeff: bigint, remainder: bigint
    if (shift >= 0) { coeff = (this.coeff * 10n ** BigInt(shift)) / o.coeff; remainder = (this.coeff * 10n ** BigInt(shift)) % o.coeff }
    else { const d = o.coeff * 10n ** BigInt(-shift); coeff = this.coeff / d; remainder = this.coeff % d }
    if (remainder !== 0n) {
      if (coeff % 5n === 0n) coeff += 1n
    } else {
      const ideal = this.exp - o.exp
      while (exp < ideal && coeff % 10n === 0n) { coeff /= 10n; exp += 1 }
    }
    return PyDecimal.fix(sign, coeff, exp)
  }
}

/** Python min()/max() over Decimals: the first of equal items wins. */
export function pyMin<T extends PyDecimal>(...items: T[]): T {
  let best = items[0]
  for (const x of items.slice(1)) if (x.lt(best)) best = x
  return best
}
export function pyMax<T extends PyDecimal>(...items: T[]): T {
  let best = items[0]
  for (const x of items.slice(1)) if (x.gt(best)) best = x
  return best
}
