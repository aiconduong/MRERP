// Port of crm_domain/webcake_form_mapping.py.
// Versioned normalization of selected Webcake fields; never scrape a page.
// No field ID implies a business meaning. Unknown products remain unresolved.
// All amounts are strings in the persisted result and Decimal during arithmetic.
// Python `re` on str is Unicode-aware (\w, \d, \s, \b); the patterns below spell those classes out for JS.
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { RE_D as D, RE_S as S, RE_W_CHARS as WC, isDict, pyCasefold, pyGet, pyJsonDumpsU, pyLen, pyStr, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { FOREIGN, unit_currency } from './currencies.js'
import { normalize_books } from './webcake_team_mapping.js'

export const VERSION = 'webcake-selected-v1'
export const PLACEHOLDERS = new Set(['product', 'currency', 'combo', 'undefined', 'null', 'none'])

/** (?<!\w)  /  (?!\w) — Python's \b next to a word character. */
const NW_BEFORE = `(?<![${WC}])`
const NW_AFTER = `(?![${WC}])`

export function text(value: unknown): string {
  return typeof value === 'string' && !PLACEHOLDERS.has(pyCasefold(pyStrip(value))) ? pyStrip(value) : ''
}

class InvalidExtendedFields extends Error {
  constructor() { super('invalid_extended_fields'); this.name = 'ValueError' }
}

/** Bound depth, leaves and bytes before storage; fields may contain PII. */
export function validate_fields(value: unknown): void {
  if (!(isDict(value) || Array.isArray(value)) || Buffer.byteLength(pyJsonDumpsU(value), 'utf8') > 8000) throw new InvalidExtendedFields()
  let count = 0
  const visit = (node: unknown, depth = 0): void => {
    count += 1
    if (depth > 5 || count > 150) throw new InvalidExtendedFields()
    if (isDict(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (typeof k !== 'string' || pyLen(k) > 100) throw new InvalidExtendedFields()
        visit(v, depth + 1)
      }
    } else if (Array.isArray(node)) {
      for (const v of node) visit(v, depth + 1)
    } else if (node !== null && node !== undefined && (!['string', 'number', 'boolean'].includes(typeof node) || pyLen(pyStr(node)) > 1500)) {
      throw new InvalidExtendedFields()
    }
  }
  visit(value)
}

const LIMIT = PyDecimal.of('1e16')
const CENT = PyDecimal.of('.01')

/** money(value): a finite, non-negative Decimal below 1e16 with at most 2 decimals, else null. */
export function money(value: unknown): PyDecimal | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  if (typeof value === 'object' && !(value instanceof PyDecimal)) return null // str(dict/list) is not a number
  try {
    const n = PyDecimal.of(value instanceof PyDecimal ? value.toString() : typeof value === 'number' ? value : String(value))
    return n.isFinite() && n.ge(0) && n.lt(LIMIT) && n.eq(n.quantize(CENT)) ? n : null
  } catch {
    return null
  }
}

// ADR-0108: every currency of currencies.UNITS (RM, MYR, ฿, THB, S$…), not only PHP/USD/VND.
export const _TOKEN = new RegExp(
  `(?<![${WC}.,])(?<n>${D}+(?:[.,]${D}+)*)${S}*(?<u>k|nghìn|ngàn|vnd|vnđ|đồng|đ|php|pesos?|myr|ringgit|rm|thb|baht|sgd|s\\$|idr|rp|eur|gbp|usd|₱|฿|€|£|\\$)${NW_AFTER}`,
  'giu')

export function token_amount(match: RegExpMatchArray): PyDecimal | null {
  let n = match.groups!.n
  const unit = pyCasefold(match.groups!.u)
  if (['k', 'nghìn', 'ngàn'].includes(unit)) {
    if (!new RegExp(`^${D}+(?:[.,]${D}{1,2})?$`, 'u').test(n)) return null
    try { return money(PyDecimal.of(n.replace(/,/g, '.')).mul(1000)) } catch { return null }
  }
  if (new RegExp(`^${D}{1,3}(?:[.,]${D}{3})+$`, 'u').test(n)) n = n.replace(/\./g, '').replace(/,/g, '')
  else if (n.includes(',')) n = n.replace(/,/g, '.')
  return money(n)
}

