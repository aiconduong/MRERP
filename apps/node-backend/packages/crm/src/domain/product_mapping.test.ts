// Not in the Python suite: product_mapping building blocks checked against the production module run on CPython 3.12,
// plus the two operator commands (set_product_aliases has no Python test; reconcile_products dry run).
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { stringIO } from '../../../core/src/extra/crm-webcake-a-command.js'
import { crmTestApp } from '../platform/testing.js'
import { handle as reconcile_products } from './management/commands/reconcile_products.js'
import { handle as set_product_aliases } from './management/commands/set_product_aliases.js'
import { create } from './models.js'
import { Catalog, campaign_candidate, key, purchase_titles, repair_encoding } from './product_mapping.js'

describe('product_mapping (CPython values)', () => {
  it('repair_encoding', () => {
    const cases = ['SÃ¡ch hay', 'Sách hay', 'Ã', 'CafÃ© â€” ngon', 'ðŸ˜€ x']
    expect(cases.map(c => repair_encoding(c))).toEqual(['Sách hay', 'Sách hay', 'Ã', 'Café — ngon', '😀 x'])
  })

  it('campaign_candidate', () => {
    const names = ['NV-VIT-SÁCH HAY-[ADabc] x', 'NV-VIT-SÁCH HAY-12/11 edu 2', 'NV-VIT-SÁCH HAY-bản sao', 'NV-VIT-SÁCH HAY-ghi chú', 'NV - test - Bộ   ĐỒ CHƠI', 'NV-VIT-X [y]', 'NV-VIT-SÁCH-vd1 scale-camp nhân']
    expect(names.map(campaign_candidate)).toEqual(['SÁCH HAY', 'SÁCH HAY', 'SÁCH HAY', '', 'Bộ ĐỒ CHƠI', '', 'SÁCH'])
  })

  it('purchase_titles and key', () => {
    const labels = ['Buy 1 Book: "Atomic Habits" = 499 PHP', 'Buy 1: USB 32GB = 100 PHP', 'Buy 1 Book: A + B = 1', 'Buy 2 Books "A" "B" = 9', 'Buy 1 Book: Combo X = 1']
    expect(labels.map(purchase_titles)).toEqual([[true, ['Atomic Habits']], [true, ['USB 32GB']], [false, []], [false, ['A', 'B']], [false, []]])
    expect(['  Ａｂc  –  Đồ\tchơi ', 'ß'].map(key)).toEqual(['abc - đồ chơi', 'ss'])
  })

  it('Catalog merges reversible encoding variants', () => {
    const c = new Catalog([{ uuid: '1', name: 'SÃ¡ch', aliases: ['x'] }, { uuid: '2', name: 'Sách', aliases: [] }, { uuid: '3', name: 'Bé', aliases: ['bé'] }])
    expect([...c]).toEqual([{ uuid: '2', name: 'Sách', aliases: ['SÃ¡ch', 'x', 'Sách'] }, { uuid: '3', name: 'Bé', aliases: ['Bé', 'bé'] }])
    expect(c.redirects).toEqual({ 1: '2', 2: '2', 3: '3' })
    expect([...c.by_key.keys()].sort()).toEqual(['bé', 'sách', 'x'])
  })
})

describe('product commands', () => {
  it('set_product_aliases replaces aliases with audit and refuses conflicts', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), actor = randomUUID()
    const a = await t.run(() => create('ProductReference', { team_uuid: team, name: 'ALPHA', name_key: 'alpha' }))
    await t.run(() => create('ProductReference', { team_uuid: team, name: 'BETA', name_key: 'beta', aliases: ['b2'] }))
    const out = stringIO()
    await t.run(() => set_product_aliases({ team, product: a.uuid, expected_version: 1, alias: [' A1 ', 'A1', 'a-one'], actor, reason: 'Kiểm tra bí danh QA', stdout: out }))
    expect(out.getvalue()).toBe(`${a.uuid} version=2\n`)
    const row = (await t.db.query<any>('SELECT aliases, version, evidence FROM crm_domain_productreference WHERE uuid = $1', [a.uuid])).rows[0]
    expect(row).toEqual({ aliases: ['A1', 'a-one'], version: 2, evidence: { reason: 'Kiểm tra bí danh QA', actor, type: 'operator_verified_aliases' } })
    await expect(t.run(() => set_product_aliases({ team, product: a.uuid, expected_version: 1, alias: [], actor, reason: 'Kiểm tra bí danh QA' }))).rejects.toThrow('Version conflict; read the current reference first')
    await expect(t.run(() => set_product_aliases({ team, product: a.uuid, expected_version: 2, alias: ['B2'], actor, reason: 'Kiểm tra bí danh QA' }))).rejects.toThrow('Alias already identifies another product in this Team')
    await expect(t.run(() => set_product_aliases({ team, product: a.uuid, expected_version: 2, alias: ['null'], actor, reason: 'Kiểm tra bí danh QA' }))).rejects.toThrow('Invalid aliases')
    await expect(t.run(() => set_product_aliases({ team, product: a.uuid, expected_version: 2, alias: [], actor, reason: 'short' }))).rejects.toThrow('Provide a reason/evidence of 10–2000 characters')
    await expect(t.run(() => set_product_aliases({ team: randomUUID(), product: a.uuid, expected_version: 2, alias: [], actor, reason: 'Kiểm tra bí danh QA' }))).rejects.toThrow('Product not found in this Team')
    expect((await t.db.query<any>("SELECT COUNT(*)::int AS n FROM crm_domain_audit WHERE action = 'product.reference.aliases'")).rows[0].n).toBe(1)
  })

  it('reconcile_products dry run reports candidates without writing', async () => {
    const t = await crmTestApp([])
    const team = randomUUID()
    await t.db.query("SET session_replication_role = 'replica'") // CampaignDay.reset is not part of this test
    await t.db.query(`INSERT INTO crm_domain_campaignday (campaign_id, name, source_status, date, spend, team_uuid, employee_name, employee_code, basis, reset_id)
      VALUES ('1', 'NV-VIT-SÁCH HAY-12/11', '', '2026-11-01', 0, $1, '', '', '', $2), ('2', 'bad name', '', '2026-11-01', 0, $1, '', '', '', $2)`, [team, randomUUID()])
    await t.db.query("SET session_replication_role = 'origin'")
    const out = stringIO()
    await t.run(() => reconcile_products({ team, stdout: out }))
    const report = JSON.parse(out.getvalue())
    expect(report).toMatchObject({ applied: false, team, catalog_existing: 0, catalog_candidates: 1, webcake_receipts: 0, distinct_campaign_names: 2, inbox_unchanged: true, unresolved_orders: [] })
    expect(report.campaign_reasons).toEqual(expect.objectContaining({ matched: 1, invalid_campaign_format: 1 }))
    expect(out.getvalue()).toContain('"applied": false, "team": ')
    await expect(t.run(() => reconcile_products({ team, apply: true, reason: 'x' }))).rejects.toThrow('--apply requires --actor and a reason of at least 10 characters')
    expect((await t.db.query<any>('SELECT COUNT(*)::int AS n FROM crm_domain_productreference')).rows[0].n).toBe(0)
  })
})
