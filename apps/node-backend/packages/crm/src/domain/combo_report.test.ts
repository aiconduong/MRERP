// Port checks for combo_report.apply_combo_sales on hand-built rows (the Python test is test_combo_report.test.ts,
// skipped until company_orders/campaigns/urls are ported). campaigns.allowed_team is replaced by its Python body.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, permissionDenied } from '@mrerp/core'
import { describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

vi.mock('./campaigns.js', () => ({
  allowed_team: (ctx: any, value: unknown) => {
    const team = String(value)
    if (!ctx.teams.some((t: any) => t.uuid === team)) throw permissionDenied('Team ngoài phạm vi được cấp.')
    return team
  },
}))

const { apply_combo_sales } = await import('./combo_report.js')

class Rollback extends Error {}

describe('combo_report port checks', () => {
  it('adds accepted company orders per person and day, keeps costs, marks partial sales', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), me = randomUUID(), gone = randomUUID()
    const ctx = { role: 'ceo', teams: [{ uuid: team, name: 'Team QA' }], employees: [{ uuid: me, team_uuid: team, code: 'NV001', name: 'QA' }] }
    const ident = { key: `${team}/${me}`, team_uuid: team, employee_uuid: me, name: 'QA', employee_code: 'NV001' }
    const base = {
      source: 'facebook_sheet', issues: ['i'], product_costs: { rows: [] },
      groups: {
        employee_uuid: [{ ...ident, count: 9 }],
        employee_date: [{ ...ident, date: '2026-10-01', count: 9, value: '9', ad_cost: '100', cost_complete: true }],
      },
    }
    const before = structuredClone(base)
    let result: any
    await t.run(() => atomic(async () => {
      const db = currentDb()
      await db.query('SET CONSTRAINTS ALL DEFERRED')
      const insert = (employee: string, date: string, pricing: any) => db.query(
        `INSERT INTO crm_domain_companyordersource (uuid, fingerprint, duplicate_key, row_number, team_uuid, employee_uuid, date, "row",
           state, version, reason, batch_id, order_id, pricing) VALUES ($1::uuid, md5($1::uuid::text), 'd', 1, $2, $3, $4, '{}', 'accepted', 1, '', $5, $6, $7)`,
        [randomUUID(), team, employee, date, randomUUID(), randomUUID(), JSON.stringify(pricing)])
      await insert(me, '2026-10-01', { amount: '799', currency: 'PHP', shipping: '80' })
      await insert(me, '2026-10-01', { amount: '1299', currency: 'PHP', shipping: null })
      await insert(gone, '2026-10-02', { amount: null })
      result = await apply_combo_sales(base, { team, from: '2026-10-01', to: '2026-10-02' }, ctx)
      throw new Rollback()
    })).catch(e => { if (!(e instanceof Rollback)) throw e })
    expect(base).toEqual(before)
    const days = result.groups.employee_date
    expect(days.map((d: any) => [d.employee_uuid, d.date, d.count, d.value, d.priced_count, d.ad_cost])).toEqual([
      [me, '2026-10-01', 2, '866844', 1, '100'],
      [me, '2026-10-02', null, null, 0, null],
      [gone, '2026-10-01', null, null, 0, null],
      [gone, '2026-10-02', 1, null, 0, null],
    ])
    expect(Object.keys(days[0])).toEqual(['key', 'team_uuid', 'employee_uuid', 'name', 'employee_code', 'date', 'count', 'value',
      'ad_cost', 'cost_complete', 'priced_count', 'sales_partial', 'ratio_applicable'])
    expect(result.groups.employee_uuid[1].name).toBe('Nhân sự lưu trong lịch sử · Team QA')
    expect(result.metrics).toMatchObject({ count: 3, value: '866844', sales_partial: true, ratio_applicable: false })
    expect(result.coverage.complete).toBe(false)
    expect(result.sales_fx.rate).toBe('398')
    expect(result.sales_source).toBe('accepted_company_orders')
    expect(result.issues).toEqual(['i'])
    expect(result.product_costs).toEqual({ rows: [] })
    expect('accounts' in result).toBe(false)
  })
})