const COLON = new RegExp(`:${S}*(?:[₱$฿]${S}*)?${D}`, 'u')
const PRICE_WORD = new RegExp(`(?:${NW_BEFORE}giá${NW_AFTER}|=)`, 'iu')
const LEADING_SYMBOL = new RegExp(`(?<![A-Za-z])(S\\$|RM|Rp|₱|฿|€|£|\\$)${S}*(${D}+(?:[.,]${D}+)*)(?![${WC}])`, 'gu')
const CASH_ON_DELIVERY = new RegExp(`${S}*[•·|]${S}*cash${S}+on${S}+delivery\\.?${S}*(?=\\n?$)`, 'giu')
const SELLING_NOTE = new RegExp(`${S}*\\(|${S}+-${S}+|${S}*[✅✔🔥🎁💎🥉]`, 'u')
const INVALID = new RegExp(`${NW_BEFORE}(?:từ|đến|hoặc|cũ|còn|giảm|was|now|or)${NW_AFTER}|[-–]${S}*${D}`, 'iu')
const FREE = new RegExp(`miễn${S}*(?:phí${S}*)?ship|free${S}*(?:fee${S}*)?ship(?:p?ing)?${NW_AFTER}|freeship`, 'iu')
const SHIP_LABEL = `${S}*(?:phí${S}*|fee${S}*)?(?:ship|shipping)(?:${S}*fee)?(?:${S}+COD)?${S}*[).]*${S}*`
const SHIP_TOKEN = new RegExp(`^(?:${SHIP_LABEL})$`, 'iu')
const BARE_SHIP = new RegExp(`^(?:${S}*\\+${S}*(${D}{1,4})${SHIP_LABEL})$`, 'iu')
const SHIP_NEAR_NUMBER = new RegExp(`${D}${S}*(?:[a-z₱$]{1,3}${S}*)?(?:fee${S}*)?ship`, 'iu')

export interface Combo { combo: string; currency: string; amount: string | null; shipping: string | null; ambiguous: boolean }

export function parse_combo(value: unknown): Combo | null {
  const s = text(value)
  // An amount alone or a size label is not a selected purchase.
  // 'Buy 1 PCS: 550 PHP + …' (EDU food pages, 28/11): a colon right before the amount stands for '='.
  const colon = !s.includes('=') ? COLON.exec(s) : null
  if (!(PRICE_WORD.test(s) || colon)) return null
  // A book title may itself contain numbers/prices. Only parse the price tail.
  let price_text = s.includes('=') ? s.slice(s.indexOf('=') + 1) : colon ? s.slice(colon.index + 1) : s
  // "₱1,699" / "$12": read a leading currency symbol as the amount's unit.
  price_text = price_text.replace(LEADING_SYMBOL, '$2 $1')
  // A trailing payment method is not part of the price or shipping label.
  price_text = price_text.replace(CASH_ON_DELIVERY, '')
  // A selling note after the price is not a price: '(Only 325 PHP/PC)', '- BEST PRICE', '✅ (275PHP/BAG)'.
  const note = SELLING_NOTE.exec(price_text)
  if (note) price_text = price_text.slice(0, note.index)
  const tokens = [...price_text.matchAll(_TOKEN)]
  if (!tokens.length) return null
  const invalid = INVALID.test(s)
  const currency = new Set<string>(tokens.map(t => unit_currency(t.groups!.u)))
  // A currency named anywhere in the choice (also outside the price tail) must agree with the price.
  if (/(?<![Ss])\$/u.test(s)) currency.add('USD')
  for (const code of FOREIGN) {
    if (new RegExp(`${NW_BEFORE}${code}${NW_AFTER}`, 'iu').test(s)) currency.add(code)
  }
  if (s.includes('₱')) currency.add('PHP')
  if (s.includes('฿')) currency.add('THB')
  // 'Free Ship COD', 'Free fee ship', 'Free shiping' (EDU food pages, 28/11).
  const free = FREE.test(s)
  const amounts = tokens.map(token_amount)
  const end = (m: RegExpMatchArray) => m.index! + m[0].length
  // Only one merchandise amount, with an optional explicitly labelled ship ('Shipping Fee', 'fee ship').
  const ship_token = tokens.length === 2 && SHIP_TOKEN.test(price_text.slice(end(tokens[1])))
  // '= 469 PHP + 80 Shipping COD': the ship amount carries no unit; it is in the price's currency.
  const bare_ship = tokens.length === 1 ? BARE_SHIP.exec(price_text.slice(end(tokens[0]))) : null
  const ambiguous = !!(invalid || currency.size !== 1 || amounts.some(n => n === null)
    || tokens.length > 2 || (tokens.length === 2 && !ship_token)
    || (free && (ship_token || bare_ship || SHIP_NEAR_NUMBER.test(price_text))))
  return {
    combo: s, currency: currency.size === 1 ? [...currency][0] : '',
    amount: ambiguous ? null : String(amounts[0]),
    shipping: ambiguous ? null : ship_token ? String(amounts[1]) : bare_ship ? bare_ship[1] : free ? '0' : null,
    ambiguous,
  }
}

export function selected_fields(payload: Record<string, any>): [string, string][] {
  const raw = pyGet(payload, 'fields')
  const fields = pyTruthy(raw) ? raw : {}
  const result: [string, string][] = []
  // Verified provider groups contain selected values, not all form options.
  if (isDict(fields)) {
    for (const group of ['radio', 'checkbox', 'select']) {
      const values = pyGet(fields, group, {})
      if (!isDict(values)) continue
      for (const [key, value] of Object.entries(values)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (typeof item === 'string') result.push([`fields.${group}.${key}`, item])
        }
      }
    }
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'product' || key === 'currency' || ['select_', 'radio_input_', 'checkbox_'].some(p => key.startsWith(p))) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (typeof item === 'string') result.push([`fields.${key}`, item])
        }
      }
    }
  }
  if (text(pyGet(payload, 'combo'))) result.push(['combo', payload.combo])
  return result
}

