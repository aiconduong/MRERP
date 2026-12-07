// Port of crm_domain/webcake_team_mapping.py: hot-read, server-owned Team policies. No page IDs or credentials here.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { RE_S as S, RE_W_CHARS as WC, isDict, pyCasefold, pyDecodeUtf8, pyEnv, pyGet, pyStrCmp, pyStrip, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { FOREIGN } from './currencies.js'
import { normalize, parse_combo, selected_fields, text } from './webcake_form_mapping.js'

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export async function team_policy(team_uuid: unknown): Promise<Record<string, any> | null> {
  const root = pyEnv('WEBCAKE_TEAM_CONFIG_DIR') ?? ''
  if (!root) return null
  try {
    const index = JSON.parse(pyDecodeUtf8(await readFile(join(root, 'index.json')), { sig: true }))
    if (!isDict(index) || !Object.prototype.hasOwnProperty.call(index, 'teams') || !isDict(index.teams)) throw new Error()
    const name = pyGet(index.teams, String(team_uuid))
    if (name === null) return null
    if (typeof name !== 'string' || posix.basename(name) !== name || !name.endsWith('.json')) throw new Error()
    const raw = await readFile(join(root, name))
    if (raw.length > 32000) throw new Error()
    const policy = JSON.parse(pyDecodeUtf8(raw, { sig: true }))
    if (!isDict(policy)) throw new Error()
    const aliases = pyGet(policy, 'product_aliases', {})
    if (pyGet(policy, 'team_uuid') !== String(team_uuid) || pyGet(policy, 'profile') !== 'books_php_v1'
        || !isInt(pyGet(policy, 'version')) || policy.version < 1
        || !(FOREIGN as readonly unknown[]).includes(pyGet(policy, 'default_currency'))
        || !isDict(aliases)
        || Object.entries(aliases).some(([k, v]) => typeof k !== 'string' || typeof v !== 'string' || !pyStrip(k) || !pyStrip(v))) {
      throw new Error()
    }
    policy.config_hash = createHash('sha256').update(raw).digest('hex')
    return policy
  } catch {
    // Keep receiving durably; never fall back to the former VND policy.
    return { profile: 'unavailable', error: 'team_mapping_unavailable' }
  }
}

/** 25/11: a Team with no price file on the server reads order choices the same generic way as EDU (no product
 * aliases). ADR-0108: any non-VND currency of the page (MYR, THB…), not only PHP; the currency comes from the order. */
export function default_policy(team_uuid: unknown, currency: unknown = 'PHP') {
  const cur = (FOREIGN as readonly unknown[]).includes(currency) ? currency as string : 'PHP'
  const raw = cur === 'PHP' ? 'default-books-php-v1' : `default-books-${cur.toLowerCase()}-v1`
  return {
    team_uuid: String(team_uuid), version: 1, profile: 'books_php_v1', default_currency: cur,
    product_aliases: {}, default: true, config_hash: createHash('sha256').update(raw, 'utf8').digest('hex'),
  }
}

/** ADR-0108: one pricing rule for every path that reads an order (webhook, history, sweep, reconcile). */
export async function policy_or_default(team_uuid: unknown, currency: unknown = '') {
  const policy = await team_policy(team_uuid)
  if (policy === null && (FOREIGN as readonly unknown[]).includes(currency)) return default_policy(team_uuid, currency)
  return policy
}

const BOOK_CHOICE = new RegExp(
  `^${S}*Buy${S}+(?:\\p{Nd}+${S}+Books?(?![${WC}])|\\p{Nd}+${S}*:|\\p{Nd}+${S}*["“]|Combo${S}*[:(]?${S}*\\p{Nd}+${S}+Books?(?![${WC}])|Combo${S}*\\p{Nd}+${S}*:|Combo${S}*[:(])`,
  'iu')
