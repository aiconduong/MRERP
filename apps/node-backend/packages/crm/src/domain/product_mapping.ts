// crm_domain/product_mapping.py — Team-scoped reporting references; never modifies sales, deduplication or money.
// Python `re` on str: \s, \d and \b are Unicode-aware and `.` matches everything but '\n'; the patterns below spell
// that out for JS (RE_S, \p{Nd}, explicit word-boundary lookarounds, [^\n]).
import { currentDb } from '@mrerp/core'
import { RE_S, RE_W, pyCasefold, pyGet, pyLen, pyStr, pyStrip, pyStripChars, pyTruthy } from '../../../core/src/extra/crm-webcake-a-py.js'
import { pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'
import { remember } from './request_memo.js'
import { selected_fields } from './webcake_form_mapping.js'

export const VERSION = 'product-reference-v4'
export const UNKNOWN = 'Chưa xác định sản phẩm'
export const PLACEHOLDERS = new Set(['', 'product', 'undefined', 'null', 'none'])

export interface ProductRow { uuid: string; name: any; name_key?: string; aliases: any[]; version?: number; [k: string]: any }

const D = '\\p{Nd}'
/** \b before a word character / after a word character (Python Unicode \b). */
const B_START = `(?<!${RE_W})`
const B_END = `(?!${RE_W})`

/** Build one exact-match index per report, not per campaign trace. (Python: class Catalog(list)) */
export class Catalog extends Array<ProductRow> {
  static get [Symbol.species]() { return Array }
  redirects: Record<string, string> = {}
  by_key: Map<string, ProductRow[]> = new Map()
  prefix_keys?: string[]

  constructor(rows: Iterable<ProductRow>) {
    super()
    // Collapse only reversible encoding variants, not similar product names.
    // Keep source rows untouched and preserve old UUID filters through redirects.
    const groups = new Map<string, ProductRow[]>()
    for (const source of rows) {
      const row = { ...source, aliases: [...source.aliases] }
      const k = key(repair_encoding(row.name))
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push(row)
    }
    const canonical: ProductRow[] = []
    for (const variants of groups.values()) {
      const clean = variants.filter(r => repair_encoding(r.name) === r.name)
      if (variants.length > 1 && clean.length !== 1) {
        canonical.push(...variants) // Ambiguous identities remain ambiguous.
        continue
      }
      const target: ProductRow = { ...(clean.length ? clean : variants)[0] }
      target.name = repair_encoding(target.name)
      target.aliases = dedupe(variants.flatMap(row => [row.name, ...row.aliases]))
      for (const row of variants) this.redirects[String(row.uuid)] = String(target.uuid)
      canonical.push(target)
    }
    this.push(...canonical)
    for (const row of this) {
      for (const value of new Set([row.name, ...row.aliases].map(v => key(repair_encoding(v))))) {
        if (value) {
          if (!this.by_key.has(value)) this.by_key.set(value, [])
          this.by_key.get(value)!.push(row)
        }
      }
    }
  }
}

/** list(dict.fromkeys(values)) for JSON scalars (1 and 1.0 and True are one key in Python; strings dominate here). */
function dedupe(values: any[]): any[] {
  const seen = new Set<string>(), out: any[] = []
  for (const v of values) {
    const k = typeof v === 'string' ? 's:' + v : typeof v === 'boolean' ? 'n:' + Number(v) : typeof v === 'number' ? 'n:' + v : 'j:' + JSON.stringify(v)
    if (!seen.has(k)) { seen.add(k); out.push(v) }
  }
  return out
}

// ---- cp1252 / latin1 codecs (Python's strict codecs) ----
const CP1252_HIGH: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
}
const CP1252_DECODE: Record<number, number> = Object.fromEntries(Object.entries(CP1252_HIGH).map(([c, b]) => [b, Number(c)]))

class CodecError extends Error {}

function encodeSingle(value: string, encoding: 'cp1252' | 'latin1'): Uint8Array {
  const out: number[] = []
  for (const ch of value) {
    const cp = ch.codePointAt(0)!
    if (encoding === 'latin1') {
      if (cp > 0xff) throw new CodecError('encode')
      out.push(cp)
    } else if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) out.push(cp)
    else if (CP1252_HIGH[cp] !== undefined) out.push(CP1252_HIGH[cp])
    else throw new CodecError('encode')
  }
  return Uint8Array.from(out)
}