const hasKey = (o: unknown, k: string) => isDict(o) && Object.prototype.hasOwnProperty.call(o, k)

export function normalize(payload: Record<string, any>, policy: Record<string, any>, _books = false): Record<string, any> {
  if (pyGet(policy, 'profile') === 'books_php_v1' && !_books) {
    return normalize_books(payload, policy)
  }
  const result: Record<string, any> = {
    version: VERSION, rule_version: pyGet(policy, 'version', 1),
    raw_amount: pyGet(payload, 'total_price'), raw_shipping: pyGet(payload, 'shipping_fee'),
    amount: null, shipping: null, currency: '', product: '', combo: '',
    selected_field: '', price_source: 'unknown', warnings: [], attributes: [],
  }
  if (pyTruthy(pyGet(policy, 'error'))) return { ...result, reason: policy.error }
  const candidates: [string, Combo][] = []
  for (const [path, value] of selected_fields(payload)) {
    const parsed = parse_combo(value)
    if (parsed) candidates.push([path, parsed])
    else result.attributes.push({ field: path, value })
  }
  const currencies = new Set<string>([text(pyGet(payload, 'currency')).toUpperCase()])
  currencies.delete('')
  for (const [path, value] of selected_fields(payload)) {
    if (path.endsWith('.currency') && text(value)) currencies.add(text(value).toUpperCase())
  }
  if (currencies.size > 1) {
    result.reason = 'currency_conflict'; return result
  }
  const explicit = currencies.size ? [...currencies][0] : ''
  const combo_currency = candidates.length === 1 ? candidates[0][1].currency : ''
  const fallback = pyGet(policy, 'default_currency', '')
  result.currency = explicit || combo_currency || fallback
  if (explicit && combo_currency && explicit !== combo_currency) {
    result.reason = 'currency_conflict'; return result
  }
  if (!(_books ? (FOREIGN as readonly unknown[]).includes(result.currency) : result.currency === 'VND')) {
    result.reason = pyTruthy(result.currency) ? 'unsupported_currency' : 'currency_unverified'; return result
  }
  // Only confirmed aliases (or a confirmed structured source field) identify
  // a product across pages. Generic nouns and page titles never become keys.
  const raw_product = text(pyGet(payload, 'product'))
  const aliases = pyGet(policy, 'product_aliases', {})
  const identified = new Set<unknown>()
  for (const v of [raw_product, ...selected_fields(payload).map(([, x]) => text(x))]) {
    if (v && hasKey(aliases, pyCasefold(v))) identified.add(aliases[pyCasefold(v)])
  }
  if (identified.size === 1) result.product = [...identified][0]
  else if (identified.size > 1) result.warnings.push('multiple_products_selected')
  if (candidates.length === 1) {
    const [path, combo] = candidates[0]
    result.selected_field = path; result.combo = combo.combo
    if (!combo.ambiguous) {
      result.amount = combo.amount; result.shipping = combo.shipping; result.price_source = 'selected_combo'
    } else result.warnings.push('ambiguous_combo_price')
  } else if (candidates.length > 1) result.warnings.push('multiple_combos_selected')
  else {
    const amount = money(pyGet(payload, 'total_price')), ship = money(pyGet(payload, 'shipping_fee'))
    const meaning = pyGet(policy, 'structured_price_meaning')
    if (amount !== null && (meaning === 'merchandise' || (meaning === 'zero_shipping_only' && ship !== null && ship.eq(0)))) {
      result.amount = String(amount); result.shipping = ship !== null ? String(ship) : null; result.price_source = 'structured'
    } else if (amount !== null && meaning === 'includes_shipping' && ship !== null && amount.ge(ship)) {
      result.amount = String(amount.sub(ship)); result.shipping = String(ship); result.price_source = 'structured'
    }
  }
  if (result.price_source === 'selected_combo') {
    const raw = money(pyGet(payload, 'total_price')), ship = money(pyGet(payload, 'shipping_fee'))
    const meaning = pyGet(policy, 'structured_price_meaning')
    if (raw !== null) {
      const comparable = meaning === 'merchandise' || (meaning === 'zero_shipping_only' && ship !== null && ship.eq(0)) ? raw
        : meaning === 'includes_shipping' && ship !== null && raw.ge(ship) ? raw.sub(ship) : null
      const amount = PyDecimal.of(result.amount)
      result.raw_difference = String(amount.sub(raw))
      result.difference = comparable !== null ? String(amount.sub(comparable)) : null
      if (!raw.eq(amount)) result.warnings.push('source_price_difference')
    }
    if (ship !== null && result.shipping !== null && !ship.eq(PyDecimal.of(result.shipping))) result.warnings.push('source_shipping_difference')
  }
  result.reason = !pyTruthy(result.product) ? 'missing_product_mapping' : result.amount === null ? 'price_needs_confirmation' : ''
  return result
}
