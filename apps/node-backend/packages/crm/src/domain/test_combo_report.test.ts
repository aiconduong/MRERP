// Port of crm_domain/test_combo_report.py (ComboReportTests, on the CompanyOrderTests fixture).
// Needs company_orders (campaign_identity), campaigns.allowed_team and, for the last part, the CRM urls
// (/api/v1/crm/reports/ with cpqc.report_cpqc patched): skipped until those modules resolve (TODO-PORT.md).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from '@mrerp/core'
import { describe, expect, it, vi } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { context, source_row, upload } from './crm_sales_testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { deepcopy } from '../../../core/src/extra/crm-products-b-py.js'

const patched = vi.hoisted(() => ({ report: null as any }))
vi.mock('./cpqc.js', async importOriginal => {
  const real: any = await importOriginal().catch(() => ({}))
  return { ...real, report_cpqc: async (...a: any[]) => (patched.report ? deepcopy(patched.report) : real.report_cpqc(...a)) }
})

const co = await import('./company_orders.js').catch(() => null)
const campaigns = await import(/* @vite-ignore */ './campaigns' + '.js').catch(() => null)
const urlsPath = './urls.js'
const urls: any = await import(/* @vite-ignore */ urlsPath).catch(() => null)
const { apply_combo_sales } = await import('./combo_report.js')
const { project } = await import('./mkt_sales_display.js')
const { report_sheet } = await import('./sheet_metrics.js')

describe.skipIf(!co || !campaigns || !urls)('ComboReportTests', () => {
  async function daily_overlay(count: number, php: string, priced: number, shown: (base: any) => any = b => b) {
    const t = await crmTestApp([(app: App, config: any) => urls.register(app, config)])
    t.config.extra.CRM_MEDIA_ROOT = mkdtempSync(join(tmpdir(), 'crm-media-'))
    t.rt.now = () => new Date('2026-11-10T03:00:00Z')
    const ctx: any = context()
    t.erp.context = ctx
    await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
    const preview = async (rows: any[][]) => t.run(async () => co!.preview_company(await upload(rows), 'Asia/Ho_Chi_Minh', {}, ctx))
    const commit = (p: any) => t.run(() => co!.commit_company(p.uuid, p.version, ctx))

    const a = source_row({ phone: '111' }); a[8] = 'Combo = 799 PHP + 80 PHP Shipping'
    const b = source_row({ time: 2, phone: '222' }); b[8] = 'Combo = 1299 PHP, Free shipping'
    const c = source_row({ time: 3, phone: '333' }); c[8] = 'Unknown'
    await commit(await preview([a, b, c, source_row({ time: 4 }), source_row({ time: 5 })]))
    const params = { team: ctx.team_uuid, from: '2026-10-01', to: '2026-10-03' }
    const base: any = await t.run(() => report_sheet(params, ctx))
    for (const r of base.groups.employee_date) Object.assign(r, { value: '999999', count: 99, ad_cost: '100', cost_complete: true })
    const original = deepcopy(base)
    const result = await t.run(() => apply_combo_sales(base, params, ctx))
    expect(base).toEqual(original)
    expect(result.metrics.count).toBe(count)
    expect(PyDecimal.of(result.metrics.value).eq(PyDecimal.of(php).mul('398'))).toBe(true)
    expect(result.metrics.ratio_applicable).toBe(false)
    const days = result.groups.employee_date
    expect(days[0].priced_count).toBe(priced)
    expect(days[1].value).toBeNull(); expect(days[1].count).toBeNull()
    expect(days[1].ad_cost).toBe('100')
    const other = { ...params, team: ctx.teams[1].uuid }
    const empty = await t.run(async () => apply_combo_sales(await report_sheet(other, ctx), other, ctx))
    expect(empty.metrics.value).toBeNull()
    patched.report = base
    let response
    try {
      response = await t.request('GET', `/api/v1/crm/reports/?${new URLSearchParams({ ...params, report_source: 'facebook_sheet' })}`)
    } finally {
      patched.report = null
    }
    expect(response.status).toBe(200)
    expect(response.json).toEqual(JSON.parse(JSON.stringify(shown(base))))
    expect('sales_fx' in response.json).toBe(false)
    expect(response.json.metrics.count).not.toBe(count)
    expect(JSON.stringify(response.json)).not.toContain('Khách giả')
  }

  // Stale in prod: since 18/11/2026 company_orders.classify accepts the first of the two repeated rows (source_row(4) and
  // source_row(5)) instead of holding both for review, so prod Python counts 4 orders, not 3 (see test_company_orders);
  // and since ADR-0075 ReportsView answers mkt_sales_display.project(report) (values at 90%), not the patched report as is.
  it.skip('test_daily_overlay_missing_days_currency_and_scope', () => daily_overlay(3, '2178', 2))
  it('test_daily_overlay_missing_days_currency_and_scope (current classify)', () => daily_overlay(4, '3477', 2, b => project(b))) // + the accepted repeat 'Combo 2 sách = 1299 PHP' (no shipping: not complete)
})
