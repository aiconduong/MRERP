// Port of crm_domain/test_product_name_field.py.
// Prod 01/12/2026 (Trend GG, DONGNT): Trend forms put the product in fields.radio.product_name and the offer in
// order_option ("Buy 1 Can (2 Kg) = …"), so the product report said "Form không có trường sản phẩm". product_name is
// now read, only as a fallback: an explicit `product` field or an EDU "Buy …" choice still decides first.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localDate, memoryCache, now } from '@mrerp/core'
import { stringIO } from '../../../core/src/extra/crm-webcake-a-command.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { handle as reconcile_products } from './management/commands/reconcile_products.js'
import { create } from './models.js'
import { type ProductRow, key as _key, resolve_webcake } from './product_mapping.js'

const actors = vi.hoisted(() => ({ value: [] as string[] }))
vi.mock('./automation_context.js', async importOriginal => ({
  ...(await importOriginal<typeof import('./automation_context.js')>()),
  team_actors: async () => actors.value,
}))

const HAS_PRODUCT_UNKNOWN = existsSync(fileURLToPath(new URL('./product_unknown.ts', import.meta.url)))

function catalog(name: string): ProductRow[] {
  return [{ uuid: randomUUID(), name, name_key: _key(name), aliases: [], version: 1 }]
}

function trend(name = 'ORGANIC DRIED BLUEBERRIES', option = 'Buy 1 Get 1 (2 Bags) = 799 PHP Free shipping'): Record<string, any> {
  return { fields: { radio: { marketer: 'DONGNT', order_option: option, product_name: name } } }
}

describe('ProductNameFieldTests', () => {
  it('test_product_name_resolves_a_catalog_product', () => {
    const c = catalog('ORGANIC DRIED BLUEBERRIES')
    expect(resolve_webcake(trend(), c).product_uuid).toBe(c[0].uuid)
  })

  it.skipIf(!HAS_PRODUCT_UNKNOWN)('test_unknown_name_is_assignable_not_missing', async () => {
    const r = resolve_webcake(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0'), catalog('OTHER'))
    expect(r.product_uuid).toBeNull()
    expect(r.reason).toBe('unknown_product') // the Leader can map it in "Chưa xác định sản phẩm"
    const path = './product_unknown.js'
    const mod: any = await import(/* @vite-ignore */ path)
    expect(await mod._raw_order_product(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0')))
      .toBe('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0')
  })

  it('test_explicit_product_and_buy_choice_still_win', () => {
    const c = [...catalog('ALPHA'), ...catalog('BETA')]
    const p = trend('BETA'); p.product = 'ALPHA'
    expect(resolve_webcake(p, c).product_uuid).toBe(c[0].uuid)
    const edu = trend('BETA', 'Buy 1 Book: ALPHA = 100 PHP')
    expect(resolve_webcake(edu, c).product_uuid).toBe(c[0].uuid)
  })

  it('test_placeholder_or_empty_name_stays_missing', () => {
    for (const name of ['', 'product', 'undefined']) {
      expect(resolve_webcake(trend(name), catalog('ALPHA')).reason).toBe('missing_selection')
    }
  })
})

/** User 01/12/2026 ("Tự thêm vào danh mục"): form product names join the Team's catalog by themselves. */
describe('FormNameCatalogTests', () => {
  let t: CrmTestApp
  let team: string, actor: string

  const order = (payload: any) => t.run(() => create('WebcakeWebhookInbox', {
    team_uuid: team, organization_id: 'org', page_id: randomUUID(), display_id: randomUUID().slice(0, 8),
    payload, payload_hash: 'h', config_hash: 'c', last_received_at: now(), source_day: localDate(now()),
  }))
  const names = async () => new Set((await t.db.query<{ name: string }>('SELECT name FROM crm_domain_productreference WHERE team_uuid = $1', [team])).rows.map(r => r.name))

  beforeEach(async () => {
    t = await crmTestApp([])
    t.rt.cache = memoryCache()
    team = randomUUID(); actor = randomUUID()
    actors.value = []
    await t.run(() => create('ProductReference', { team_uuid: team, name: 'OLD PRODUCT', name_key: _key('OLD PRODUCT') }))
    await order(trend('ORGANIC DRIED BLUEBERRIES'))
    await order(trend('organic  dried blueberries')) // same name, other spacing/case
    await order(trend('WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0'))
    await order({ fields: { radio_input_1: 'Buy 1 Book: SOME BOOK = 100 PHP' } }) // book title: not a form name
  })

  it('test_command_adds_only_form_names_and_is_idempotent', async () => {
    for (let i = 0; i < 2; i++) {
      await t.run(() => reconcile_products({ team, apply: true, form_names_only: true, actor, reason: 'QA form product names', stdout: stringIO() }))
    }
    expect(await names()).toEqual(new Set(['OLD PRODUCT', 'ORGANIC DRIED BLUEBERRIES', 'WATERPROOF AND ANTI-ABRASION PROXY FLOOR PAINT 2.0']))
    const row = (await t.db.query<any>("SELECT evidence FROM crm_domain_productreference WHERE name = 'ORGANIC DRIED BLUEBERRIES'")).rows[0]
    expect(row.evidence.type).toBe('form_product_name')
  })

  it('test_automatic_pass_adds_names_then_waits_six_hours', async () => {
    const { FORM_NAMES, form_names } = await import('./product_auto.js')
    actors.value = [actor]
    expect(await t.run(() => form_names())).toBe(true)
    expect(await names()).toContain('ORGANIC DRIED BLUEBERRIES')
    expect((await t.db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM crm_domain_audit WHERE action = $1', [FORM_NAMES])).rows[0].n).toBe(1)
    await order(trend('BIOLOGICAL WEED KILLER POWDER'))
    expect(await t.run(() => form_names())).toBe(false) // same Team within 6 hours
    expect(await names()).not.toContain('BIOLOGICAL WEED KILLER POWDER')
    t.rt.cache = memoryCache() // cache.clear()
    expect(await t.run(() => form_names())).toBe(true)
    expect(await names()).toContain('BIOLOGICAL WEED KILLER POWDER')
  })
})
