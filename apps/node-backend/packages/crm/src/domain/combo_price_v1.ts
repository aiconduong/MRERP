// crm_domain/combo_price_v1.py — frozen v1 extraction rules, also used by migration 0018.
// Python `re` on str: \d is any Unicode decimal digit, \s is str.isspace(); re.I folds case like JS 'iu'.
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PY_SPACE } from '../../../core/src/extra/crm-core-urllib.js'

export const CURRENCIES = ['PHP', 'VND', 'USD', 'THB', 'MYR', 'SGD', 'EUR', 'GBP', 'IDR'] as const

const D = String.raw`\p{Nd}`
const S = `[${PY_SPACE}]`

/** Unicode decimal digits -> ASCII (Python Decimal() accepts any Nd digit). Nd digits come in runs of 0..9. */
export function ascii_digits(text: string): string {
  return text.replace(/\p{Nd}/gu, ch => {
    let cp = ch.codePointAt(0)!
    if (cp >= 0x30 && cp <= 0x39) return ch
    let start = cp
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--
    return String((cp - start) % 10)
  })
}

const full = (re: string, flags = 'u') => new RegExp(`^(?:${re})$`, flags)
const THOUSANDS = full(`${D}{1,3}([.,]${D}{3})+`)
const THOUSANDS_CENTS = full(String.raw`${D}{1,3}(,${D}{3})+\.${D}{1,2}`)
const PLAIN = full(String.raw`${D}+(\.${D}{1,2})?`)
const LIMIT = PyDecimal.of('10000000000000000')

export function amount(text: string): string {
  if (THOUSANDS.test(text)) text = text.replace(/,/g, '').replace(/\./g, '')
  else if (THOUSANDS_CENTS.test(text)) text = text.replace(/,/g, '')
  else if (!PLAIN.test(text)) throw new Error('Ambiguous amount')
  const value = PyDecimal.of(ascii_digits(text))
  if (value.lt('0') || value.ge(LIMIT)) throw new Error('Amount outside range')
  return value.quantize('.01').toFixedPy()
}

const NUM = `([${D}.,]+)`
const CUR = `(${CURRENCIES.join('|')})`
const PACKAGE = full(`${NUM}${S}*${CUR}(?:${S}*([+,])${S}*(?:(free${S}+shipping)(?:${S}+COD)?|${NUM}${S}*${CUR}${S}+shipping(?:${S}+COD)?))?${S}*`, 'iu')
const STRIP = new RegExp(`^${S}+|${S}+$`, 'gu')

export interface ComboPrice { amount: string | null; currency: string | null; shipping: string | null; source: string }

export function extract(pkg: unknown): ComboPrice {
  const unknown: ComboPrice = { amount: null, currency: null, shipping: null, source: 'unresolved' }
  if (typeof pkg !== 'string' || pkg.split('=').length - 1 !== 1) return unknown
  const tail = pkg.slice(pkg.indexOf('=') + 1).replace(STRIP, '')
  const match = PACKAGE.exec(tail)
  if (!match) return unknown
  try {
    const currency = match[2].toUpperCase()
    if (match[6] && match[6].toUpperCase() !== currency) return unknown
    return {
      amount: amount(match[1]), currency,
      shipping: match[4] ? '0.00' : match[5] ? amount(match[5]) : null,
      source: 'package_v1',
    }
  } catch {
    return unknown
  }
}
