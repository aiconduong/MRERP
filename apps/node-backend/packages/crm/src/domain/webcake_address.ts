// crm_domain/webcake_address.py: readable customer address from a Webcake payload, without rewriting evidence.
//
// Webcake sends the street as free text in `fields.address` and the area as Pancake geo codes
// (`province_id`/`district_id`/`commune_id`). Names come from a stored table (`geo/ph.json`, built by
// `scripts/fetch_ph_geo.py`), so reading an order never calls out. Unknown codes are left out, never shown raw.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isDict, pyHead, pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'

export const TABLE = fileURLToPath(new URL('./geo/ph.json', import.meta.url))
export const LEVELS = ['commune', 'district', 'province'] as const

let cached: Record<string, Record<string, string>> | null = null

/** @lru_cache(maxsize=1) areas() */
export function areas(): Record<string, Record<string, string>> {
  if (cached) return cached
  let data: any
  try {
    data = JSON.parse(readFileSync(TABLE, 'utf8'))
  } catch {
    cached = {}
    return cached
  }
  cached = Object.fromEntries(LEVELS.map(level => [level, (isDict(data) && data[level]) || {}]))
  return cached
}

export function _text(value: unknown, limit: number): string {
  return typeof value === 'string' ? pyHead(pySplitJoin(value), limit) : ''
}

/** `{'line': street, 'area': 'Barangay, City, Province'}` or null. */
export function customer_address(payload: unknown): { line: string; area: string } | null {
  const p: Record<string, any> = isDict(payload) ? payload : {}
  const fields: Record<string, any> = isDict(p.fields) ? p.fields : {}
  const line = _text(fields.address, 300) || _text(p.address, 300)
  const table = areas()
  const names: string[] = []
  for (const level of LEVELS) {
    const code = fields[`${level}_id`]
    const name = typeof code === 'string' ? (table[level] ?? {})[code] : null
    if (name && !names.includes(name)) names.push(name)
  }
  if (!line && !names.length) return null
  return { line, area: names.join(', ') }
}

/** One line for `Order.customer_address`: street, then Barangay, City, Province; '' when Webcake sent none. */
export function address_text(payload: unknown): string {
  const address = customer_address(payload)
  return address ? pyHead([address.line, address.area].filter(Boolean).join(', '), 500) : ''
}
