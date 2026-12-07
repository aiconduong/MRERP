// crm_domain/webcake_duplicates.py: evidence for same-product repeats; unknown books never match every product.
import { currentDb } from '@mrerp/core'
import { tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict, pyCasefold, pySplitJoin, pyTruthy } from '../../../core/src/extra/crm-sales-py.js'

const GENERIC = new Set(['', 'product', 'undefined', 'null', 'none'])
const BUY = /^buy\s+(?:combo|\p{Nd}+\s+books?(?![\p{L}\p{N}_]))/u

export function product_key(value: unknown): string {
  if (typeof value !== 'string') return ''
  const v = pyCasefold(pySplitJoin(value.normalize('NFKC')))
  // Older/test forms used this field for the purchase choice. A generic
  // "Buy Combo 2 Books" label is never a cross-page product identity.
  return GENERIC.has(v) || BUY.test(v) ? '' : v
}

/**
 * EDU's verified product field, independent of combo price or page ID.
 * radio_input_2 is meaningful only in the books profile. Reporting product
 * mapping and the original normalized money/description remain untouched.
 */
export function book_product(row: any): string {
  const payload = row.payload ?? {}
  const fields = isDict(payload.fields) ? payload.fields : {}
  const radio = isDict(fields.radio) ? fields.radio : {}
  const values = new Set([payload.product, fields.product, fields.radio_input_2, radio.radio_input_2].map(product_key))
  values.delete('')
  if (values.size) {
    // Conflicting fields are not proof that two products are the same.
    return values.size === 1 ? [...values][0] : ''
  }
  const normalized = row.normalized ?? {}
  if (!pyTruthy(normalized.product_unidentified)) return product_key(pyTruthy(normalized.product) ? normalized.product : row.product)
  return ''
}

/** (received_at, display number when all digits else 0, str(pk)) */
function orderKey(r: any): [bigint, bigint, string] {
  const display = /^[0-9]+$/.test(String(r.display_id)) ? BigInt(String(r.display_id)) : 0n
  return [tsKey(r.received_at), display, String(r.uuid)]
}
function lessThan(a: [bigint, bigint, string], b: [bigint, bigint, string]): boolean {
  if (a[0] !== b[0]) return a[0] < b[0]
  if (a[1] !== b[1]) return a[1] < b[1]
  return a[2] < b[2]
}

/**
 * ADR-0085: of repeated orders, the earliest received one is the order; later ones are not recorded.
 * An already accepted repeat always wins. Ties on arrival time fall back to the receipt UUID,
 * so every member of a group reaches the same answer under the group lock.
 */
export function first_in_group(row: any, matches: any[]): boolean {
  if (matches.some(m => m.state === 'accepted')) return false
  // Same arrival instant: the lower Webcake order number came first; the UUID only breaks a true tie.
  const me = orderKey(row)
  return matches.every(m => lessThan(me, orderKey(m)))
}

export async function matching_orders(row: any): Promise<any[]> {
  const db = currentDb()
  // User 02/12/2026: a receipt held with no package (no price, no currency) never makes the full order of the same
  // submission a repeat; the bare one is dropped instead (webcake_webhook.bare_repeat).
  const others = `organization_id = $1 AND NOT (uuid = $2) AND NOT (state = 'excluded') AND NOT (state = 'pending' AND reason = 'currency_unverified')`
  if ((row.normalized ?? {}).version !== 'webcake-books-php-v1') {
    return (await db.query(`SELECT * FROM crm_domain_webcakewebhookinbox WHERE ${others} AND duplicate_group = $3`,
      [row.organization_id, row.uuid, row.duplicate_group])).rows
  }
  const product = book_product(row)
  if (!product) return []
  const found = (await db.query(
    `SELECT * FROM crm_domain_webcakewebhookinbox WHERE ${others} AND normalized_phone = $3 AND source_day IS NOT DISTINCT FROM $4::date
       AND normalized -> 'version' = '"webcake-books-php-v1"'::jsonb`,
    [row.organization_id, row.uuid, row.normalized_phone, row.source_day ?? null])).rows
  return found.filter(other => book_product(other) === product)
}
