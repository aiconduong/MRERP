// Port of test_campaign_costs.py (CostDetailsTests). setUp/snapshot/sheet/preview/commit/publish are
// test_cpqc.CpqcTests'. Tests comparing with GET /api/v1/crm/reports/ run once urls.ts and webcake_reporting.ts exist.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const DEPS = has('./campaigns.ts') && has('./cpqc.ts') && has('./employee_cpqc.ts') && has('./sheet_metrics.ts')
// GET /api/v1/crm/reports/ (views.ReportsView via urls.register) and report_cpqc's sales step.
const REPORTS = DEPS && has('./urls.ts') && has('./webcake_reporting.ts')
// PolicyView preview (cpqc.ts) imports webcake_reporting for the Team's sales step.
const POLICY = DEPS && has('./webcake_reporting.ts')

const D = (v: unknown) => PyDecimal.of(String(v))
const eqDec = (a: unknown, b: unknown) => expect(D(a).eq(D(b)), `${a} != ${b}`).toBe(true)

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe.skipIf(!DEPS)('CostDetailsTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, me: string
  let connection: any, account: any
  let data: Record<string, any>

  beforeEach(async () => {
    const { CostDetailsView } = await import('./campaign_costs.js')
    const cpqc: any = await import('./cpqc.js' as string)
    const register = REPORTS ? (await import('./urls.js' as string)).register : null
    t = await crmTestApp([register ? register as (app: App) => void : (app: App) => {
      app.mount('/api/v1/crm/campaigns/cost-details/', CostDetailsView)
      app.mount('/api/v1/crm/cpqc/policies/', cpqc.PolicyView)
      app.mount('/api/v1/crm/cpqc/policies/<uuid:uuid>/commit/', cpqc.PolicyCommitView)
    }])
    await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
    ctx = context('ceo'); team = ctx['team_uuid']; me = ctx['employee_uuid']
    t.erp.context = ctx
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await snapshot()
    await sheet()
    data = { team, from: '2026-10-01', to: '2026-10-31', evidence: 'QA synthetic fixture: rate and all-recognized rule confirmed', inventory_complete: true,
      rules: { accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }], mode: 'all_recognized', campaigns: [] } }
  })

  async function snapshot(spend = '82.32', day = '2026-10-01', acc: any = null, employee: string | null = null, campaign = '1', basis = 'initial') {
    acc = acc ?? account
    const job = await t.run(() => create('CampaignReset', { account_id: acc.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day,
      currency: acc.currency, timezone: acc.timezone, status: 'complete', fetched_at: new Date() }))
    await t.run(() => create('CampaignDay', { reset_id: job.uuid, campaign_id: campaign, name: 'NV001 - VIT - QA', source_status: 'ACTIVE', date: day, spend,
      employee_uuid: employee ?? me, team_uuid: team, employee_code: 'NV001', basis }))
    const found = (await t.db.query('SELECT id FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2', [acc.uuid, day])).rows[0]
    if (found) await t.db.query('UPDATE crm_domain_campaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, job.uuid])
    else await t.run(() => create('CampaignCoverage', { account_id: acc.uuid, date: day, reset_id: job.uuid }))
    return job
  }
  async function sheet() {
    const { preview_sheet, commit_sheet } = await import('./sheet_metrics.js')
    const payload = { kind: 'sheet_metrics', team_uuid: team, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t10.000.000', costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999' }
    const p: any = await t.run(() => preview_sheet(payload, ctx))
    await t.run(() => commit_sheet(p['uuid'], { version: p['version'], complete: true, reason: 'QA replacement' }, ctx))
  }
  const qs = (q: Record<string, unknown>) => new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])).toString()
  const preview = (changes: Record<string, unknown> = {}) => t.request('POST', '/api/v1/crm/cpqc/policies/', { ...data, ...changes })
  const commit = (uuid: string) => t.request('POST', `/api/v1/crm/cpqc/policies/${uuid}/commit/`, { confirmed: true })
  async function publish(changes: Record<string, unknown> = {}) {
    const p = await preview(changes); expect(p.status, JSON.stringify(p.json)).toBe(201)
    const r = await commit(p.json['uuid']); expect(r.status, JSON.stringify(r.json)).toBe(200)
    return p
  }
  const report = (changes: Record<string, unknown> = {}) => t.request('GET', `/api/v1/crm/reports/?${qs({ report_source: 'facebook_sheet', team, from: '2026-10-01', to: '2026-10-31', ...changes })}`)
  const ledger = (changes: Record<string, unknown> = {}) => t.request('GET', `/api/v1/crm/campaigns/cost-details/?${qs({ team, from: '2026-10-01', to: '2026-10-01', ...changes })}`)
  const firstReset = async () => (await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage ORDER BY id LIMIT 1')).rows[0].reset_id
  const day = (over: Record<string, unknown>) => t.run(() => create('CampaignDay', { source_status: '', date: '2026-10-01', ...over }))

  it.skipIf(!REPORTS)('test_grouping_totals_provenance_and_current_coverage', async () => {
    await publish()
    // Obsolete snapshot must never be added to the replacement.
    const job = await snapshot('2.123456')
    await day({ reset_id: job.uuid, campaign_id: '2', name: 'NV001 - TEST - QA', spend: '1.5', employee_uuid: me, team_uuid: team })
    const response = await ledger(); expect(response.status, JSON.stringify(response.json)).toBe(200)
    const d = response.json
    expect(d['count']).toBe(1)
    eqDec(d['totals']['spend']['USD'], '3.623456')
    eqDec(d['totals']['cpqc'], (await report({ to: '2026-10-01' })).json['metrics']['ad_cost'])
    const detail = await ledger({ row: d['results'][0]['key'], signature: d['source_signature'] })
    expect(detail.json['count']).toBe(2)
    expect(new Set(detail.json['results'].map((r: any) => r['snapshot']))).toEqual(new Set([job.uuid]))
    await snapshot('3')
    expect((await ledger({ row: d['results'][0]['key'], signature: d['source_signature'] })).status).toBe(409)
  })

  it('test_missing_rate_keeps_money_and_unknown_product', async () => {
    await t.db.query(`UPDATE crm_domain_campaignday SET name = 'unstructured name'`)
    const d = (await ledger()).json
    expect(d['results'][0]['product']).toBe('Chưa xác định sản phẩm')
    eqDec(d['totals']['spend']['USD'], '82.32')
    // Prod test asserts None, but prod code (ADR-0108 default policy, USD box 26250, VIT only) answers 0;
    // the repo test was updated to 0 for the same reason. Port follows the code.
    eqDec(d['totals']['cpqc'], 0)
    expect(d['results'][0]['rate']).toBeNull()
    expect(d['coverage']['complete']).toBe(false)
  })

  it.skipIf(!POLICY)('test_zero_inventory_is_omitted_without_changing_confirmed_zero', async () => {
    await snapshot('0')
    await publish()
    const d = (await ledger()).json
    expect(d['count']).toBe(0)
    eqDec(d['totals']['cpqc'], '0')
    expect(d['coverage']['complete']).toBe(true)
    const partial = (await ledger({ to: '2026-10-02' })).json
    eqDec(partial['totals']['cpqc'], '0')
    expect(partial['coverage']['complete']).toBe(false)
  })

  it.skipIf(!REPORTS)('test_selected_policy_exclusion_preserves_zero_without_inventing_rate', async () => {
    const job = await firstReset()
    await day({ reset_id: job, campaign_id: '2', name: 'NV001 - VIT - ZERO', spend: 0, employee_uuid: me, team_uuid: team })
    await publish({ rules: { ...data['rules'], mode: 'selected', campaigns: ['act_123/2'] } })
    const d = (await ledger()).json
    eqDec(d['totals']['cpqc'], (await report({ to: '2026-10-01' })).json['metrics']['ad_cost'])
    expect(d['results'][0]['rate']).toBeNull()
  })

  it.skipIf(!POLICY)('test_pagination_filter_and_currency_totals', async () => {
    await publish()
    const job = await firstReset()
    for (let i = 0; i < 51; i++) await day({ reset_id: job, campaign_id: String(i + 2), name: `NV001 - VIT - ITEM ${i}`, spend: '1', employee_uuid: me, team_uuid: team })
    const first = (await ledger()).json, second = (await ledger({ page: 2 })).json
    expect(first['count']).toBe(52)
    expect(second['results'].length).toBe(2)
    expect(first['totals']).toEqual(second['totals'])
    const filtered = (await ledger({ product: 'ITEM 0' })).json
    expect(filtered['count']).toBe(1)
    eqDec(filtered['totals']['cpqc'], '26250')
    const second_account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_456', name: 'VND', currency: 'VND', timezone: 'Asia/Shanghai' }))
    await snapshot('1000', '2026-10-01', second_account)
    const d = (await ledger()).json
    eqDec(d['totals']['spend']['VND'], '1000')
    expect(d['totals']['cpqc']).toBe(first['totals']['cpqc'])
    expect(d['coverage']['complete']).toBe(false)
  })

  it.skipIf(!POLICY)('test_ads_own_scope_options_counts_and_drilldown', async () => {
    const other = randomUUID()
    ctx['employees'].push({ uuid: other, name: 'Other', code: 'OTHER', team_uuid: team })
    const job = await firstReset()
    await day({ reset_id: job, campaign_id: 'secret', name: 'OTHER - VIT - SECRET', spend: 100, employee_uuid: other, team_uuid: team })
    await day({ reset_id: job, campaign_id: 'unknown', name: 'Unknown secret', spend: 50 })
    await publish()
    const all_rows = (await ledger()).json
    const foreign_key = all_rows['results'].find((r: any) => r['employee_uuid'] === other)['key']
    ctx['role'] = 'ads'
    const d = (await ledger()).json
    expect(d['count']).toBe(1)
    expect(d['products']).not.toContain('SECRET')
    eqDec(d['totals']['spend']['USD'], '82.32')
    expect((await ledger({ employee: other })).status).toBe(403)
    expect((await ledger({ row: foreign_key, signature: d['source_signature'] })).status).toBe(404)
    expect((await ledger({ unassigned: '1' })).status).toBe(403)
    expect((await ledger({ account: randomUUID() })).status).toBe(403)
    expect((await ledger({ team: randomUUID() })).status).toBe(403)
    ctx['role'] = 'leader'
    expect((await ledger()).json['count']).toBe(2)
    expect((await ledger({ unassigned: '1' })).status).toBe(403)
    ctx['role'] = 'ceo'
    const unknown = (await ledger({ unassigned: '1' })).json
    expect(unknown['count']).toBe(1)
    expect(unknown['totals']['cpqc']).toBeNull()
    ctx['role'] = 'accountant'
    expect((await ledger()).status).toBe(403)
  })

  it.skipIf(!POLICY)('test_default_period_partial_selected_and_denial', async () => {
    await publish()
    const d = (await t.request('GET', `/api/v1/crm/campaigns/cost-details/?${qs({ team })}`)).json
    expect([d['from'], d['to']]).toEqual(['2026-10-01', '2026-10-01'])
    const partial = (await ledger({ to: '2026-10-02' })).json
    expect(partial['totals']).toEqual(d['totals'])
    expect(partial['coverage']['complete_accounts']).toBe(0)
    expect(partial['coverage']['complete']).toBe(false)
    expect((await ledger({ to: '2026-11-01' })).status).toBe(400)
    // fetch_context raising PermissionDenied('grant revoked') / AuthenticationFailed('employment inactive')
    for (const failure of [{ status: 403, body: { code: 'permission_denied', detail: 'grant revoked' } }, { status: 403, body: { code: 'not_authenticated', detail: 'employment inactive' } }]) {
      t.config.transport = async () => failure
      expect([401, 403]).toContain((await ledger()).status)
    }
  })
})
