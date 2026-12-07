// Port of test_sheet_cost_details.py. The Python tests read GET /api/v1/crm/reports/ (report_sheet, then
// ads_participation / mkt_sales_display): they run once urls/views and campaign_identity are ported.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiError } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PyValueError } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { import_details, report_details } from './sheet_cost_details.js'
import { commit_sheet, preview_sheet } from './sheet_metrics.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const API = has('./campaign_identity.ts') && has('./urls.ts') && has('./views.ts')
const uuid4 = () => randomUUID()

function context(role = 'ceo') {
  const team = uuid4(), other = uuid4(), person = uuid4()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe('SheetCostDetailTests', () => {
  let t: CrmTestApp, ctx: Record<string, any>, team: string, when: Date
  const raw = '01/10\tPRODUCT ONE\tNV001\tAGENCY\t1.234,50\t26.250,000\t0,05\tAccount'

  beforeEach(async () => {
    t = await crmTestApp(API ? [(await import('./urls.js' as string)).register] : [])
    await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
    ctx = context('ceo')
    team = ctx.team_uuid
    t.erp.context = ctx
    when = new Date()
  })

  const load = (text?: string, opts: { when?: Date } = {}) => t.run(() => import_details(text || raw, {
    team, employees: ctx.employees, year: 2026, source: 'Synthetic CHI PHÍ', observed_at: opts.when ?? when,
  }))
  const report = async (params: Record<string, string> = {}) => {
    const q = new URLSearchParams({ report_source: 'sheet', view: 'product_day', team, from: '2026-10-01', to: '2026-10-02', ...params })
    return t.request('GET', `/api/v1/crm/reports/?${q}`)
  }
  const snapshots = async () => Number((await t.db.query('SELECT count(*) AS n FROM crm_domain_sheetcostsnapshot')).rows[0].n)

  it.skipIf(!API)('test_preserves_totals_decimal_duplicate_rows_and_idempotence', async () => {
    const p: any = await t.run(() => preview_sheet({ kind: 'sheet_metrics', team_uuid: team, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t5000', costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999' }, ctx))
    await t.run(() => commit_sheet(p.uuid, { version: p.version, complete: true }, ctx))
    const before = (await report()).json
    const text = raw + '\n' + raw
    await load(text); await load(text)
    expect(await snapshots()).toBe(1)
    const after = (await report()).json
    const details = after.product_costs
    delete after.product_costs
    expect(after).toEqual(before)
    expect(details.details.length).toBe(2)
    expect(PyDecimal.of(details.ad_cost).eq('2469')).toBe(true)
    expect(details.days[1].ad_cost).toBeNull()
    expect(details.complete).toBe(false)
    expect(details.details[0].rate).toBe('26250.000')
    expect(details.details[0].ads_spend).toBe('0.05')
    expect(details.details[0].account_name).toBe('Account')
  })

  it.skipIf(!API)('test_scope_before_details_and_no_source_accounts_exposed', async () => {
    await load()
    ctx.role = 'ads'
    expect((await report()).json.product_costs.details.length).toBe(1)
    expect((await report({ employee: uuid4() })).status).toBe(400)
    ctx.employee_uuid = uuid4()
    expect((await report()).json.product_costs.details).toEqual([])
    ctx.role = 'leader'; ctx.teams = []
    expect((await report()).status).toBe(403)
  })

  it.skipIf(!API)('test_replacement_not_addition_and_invalid_input_atomic', async () => {
    await load()
    await load(raw.replace('1.234,50', '0'), { when: new Date(when.getTime() + 1000) })
    expect(PyDecimal.of((await report()).json.product_costs.ad_cost).eq(0)).toBe(true)
    for (const bad of [raw.replace('NV001', 'UNKNOWN'), raw.replace('1.234,50', 'NaN'), raw + '\textra']) {
      await expect(load(bad)).rejects.toThrow(PyValueError)
    }
    expect(await snapshots()).toBe(2)
  })

  // Node-only check of the same rules through the module functions (runs before the report view exists).
  it('import_details and report_details directly (node port)', async () => {
    const text = raw + '\n' + raw
    const a = await load(text), b = await load(text)
    expect(b.uuid).toBe(a.uuid)
    expect(await snapshots()).toBe(1)
    const r: any = await t.run(() => report_details(['2026-10-01', '2026-10-02'], [team], null, ctx))
    expect(r.details.length).toBe(2)
    expect(r.details[0]).toMatchObject({ date: '2026-10-01', product: 'PRODUCT ONE', employee_code: 'NV001', ad_cost: '1234.50', rate: '26250.000', ads_spend: '0.05', account_name: 'Account', source_row: `${a.uuid}/1` })
    expect(r.ad_cost).toBe('2469.00')
    expect(r.rows).toEqual([{ name: 'PRODUCT ONE', ad_cost: '2469.00', days: [] }])
    expect(r.days).toEqual([{ date: '2026-10-01', ad_cost: '2469.00', complete: false }, { date: '2026-10-02', ad_cost: null, complete: false }])
    expect(r.observed_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{6})?\+00:00$/)
    await load(raw.replace('1.234,50', '0'), { when: new Date(when.getTime() + 1000) })
    expect((await t.run(() => report_details(['2026-10-01'], [team], null, ctx)) as any).ad_cost).toBe('0')
    for (const bad of [raw.replace('NV001', 'UNKNOWN'), raw.replace('1.234,50', 'NaN'), raw + '\textra']) {
      await expect(load(bad)).rejects.toThrow(PyValueError)
    }
    expect(await snapshots()).toBe(2)
    const ads = { ...ctx, role: 'ads' }
    expect((await t.run(() => report_details(['2026-10-01'], [team], null, ads)) as any).details.length).toBe(1)
    await expect(t.run(() => report_details(['2026-10-01'], [team], uuid4(), ads))).rejects.toBeInstanceOf(ApiError)
    expect((await t.run(() => report_details(['2026-10-01'], [team], null, { ...ads, employee_uuid: uuid4() })) as any).details).toEqual([])
    expect(await t.run(() => report_details(['2026-10-01'], [uuid4()], null, ctx))).toBeNull()
  })
})
