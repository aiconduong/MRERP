// Port of crm_domain/test_campaign_prefix.py.
// Prod 01/12/2026 (Trend FB): campaign names "CODE-VIT-<product>-<note>" whose product name has hyphens
// (HEAVY-DUTY, ANTI-ABRASION) never matched: the Sheet rule takes the third '-' segment. A catalog product name at the
// start of the part after "-VIT-", followed by '-' or the end, now names the product (longest name wins). Catalog only,
// no guessing; the earlier rules still decide first.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type ProductRow, key, resolve_campaign } from './product_mapping.js'

function catalog(...names: string[]): ProductRow[] {
  return names.map(n => ({ uuid: randomUUID(), name: n, name_key: key(n), aliases: [], version: 1 }))
}

describe('CampaignPrefixTests', () => {
  let c: ProductRow[]
  beforeEach(() => {
    c = catalog('HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD', 'WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0',
      'COFFEE', 'COFFEE SHOP AT HOME')
  })
  const uuid = (name: string) => resolve_campaign(name, c).product_uuid

  it('test_hyphenated_product_with_any_note', () => {
    const board = c[0].uuid, paint = c[1].uuid
    expect(uuid('HIEUFB-VIT-HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD- 2')).toBe(board)
    expect(uuid('LINHCHI-VIT- HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD-MR146')).toBe(board)
    expect(uuid('THUYDP-VIT-WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0-sơn nền 02 Scale')).toBe(paint)
    expect(uuid('HUULX-VIT-WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0 -VITCC')).toBe(paint)
    expect(uuid('VINHNB - VIT - WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0 -')).toBe(paint)
  })

  it('test_longest_name_and_word_boundary', () => {
    expect(uuid('NV-VIT-COFFEE SHOP AT HOME-test 2')).toBe(c[3].uuid)
    expect(uuid('NV-VIT-COFFEE-abc')).toBe(c[2].uuid)
    expect(uuid('NV-VIT-COFFEEMAKER PRO-abc')).toBeNull() // not followed by '-'
    expect(uuid('NV-VIT-COFFEE BEANS-abc')).toBeNull() // a space is not a boundary
    expect(uuid('NV-VIT-UNKNOWN THING-abc')).toBeNull()
    expect(resolve_campaign('NV-VIT-COFFEE BEANS-abc', c).reason).toBe('unrecognized_campaign_suffix')
  })

  it('test_wrong_format_is_unchanged', () => {
    expect(resolve_campaign('HEAVY-DUTY 304 STAINLESS STEEL CUTTING BOARD', c).reason).toBe('invalid_campaign_format')
  })
})