const TITLE = /["“]([^"”]+)["”]|<([^<>]+)>/gu

function titlesOf(value: string): string[] {
  return [...value.matchAll(TITLE)].map(m => m[1] || m[2] || '').filter(t => pyStrip(t))
}

export function normalize_books(payload: Record<string, any>, policy: Record<string, any>): Record<string, any> {
  // Reuse bounded selected-value parsing, never scan page text/contact fields.
  const selected = selected_fields(payload)
  let choices = selected.filter(([, value]) => BOOK_CHOICE.test(value))
  if (!choices.length) {
    // ADR-0098: new EDU forms word the choice freely. Exactly one selected value with a clear PHP price and
    // shipping is the purchase; anything less certain stays held.
    const priced: [string, string][] = []
    for (const [path, value] of selected) {
      const parsed = parse_combo(value)
      if (parsed && !parsed.ambiguous && (FOREIGN as readonly string[]).includes(parsed.currency) && parsed.shipping !== null) priced.push([path, value])
    }
    if (priced.length === 1) choices = priced
  }
  const clean: Record<string, any> = { ...payload }
  clean.fields = { radio: Object.fromEntries(choices.map(([, value], i) => [String(i), value])) }
  const currencies = new Set<string>([text(pyGet(payload, 'currency')).toUpperCase()])
  currencies.delete('')
  for (const [path, v] of selected) if (path.endsWith('.currency') && text(v)) currencies.add(text(v).toUpperCase())
  for (const [path, value] of selected) {
    if (path.endsWith('.currency')) clean.fields.radio.currency = value
  }
  delete clean.combo
  const aliases = pyGet(policy, 'product_aliases', {})
  const has = (k: string) => isDict(aliases) && Object.prototype.hasOwnProperty.call(aliases, k)
  const products = new Set<string>()
  const raw_product = text(pyGet(payload, 'product'))
  if (has(pyCasefold(raw_product))) products.add(aliases[pyCasefold(raw_product)])
  if (choices.length === 1) {
    const label = choices[0][1].split('=')[0]
    let titles = titlesOf(label)
    if (!titles.length) {
      // 'Buy 1 <A> 1 <B>' next to a priced 'Combo 2 Books = 1199 PHP …': the books are named
      // in the other selected value (ADR-0098). Only explicit <…>/"…" titles count.
      titles = selected.filter(([p, v]) => !(p === choices[0][0] && v === choices[0][1])).flatMap(([, v]) => titlesOf(v))
    }
    if (!titles.length) {
      // EDU food pages (28/11): the product is its own selected field next to the priced option.
      titles = selected.filter(([p, v]) => p.endsWith('.product_name') && pyStrip(v)).map(([, v]) => v)
    }
    if (titles.length) {
      const names = new Set(titles.map(t => {
        const k = pyCasefold(pyStrip(t))
        return has(k) ? aliases[k] : pyStrip(t).toUpperCase()
      }))
      products.add([...names].sort(pyStrCmp).join(' | '))
    } else if (has(pyCasefold(choices[0][1]))) {
      products.add(aliases[pyCasefold(choices[0][1])])
    }
  }
  let product = products.size === 1 ? [...products][0] : ''
  const result = normalize(clean, {
    ...policy, profile: '',
    product_aliases: product ? { [pyCasefold(product)]: product } : {},
    structured_price_meaning: '',
  }, true)
  result.version = 'webcake-books-php-v1'
  result.config_hash = pyGet(policy, 'config_hash', '')
  result.product = product
  if (currencies.size > 1) {
    result.reason = 'currency_conflict'; result.amount = null; result.shipping = null
    return result
  }
  if (choices.length === 1) result.selected_field = choices[0][0]
  // A selected, priced book combo is sufficient for sales. Its label is
  // descriptive, not a claim that we know the individual book identities.
  if (!products.size && choices.length === 1 && (FOREIGN as readonly unknown[]).includes(result.currency)
      && result.amount !== null && result.shipping !== null && result.price_source === 'selected_combo') {
    product = choices[0][1].split('=')[0].replace(new RegExp(`${S}+`, 'gu'), ' ')
    product = pyStrip(product)
    result.product = product
    result.product_unidentified = true
    result.recognition_rule = 'edu-priced-selection-v2'
  }
  if (!choices.length) {
    result.reason = 'book_selection_missing'; result.amount = null; result.shipping = null
    // ADR-0085: a purchase choice CRM cannot read yet is held, never dropped as "no product".
    if (selected.some(([p, v]) => ['radio_input_1', 'choice', 'product'].includes(p.split('.').at(-1)!) && text(v)) || pyTruthy(pyGet(payload, 'variations'))) {
      result.selection_unread = true
    }
  } else if (!['currency_conflict', 'unsupported_currency', 'currency_unverified'].includes(result.reason)) {
    result.reason = !product ? 'missing_product_mapping' : result.amount === null ? 'price_needs_confirmation' : ''
  }
  return result
}