function decodeSingle(bytes: Uint8Array, encoding: 'cp1252' | 'latin1'): string {
  let out = ''
  for (const b of bytes) {
    if (encoding === 'latin1' || b < 0x80 || b >= 0xa0) out += String.fromCharCode(b)
    else if (CP1252_DECODE[b] !== undefined) out += String.fromCharCode(CP1252_DECODE[b])
    else throw new CodecError('decode')
  }
  return out
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const MARKS = ['Ã', 'Â', 'â', 'ð']
const countMarks = (s: string) => MARKS.reduce((n, c) => n + s.split(c).length - 1, 0)

/** One strictly reversible UTF-8 misdecode; no lossy replacement or transliteration. */
export function repair_encoding<T>(value: T): T {
  if (typeof value !== 'string' || !MARKS.some(c => value.includes(c))) return value
  for (const encoding of ['cp1252', 'latin1'] as const) {
    try {
      const fixed = utf8.decode(encodeSingle(value, encoding))
      if (fixed !== value && decodeSingle(new TextEncoder().encode(fixed), encoding) === value
          && countMarks(fixed) < countMarks(value)
          && ![...fixed].some(c => c.codePointAt(0)! < 32)) {
        return fixed as T
      }
    } catch (e) {
      if (e instanceof CodecError || e instanceof TypeError) continue
      throw e
    }
  }
  return value
}

export function key(value: unknown): string {
  if (typeof value !== 'string') return ''
  return pyCasefold(pySplitJoin(value.normalize('NFKC').replaceAll('–', '-').replaceAll('—', '-')))
}

const CAMPAIGN_BODY = new RegExp(`^(?:[^${RE_S.slice(1, -1)}-]+${RE_S}*-${RE_S}*(?:VIT|TEST)${RE_S}*-${RE_S}*([^\\n]+))$`, 'iu')

export function campaign_body(name: string): string {
  const match = CAMPAIGN_BODY.exec(pyStrip(name))
  return match ? pyStrip(match[1]) : ''
}

const AD_START = new RegExp(`^\\[ad[a-z0-9]+\\](?:$|${RE_S}|-)`, 'u')
const SUFFIX_HINT = new RegExp(`${D}/${D}|${B_START}(?:edu${RE_S}*${D}+|test|scale|vd${D}+|v${D}+|bản sao|camp nhân)${B_END}`.normalize('NFC'), 'u')
const TOKENS = `(?:${D}{1,2}/${D}{1,2}(?:/${D}{2,4})?|edu${RE_S}*${D}+|bài${RE_S}*${D}+|p${RE_S}*${D}+|đh${RE_S}*${D}+|camp${RE_S}*${D}+|nhóm${RE_S}*${D}+|test|scale|vd${D}+|v${D}+|bản sao|camp nhân|${D}+)`.normalize('NFC')
const SUFFIX_FULL = new RegExp(`^(?:${TOKENS}(?:(?:${RE_S}|-)+${TOKENS})*)$`, 'u')

/** Only a fully recognized suffix is removable. Unknown words remain unresolved. */
export function suffix_known(value: unknown): boolean {
  const v = pyStripChars(key(value), ' -')
  // [AD...] is the existing verified product boundary, independent of later notes.
  if (AD_START.test(v)) return true
  if (!SUFFIX_HINT.test(v)) return false
  return Boolean(v && SUFFIX_FULL.test(v))
}

const AD_IN_BODY = new RegExp(`${RE_S}*-${RE_S}*\\[AD[a-z0-9]+\\](?:$|${RE_S}|-)`, 'iu')
const DASH = new RegExp(`${RE_S}*-${RE_S}*`, 'gu')

/** Conservative catalogue discovery; no fuzzy matching, no suffix guessing. */
export function campaign_candidate(name: string): string {
  const body = campaign_body(name)
  if (!body) return ''
  const boundary = AD_IN_BODY.exec(body)
  if (boundary) return pySplitJoin(body.slice(0, boundary.index))
  // Check boundaries from the left, but only remove a fully understood tail.
  for (const m of body.matchAll(DASH)) {
    if (suffix_known(body.slice(m.index! + m[0].length))) return pySplitJoin(body.slice(0, m.index))
  }
  return ![...'-[]'].some(c => body.includes(c)) ? pySplitJoin(body) : ''
}

/** Accounting Sheet rule (user-confirmed 17/11/2026): the product is the third '-' segment. */
export function sheet_segment(name: unknown): string {
  const parts = (pyTruthy(name) ? pyStr(name) : '').split('-')
  return parts.length >= 3 ? pySplitJoin(parts[2]) : ''
}

/** One product report read used to build this index five times (~0.2 s, 26/11/2026). Inside one report read
 * (one database snapshot) it is built once; callers only read it. Outside a report read it is always fresh. */
export async function load_catalog(team: unknown): Promise<Catalog> {
  return remember(['product-catalog', String(team)], async () => new Catalog((await currentDb().query<ProductRow>(
    'SELECT uuid, name, name_key, aliases, version FROM crm_domain_productreference WHERE team_uuid = $1', [String(team)])).rows))
}

export interface MappingResult {
  product_uuid: string | null
  name: string
  reason: string
  source: string
  mapping_version: string
  catalog_version: number | null
}

export function result(reason: string, product: ProductRow | null = null, source = ''): MappingResult {
  return {
    product_uuid: product ? String(product.uuid) : null,
    name: product ? product.name : UNKNOWN, reason,
    source, mapping_version: VERSION,
    catalog_version: product ? (product.version ?? null) : null,
  }
}

export function lookup(value: unknown, catalog: Catalog | Iterable<ProductRow>): MappingResult {
  const c = catalog instanceof Catalog ? catalog : new Catalog(catalog)
  const target = key(repair_encoding(value))
  const matches = c.by_key.get(target) ?? []
  return matches.length === 1 ? result('matched', matches[0]) : result(matches.length ? 'ambiguous_alias' : 'unknown_product')
}

export function resolve_campaign(name: string, catalog: Catalog | ProductRow[]): MappingResult {
  const body = campaign_body(name)
  if (!body) return result('invalid_campaign_format')
  const exact = lookup(body, catalog)
  if (exact.reason !== 'unknown_product') return { ...exact, source: 'campaign_exact' }
  // Same as the accounting Sheet: NAME-VIT-PRODUCT-anything. Catalogue match only.
  const segment = sheet_segment(name)
  if (segment) {
    const sheet = lookup(segment, catalog)
    if (sheet.reason === 'matched') return { ...sheet, source: 'campaign_sheet_segment' }
  }
  // Prod 01/12/2026 (Trend): product names with hyphens (HEAVY-DUTY …) break the segment rule. A catalog name
  // at the start of the body, followed by '-' or the end, names the product; the longest name wins.
  const start = catalog_prefix(body, catalog)
  if (start) return { ...lookup(start, catalog), source: 'campaign_catalog_prefix' }
  const candidate = campaign_candidate(name)
  if (candidate) return { ...lookup(candidate, catalog), source: 'campaign_suffix' }
  return result('unrecognized_campaign_suffix')
}

const DASH_AT_START = new RegExp(`^${RE_S}*-`, 'u')

/** The longest catalog name or alias (as a key) that the campaign body starts with, then '-' or the end. */
export function catalog_prefix(body: string, catalog: Catalog | ProductRow[]): string {
  const text = key(repair_encoding(body))
  let names = catalog instanceof Catalog ? catalog.prefix_keys : undefined
  if (names === undefined) {
    const all = new Set<string>()
    for (const p of catalog) for (const k of [key(p.name), ...(pyGet(p, 'aliases', []) as any[]).map(a => key(a))]) if (k) all.add(k)
    names = [...all].sort((a, b) => pyLen(b) - pyLen(a))
    if (catalog instanceof Catalog) catalog.prefix_keys = names
  }
  for (const k of names) {
    if (text.startsWith(k) && (text.length === k.length || DASH_AT_START.test(text.slice(k.length)))) return k
  }
  return ''
}

type Evidence = [string, any][]

export function webcake_evidence(payload: Record<string, any>): [Evidence, [string, string][]] {
  return evidence(payload, selected_fields(payload))
}

function evidence(payload: Record<string, any>, values: [string, string][]): [Evidence, [string, string][]] {
  let explicit: Evidence = [['product', pyGet(payload, 'product')], ...values.filter(([p]) => p.endsWith('.product'))]
  explicit = explicit.filter(([, v]) => !PLACEHOLDERS.has(key(v)))
  const choices = values.filter(([, v]) => PURCHASE.test(v))
  return [explicit, choices]
}

/** Distinct `product_name` values of the form (Trend pages), placeholders left out. */
export function product_name_fields(payload: Record<string, any>): [string, string][] {
  return nameFields(selected_fields(payload))
}

function nameFields(values: [string, string][]): [string, string][] {
  const seen = new Map<string, [string, string]>()
  for (const [path, value] of values) {
    if (path.endsWith('.product_name') && !PLACEHOLDERS.has(key(value)) && !seen.has(key(value))) seen.set(key(value), [path, pySplitJoin(value)])
  }
  return [...seen.values()]
}

/** The form's own product name (Trend `product_name`) when nothing else names the product: a catalog
 * candidate (user 01/12/2026: "Tự thêm vào danh mục"). Never an offer or combo title. */
export function form_product_names(payload: Record<string, any>): string[] {
  const [explicit, choices] = webcake_evidence(payload)
  const named = product_name_fields(payload)
  return !explicit.length && !choices.length && named.length === 1 ? [named[0][1]] : []
}

// "Buy 1: X" (non-book items such as a USB) is a single purchase like "Buy 1 Book: X".
export const PURCHASE = new RegExp(`^${RE_S}*Buy${RE_S}+(?:${D}+${RE_S}+Books?${B_END}|Combo${B_END}|1${RE_S}*:)`, 'iu')

const SINGLE = new RegExp(`^${RE_S}*Buy${RE_S}+1(?:${RE_S}+Book${B_END}${RE_S}*:?|${RE_S}*:)${RE_S}*([^\\n]*)$`, 'iu')
const QUOTED = /["“]([^"”]+)["”]/gu
const MULTI = new RegExp(`${RE_S}\\+${RE_S}|${B_START}(?:combo|${D}+${RE_S}+books?)${B_END}`, 'iu')

/** Return (single purchase, explicit titles). Never choose a combo's first book. */
export function purchase_titles(value: string): [boolean, string[]] {
  const i = value.indexOf('=')
  const label = pyStrip(i >= 0 ? value.slice(0, i) : value)
  const single = SINGLE.exec(label)
  const quoted = [...label.matchAll(QUOTED)].map(m => pyStrip(m[1])).filter(v => v)
  if (single) {
    const tail = pyStrip(single[1])
    if (quoted.length === 1 && pyStripChars(tail, '"“” ') === quoted[0]) return [true, quoted]
    if (!quoted.length && tail && !MULTI.test(tail)) return [true, [tail]]
  }
  return [false, quoted]
}

/** Discover full purchase titles only; a field ID alone cannot create a product. */
export function product_candidates(payload: Record<string, any>): string[] {
  const [, choices] = webcake_evidence(payload)
  if (choices.length !== 1) return []
  const [, titles] = purchase_titles(choices[0][1])
  return titles
}

export function resolve_webcake(payload: Record<string, any>, catalog: Catalog | ProductRow[]): MappingResult {
  const values = selected_fields(payload)
  let [explicit, choices] = evidence(payload, values)
  // Verified book-form field, used only with a purchase and a known catalog title.
  // A value containing another Buy choice is not an explicit product field.
  const radio = values.filter(([p, v]) => p.endsWith('.radio_input_2') && !PLACEHOLDERS.has(key(v)) && !PURCHASE.test(v))
  if (choices.length) explicit = [...explicit, ...radio]
  if (choices.length > 1) return result('multiple_selections')
  const [single, titles] = choices.length ? purchase_titles(choices[0][1]) : [false, [] as string[]]
  if (explicit.length) {
    const matches = explicit.map(([, v]) => lookup(v, catalog))
    if (matches.some(m => m.reason !== 'matched')) return result('explicit_product_unmapped')
    if (new Set(matches.map(m => m.product_uuid)).size !== 1) return result('conflicting_product_fields')
    // Explicit form product is the primary reporting product. Purchase labels
    // describe offers/bundles and can use different book titles; they are only
    // a fallback, never an automatically inferred alias or a primary override.
    return { ...matches[0], source: explicit[0][0] }
  }
  if (!choices.length) {
    // Prod 01/12/2026: Trend forms name the product in fields.radio.product_name ("Buy 1 Can…" is only the
    // offer). Read it only here, when no product field and no "Buy …" choice decided the product.
    const named = nameFields(values)
    if (named.length === 1) return { ...lookup(named[0][1], catalog), source: named[0][0] }
    return result(!named.length ? 'missing_selection' : 'conflicting_product_fields')
  }
  if (choices.length !== 1) return result('multiple_selections')
  const [path] = choices[0]
  if (!single || titles.length !== 1) return result('combo_primary_unknown', null, path)
  return { ...lookup(titles[0], catalog), source: path }
}
