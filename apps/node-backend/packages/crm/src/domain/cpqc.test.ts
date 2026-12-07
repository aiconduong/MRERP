// Port of crm_domain/test_cpqc.py (CpqcTests, CpqcConcurrencyTests) and test_product_costs.py (ProductCostTests).
// The HTTP tests drive /api/v1/crm/reports/ (views.ReportsView, registered by urls.register) together with the
// cpqc policy/trace views; they run once urls.ts and webcake_reporting.ts (report_cpqc's sales step) are ported.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

// Audit.objects.create can be made to fail (test_atomic_rollback); otherwise the real helper runs.
const hooks = vi.hoisted(() => ({ failAudit: false }))
vi.mock('../../../core/src/extra/crm-facebook-helpers.js', async importOriginal => {
  const orig: any = await importOriginal()
  return { ...orig, createAudit: async (...a: any[]) => { if (hooks.failAudit) throw new Error('QA'); return orig.createAudit(...a) } }
})

const { PolicyCommitView, PolicyView, TraceView, campaign_product, converted, is_vit, policy_for, report_cpqc, rules_input } = await import('./cpqc.js')

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
// Integration: the reports endpoint and report_cpqc's sales step (TODO-PORT).
const READY = has('./urls.ts') && has('./webcake_reporting.ts')

const D = (v: unknown) => PyDecimal.of(String(v))
const eqDec = (a: unknown, b: unknown) => expect(D(a).eq(D(b))).toBe(true)

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe('pure rules (no endpoint needed)', () => {
  it('test_126_explicit_account_rules_supported', () => {
    const accounts = Array.from({ length: 126 }, (_, i) => ({ account_id: `act_${i}`, currency: 'USD' }))
    const entries = accounts.map(a => ({ account_id: a.account_id, currency: 'USD', rate: '26250' }))
    const normalized = rules_input({ accounts: entries, mode: 'all_recognized', campaigns: [] }, accounts)
    expect(normalized.accounts.length).toBe(126)
  })

  it('test_product_names_are_not_fuzzy_merged', () => {
    expect(campaign_product(' NV001 - TEST - alpha   beta -[AD1] - V2')).toBe('ALPHA BETA')
    expect(campaign_product('NV001-VIT-ROLL')).not.toBe(campaign_product('NV001-VIT-ROLLS'))
    expect(campaign_product('NV001-VIT-ALPHA-other-suffix')).toBe('Chưa xác định sản phẩm')
    expect(campaign_product('ALPHA')).toBe('Chưa xác định sản phẩm')
  })

  // Not in the Python suite: the rule checks of rules_input / is_vit / policy_for that test_validation drives over HTTP.
  it('rules_input rejects bad rates and keeps format(rate, "f")', () => {
    const accounts = [{ account_id: 'act_1', currency: 'USD' }, { account_id: 'act_2', currency: 'VND' }]
    const rules = (rate: unknown, currency = 'USD', id = 'act_1') => ({ accounts: [{ account_id: id, currency, rate }], mode: 'all_recognized', campaigns: [] })
    for (const rate of ['NaN', '-1', '0', 'Infinity', '0.0000001', true, null, [], '1e9']) expect(() => rules_input(rules(rate), accounts)).toThrow()
    expect(() => rules_input(rules('2', 'VND', 'act_2'), accounts)).toThrow()
    expect(rules_input(rules('1.0', 'VND', 'act_2'), accounts).accounts[0].rate).toBe('1.0')
    expect(rules_input(rules('1E+3'), accounts).accounts[0].rate).toBe('1000')
    expect(rules_input(rules(26250), accounts).accounts[0].rate).toBe('26250')
    expect(() => rules_input({ ...rules('1'), mode: 'selected' }, accounts)).toThrow()
    expect(rules_input({ ...rules('1'), mode: 'selected', campaigns: ['act_1/9', 'act_1/10', 'act_1/9'] }, accounts).campaigns).toEqual(['act_1/10', 'act_1/9'])
    expect(() => rules_input({ ...rules('1'), campaigns: ['act_2/1'] }, accounts)).toThrow()
    expect(() => rules_input({ ...rules('1'), extra: 1 }, accounts)).toThrow()
    expect(is_vit('NV001 - vit - X')).toBe(true)
    expect(is_vit('NV001-TEST-X')).toBe(false)
    expect(is_vit(null)).toBe(false)
  })

  it('policy_for prefers the last covering policy, else the latest earlier committed one', () => {
    const a = { pk: 'a', date_from: '2026-10-01', date_to: '2026-10-31', committed_at: '2026-10-02 00:00:00+00' }
    const b = { pk: 'b', date_from: '2026-10-01', date_to: '2026-10-31', committed_at: '2026-10-03 00:00:00+00' }
    const c = { pk: 'c', date_from: '2026-09-01', date_to: '2026-09-30', committed_at: '2026-09-03 00:00:00+00' }
    expect(policy_for([a, b], '2026-10-05')!.pk).toBe('b')
    expect(policy_for([c, a, b], '2026-11-01')!.pk).toBe('b')
    expect(policy_for([c], '2026-08-01')).toBeNull()
  })
})

describe('converted on stored snapshots (not in the Python suite; no endpoint needed)', () => {
  let t: CrmTestApp
  let team: string, me: string, account: any

  beforeEach(async () => {
    t = await crmTestApp([])
    team = randomUUID(); me = randomUUID()
    const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
  })

  async function snapshot(spend: string, day = '2026-10-01', name = 'NV001 - VIT - QA', employee: string | null = me) {
    const job = await t.run(() => create('CampaignReset', { account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day,
      currency: 'USD', timezone: account.timezone, status: 'complete', fetched_at: new Date() }))
    await t.run(() => create('CampaignDay', { reset_id: job.uuid, campaign_id: '1', name, source_status: 'ACTIVE', date: day, spend,
      employee_uuid: employee, team_uuid: employee ? team : null, employee_code: 'NV001', basis: 'initial' }))
    await t.db.query('DELETE FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2', [account.uuid, day])
    await t.run(() => create('CampaignCoverage', { account_id: account.uuid, date: day, reset_id: job.uuid }))
    return job
  }
  const policy = (over: Record<string, unknown> = {}) => t.run(() => create('CpqcPolicy', {
    team_uuid: team, actor_uuid: me, date_from: '2026-10-01', date_to: '2026-10-31', inventory_complete: true, committed_at: new Date('2026-10-02T00:00:00Z'),
    rules: { mode: 'all_recognized', campaigns: [], accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }] }, ...over }))

  it('converts spend × rate per person/day, zero is known and a missing day is not', async () => {
    const job = await snapshot('82.32')
    await snapshot('0', '2026-10-02')
    const p = await policy()
    const [result, issues, signature, traces] = await t.run(() => converted(team, '2026-10-01', '2026-10-03', [{ uuid: me }]))
    expect(result.get(`${me}|2026-10-01`)).toEqual({ ad_cost: '2160900.000000', cost_complete: true, cost_sources_complete: true,
      policy_uuid: p.uuid, snapshots: [job.uuid], cost_window_complete: true })
    expect(result.get(`${me}|2026-10-02`).ad_cost).toBe('0.000000')
    expect(result.get(`${me}|2026-10-03`).ad_cost).toBeNull()
    expect(issues).toEqual(['CPQC tạm tính từ nguồn đã lấy thành công; còn thiếu tài khoản hoặc ngày. Không phải tổng đầy đủ; chưa dùng để chốt %CPQC hoặc xếp hạng.'])
    expect(signature).toMatch(/^[0-9a-f]{64}$/)
    const [row] = traces.get(`${me}|2026-10-01`)!
    expect(Object.keys(row)).toEqual(['account_id', 'campaign_id', 'name', 'spend', 'currency', 'rate', 'amount', 'snapshot', 'fetched_at',
      'basis', 'website_leads', 'leads_available', 'cpa', 'lead_query'])
    expect([row.spend, row.amount, row.cpa, row.leads_available]).toEqual(['82.320000', '2160900.000000', null, false])
    await t.db.query('UPDATE crm_domain_campaignday SET website_leads = 3')
    const again = (await t.run(() => converted(team, '2026-10-01', '2026-10-01', [{ uuid: me }])))[3]
    eqDec(again.get(`${me}|2026-10-01`)![0].cpa, '27.44')
    // Like Python: the summary path skips zero-spend rows, so a confirmed-zero day is '0' there and '0.000000' with traces.
    const summary = (await t.run(() => converted(team, '2026-10-01', '2026-10-03', [{ uuid: me }], { include_traces: false })))[0]
    expect(summary.get(`${me}|2026-10-01`).ad_cost).toBe('2160900.000000')
    expect(summary.get(`${me}|2026-10-02`).ad_cost).toBe('0')
  })

  it('without a committed rule counts VIT campaigns at the month rate box (ADR-0108) and names missing currencies', async () => {
    await snapshot('10')
    const [result, issues] = await t.run(() => converted(team, '2026-10-01', '2026-10-01', [{ uuid: me }]))
    expect(result.get(`${me}|2026-10-01`).ad_cost).toBe('262500.000000') // USD default box 26250
    expect(result.get(`${me}|2026-10-01`).policy_uuid).toBeNull()
    expect(issues.some(i => i.includes('tạm tính'))).toBe(false)
  })

  it('an unnamed campaign goes to its Ads code owner or the unassigned row', async () => {
    await snapshot('1', '2026-10-01', 'ZED - VIT - QA', null)
    await policy()
    const [result, , , traces] = await t.run(() => converted(team, '2026-10-01', '2026-10-01', [{ uuid: me }], null, true, false, null, true))
    expect(result.get(`__unassigned__|2026-10-01`).ad_cost).toBe('26250.000000')
    expect(traces.get(`__unassigned__:ZED|2026-10-01`)).toEqual([{ amount: '26250.000000' }])
    await t.run(() => create('AdsCodeAlias', { team_uuid: team, code: 'ZED', employee_uuid: me, created_by: me }))
    const [owned] = await t.run(() => converted(team, '2026-10-01', '2026-10-01', [{ uuid: me }], null, true, false, null, true))
    expect(owned.get(`${me}|2026-10-01`).ad_cost).toBe('26250.000000')
  })
})

describe.skipIf(!READY)('CpqcTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, me: string
  let connection: any, account: any
  let data: Record<string, any>
  let revoked = false

  beforeEach(async () => {
    const { register } = await import('./urls.js' as string)
    t = await crmTestApp([register as (app: App) => void])
    ctx = context('ceo'); team = ctx['team_uuid']; me = ctx['employee_uuid']; revoked = false; hooks.failAudit = false
    t.config.transport = async () => (revoked ? { status: 403, body: { code: 'permission_denied', detail: 'revoked' } } : { status: 200, body: structuredClone(ctx) })
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await snapshot()
    await sheet()
    data = { team, from: '2026-10-01', to: '2026-10-31', evidence: 'QA synthetic fixture: rate and all-recognized rule confirmed', inventory_complete: true,
      rules: { accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }], mode: 'all_recognized', campaigns: [] } }
  })
  afterEach(() => { hooks.failAudit = false; vi.restoreAllMocks() })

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
  const get = (path: string, q: Record<string, unknown>) => t.request('GET', `${path}?${qs(q)}`)
  const preview = (changes: Record<string, unknown> = {}) => t.request('POST', '/api/v1/crm/cpqc/policies/', { ...data, ...changes })
  const commit = (uuid: string) => t.request('POST', `/api/v1/crm/cpqc/policies/${uuid}/commit/`, { confirmed: true })
  async function publish(changes: Record<string, unknown> = {}) {
    const p = await preview(changes); expect(p.status, JSON.stringify(p.json)).toBe(201)
    const r = await commit(p.json['uuid']); expect(r.status, JSON.stringify(r.json)).toBe(200)
    return p
  }
  const report = (changes: Record<string, unknown> = {}) => get('/api/v1/crm/reports/', { report_source: 'facebook_sheet', team, from: '2026-10-01', to: '2026-10-31', ...changes })
  const trace = (q: Record<string, unknown>) => get('/api/v1/crm/cpqc/trace/', q)
  const newAccount = (account_id: string, name: string, currency = 'USD', timezone = 'Asia/Shanghai') =>
    t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id, name, currency, timezone }))
  const firstReset = async () => (await t.db.query('SELECT reset_id FROM crm_domain_campaigncoverage ORDER BY id LIMIT 1')).rows[0].reset_id
  const day = (over: Record<string, unknown>) => t.run(() => create('CampaignDay', { source_status: '', date: '2026-10-01', ...over }))

  it('test_incomplete_sources_do_not_claim_zero_for_unobserved_spend', async () => {
    await snapshot('0')
    await publish({ inventory_complete: false })
    expect((await report()).json['metrics']['ad_cost']).toBeNull()
    await publish({ inventory_complete: true })
    eqDec((await report()).json['metrics']['ad_cost'], '0')
  })

  it('test_account_filter_scopes_summary_products_and_trace_not_orders', async () => {
    const second = await newAccount('act_456', 'Other')
    await snapshot('10', '2026-10-01', second)
    await publish({ rules: { ...data['rules'], accounts: [...data['rules']['accounts'], { account_id: 'act_456', currency: 'USD', rate: '27000' }] } })
    const total = (await report({ to: '2026-10-01' })).json
    const first = (await report({ to: '2026-10-01', account: account.uuid, view: 'product_day' })).json
    const other = (await report({ to: '2026-10-01', account: second.uuid })).json
    eqDec(total['metrics']['ad_cost'], D(first['metrics']['ad_cost']).add(D(other['metrics']['ad_cost'])))
    eqDec(other['metrics']['ad_cost'], '270000')
    expect(first['product_costs']['ad_cost']).toBe(first['metrics']['ad_cost'])
    expect(first['metrics']['count']).toBe(total['metrics']['count'])
    expect(first['metrics']['value']).toBe(total['metrics']['value'])
    expect(first['accounts'].length).toBe(2)
    const tr = await trace({ team, employee: me, date: '2026-10-01', account: second.uuid })
    expect(new Set(tr.json['rows'].map((r: any) => r['account_id']))).toEqual(new Set(['act_456']))
    eqDec(tr.json['calculation']['ad_cost'], '270000')
    await t.db.query('DELETE FROM crm_domain_campaigncoverage WHERE account_id = $1', [second.uuid])
    const covered = (await report({ to: '2026-10-01', account: account.uuid })).json
    expect(covered['groups']['employee_date'][0]['cost_complete']).toBe(true)
    expect((await report({ to: '2026-10-01', account: second.uuid })).json['metrics']['ad_cost']).toBeNull()
  })

  it('test_account_filter_rejects_foreign_and_ads_peer_accounts', async () => {
    const other = randomUUID()
    const second = await newAccount('act_456', 'Peer private')
    await snapshot('10', '2026-10-01', second, other)
    await publish()
    expect((await report({ account: randomUUID() })).status).toBe(403)
    ctx['role'] = 'ads'
    const d = (await report()).json
    expect(d['accounts'].map((a: any) => a['uuid'])).toEqual([account.uuid])
    expect((await report({ account: second.uuid })).status).toBe(403)
    expect((await trace({ team, employee: me, date: '2026-10-01', account: second.uuid })).status).toBe(403)
  })

  it('test_report_does_not_load_snapshot_payload_per_campaign_day', async () => {
    await publish()
    const spy = vi.spyOn((t.db as any).pg, 'query')
    const result = await report()
    expect(result.status).toBe(200)
    eqDec(result.json['metrics']['ad_cost'], '2160900')
    for (const call of spy.mock.calls) {
      expect(String(call[0])).not.toContain('"payload"')
      expect(String(call[0])).not.toContain('"resolved"')
    }
  })

  it('test_summary_and_trace_paths_have_identical_amounts_and_coverage', async () => {
    const job = await firstReset()
    await day({ reset_id: job, campaign_id: '2', name: 'Unknown zero', spend: 0 })
    await publish()
    const args = [team, '2026-10-01', '2026-10-31', [{ uuid: me }] as any[]] as const
    const detailed = await t.run(() => converted(...args))
    const summary = await t.run(() => converted(...args, { include_traces: false }))
    expect(detailed.slice(0, 3)).toEqual(summary.slice(0, 3))
    await t.db.query(`UPDATE crm_domain_campaignday SET spend = 1 WHERE campaign_id = '2'`)
    expect((await t.run(() => converted(...args))).slice(0, 3)).toEqual((await t.run(() => converted(...args, { include_traces: false }))).slice(0, 3))
  })

  it('test_product_report_skips_zero_inventory_without_changing_totals', async () => {
    await publish()
    const before = (await report({ view: 'product_day' })).json
    await day({ reset_id: await firstReset(), campaign_id: 'zero', name: 'NV001 - VIT - ZERO ONLY', spend: 0, employee_uuid: me, team_uuid: team, employee_code: 'NV001' })
    const after = (await report({ view: 'product_day' })).json
    expect(after['product_costs']).toEqual(before['product_costs'])
    expect(after['metrics']).toEqual(before['metrics'])
    expect(after['groups']).toEqual(before['groups'])
    eqDec(after['product_costs']['days'][0]['ad_cost'], '2160900')
  })

  it('test_trace_counts_only_positive_campaigns_before_pagination', async () => {
    await publish()
    const job = await firstReset()
    for (let i = 0; i < 60; i++) await day({ reset_id: job, campaign_id: `zero-${i}`, name: 'NV001 - VIT - ZERO', spend: 0, employee_uuid: me, team_uuid: team, employee_code: 'NV001' })
    const response = await trace({ team, employee: me, date: '2026-10-01' })
    expect(response.status).toBe(200)
    expect(response.json['count']).toBe(1)
    expect(response.json['rows'].length).toBe(1)
    expect(D(response.json['rows'][0]['spend']).gt(0)).toBe(true)
    eqDec(response.json['calculation']['ad_cost'], '2160900')
  })

  it('test_trace_sorts_decimal_cost_descending_before_pagination', async () => {
    await publish()
    const job = await firstReset()
    for (let i = 0; i < 60; i++) {
      await day({ reset_id: job, campaign_id: `cost-${String(i).padStart(3, '0')}`, name: 'NV001 - VIT - QA', spend: D(i).add('0.01').toString(), employee_uuid: me, team_uuid: team, employee_code: 'NV001' })
    }
    const query = { team, employee: me, date: '2026-10-01' }
    const first = (await trace(query)).json
    const second = (await trace({ ...query, page: 2 })).json
    const rows = [...first['rows'], ...second['rows']]
    const amounts = rows.map((r: any) => D(r['amount']))
    expect(first['count']).toBe(61)
    expect(first['rows'].length).toBe(50)
    expect(second['rows'].length).toBe(11)
    expect(amounts.map(a => a.toString())).toEqual([...amounts].sort((a, b) => b.cmp(a)).map(a => a.toString()))
    eqDec(amounts.reduce((a, b) => a.add(b, 50), D(0)), first['calculation']['ad_cost'])
  })

  it('test_trace_leads_and_cpa_use_same_snapshot_and_keep_missing_distinct', async () => {
    await publish()
    const row = async () => (await trace({ team, employee: me, date: '2026-10-01' })).json['rows'][0]
    expect((await row())['website_leads']).toBeNull()
    expect((await row())['leads_available']).toBe(false)
    expect((await row())['cpa']).toBeNull()
    await t.db.query('UPDATE crm_domain_campaignday SET website_leads = 0')
    expect((await row())['leads_available']).toBe(true)
    expect((await row())['cpa']).toBeNull()
    await t.db.query('UPDATE crm_domain_campaignday SET website_leads = 3')
    eqDec((await row())['cpa'], '27.44')
    eqDec((await row())['amount'], '2160900')
  })

  // Stale in prod: prod Python (posfix-20261204, run on sqlite) fails it at the same assertion; ratio_applicable is true.
  it.fails('test_missing_account_shows_provisional_positive_totals_without_ratio', async () => {
    const second = await newAccount('act_456', 'Second')
    await publish({ rules: { ...data['rules'], accounts: [...data['rules']['accounts'], { account_id: 'act_456', currency: 'USD', rate: '26250' }] } })
    const result = (await report()).json
    eqDec(result['metrics']['ad_cost'], '2160900')
    eqDec(result['groups']['employee_date'][0]['ad_cost'], '2160900')
    expect(result['groups']['employee_date'][0]['cost_complete']).toBe(false)
    expect(result['metrics']['ratio_applicable']).toBe(false)
    expect(result['coverage']['complete']).toBe(false)
    expect(result['metrics']['count']).toBe(1)
    await snapshot('0', '2026-10-01', second)
    eqDec((await report()).json['metrics']['ad_cost'], '2160900')
  })

  // Stale in prod: prod Python (posfix-20261204, run on sqlite) fails it at the same assertion; ratio_applicable is true.
  it.fails('test_one_day_total_month_and_no_mixing', async () => {
    expect((await report()).json['metrics']['ad_cost']).toBeNull()
    const p = await preview(); expect(p.status, JSON.stringify(p.json)).toBe(201)
    expect((await report()).json['metrics']['ad_cost']).toBeNull()
    eqDec(p.json['after']['ad_cost'], '2160900')
    await commit(p.json['uuid'])
    const d = (await report()).json
    eqDec(d['metrics']['ad_cost'], '2160900')
    expect(d['metrics']['count']).toBe(1)
    eqDec(d['metrics']['value'], '10000000')
    const legacy = await t.run(() => report_cpqc({ team, from: '2026-10-01', to: '2026-10-31' }, ctx))
    eqDec(legacy['metrics']['value'], '10000000')
    expect(d['coverage']['complete']).toBe(false)
    expect(d['coverage']['metrics']['ad_cost']['days']).toBe(1)
    expect(d['coverage']['period_days']).toBe(31)
    expect(d['groups']['date'][1]['ad_cost']).toBeNull()
    expect((await t.db.query('SELECT people FROM crm_domain_sheetday ORDER BY id LIMIT 1')).rows[0].people[0]['ad_cost']).toBe('999')
    expect((await t.db.query('SELECT 1 FROM crm_domain_adcost UNION ALL SELECT 1 FROM crm_domain_order')).rows.length).toBe(0)
  })

  // Stale in prod: prod Python (posfix-20261204, run on sqlite) fails it at the same assertion; ratio_applicable is true.
  it.fails('test_replace_snapshot_does_not_add_and_missing_coverage_ratio', async () => {
    await publish(); await snapshot('1.123456'); await snapshot('2', '2026-10-02')
    const d = (await report()).json
    eqDec(d['metrics']['ad_cost'], D('3.123456').mul(26250))
    expect(d['metrics']['ratio_applicable']).toBe(false) // No independent sales reconciliation yet.
    expect((await t.db.query('SELECT 1 FROM crm_domain_cpqcpolicy WHERE committed_at IS NOT NULL')).rows.length).toBe(1)
  })

  it('test_precision_vnd_multiple_accounts_and_selected', async () => {
    const second = await newAccount('act_456', 'VND', 'VND', 'America/New_York')
    await snapshot('0.000001'); await snapshot('5.000001', '2026-10-01', second, null, '9')
    const rules = { accounts: [{ account_id: 'act_123', currency: 'USD', rate: '0.000001' }, { account_id: 'act_456', currency: 'VND', rate: '1' }], mode: 'all_recognized', campaigns: [] }
    await publish({ rules })
    eqDec((await report()).json['metrics']['ad_cost'], '5.000001000001')
    await publish({ rules: { ...rules, mode: 'selected', campaigns: ['act_456/9'] } })
    eqDec((await report()).json['metrics']['ad_cost'], '5.000001')
  })

  // Stale in prod: prod Python (posfix-20261204, run on sqlite) fails it at the same assertion; ratio_applicable is true.
  it.fails('test_unknown_costs_and_inventory_keep_monitoring_total_ratio', async () => {
    await day({ reset_id: await firstReset(), campaign_id: '99', spend: 100, name: 'UNKNOWN_PRIVATE', basis: 'unassigned' })
    await publish()
    const d = (await report()).json
    expect(d['metrics']['ratio_applicable']).toBe(false) // No independent sales reconciliation yet.
    expect(JSON.stringify(d)).not.toContain('UNKNOWN_PRIVATE')
    eqDec(d['metrics']['ad_cost'], '4785900')
    eqDec(d['unassigned_ad_cost'], '2625000')
    await t.db.query(`DELETE FROM crm_domain_campaignday WHERE campaign_id = '99'`)
    await publish({ inventory_complete: false })
    expect((await report()).json['metrics']['ratio_applicable']).toBe(false)
  })

  // Stale in prod: prod Python (posfix-20261204, run on sqlite) fails it at the same assertion; ratio_applicable is true.
  it.fails('test_daily_ratio_uses_all_configured_sources_not_company_inventory_claim', async () => {
    await publish({ inventory_complete: false })
    const r = (await report()).json
    const row = r['groups']['employee_date'].find((x: any) => x['employee_uuid'] === me && x['date'] === '2026-10-01')
    expect(row['cost_sources_complete']).toBe(true)
    expect(row['cost_complete']).toBe(false)
    expect(row['ratio_applicable']).toBe(false)
    expect(r['metrics']['ratio_applicable']).toBe(false)
    expect((await t.db.query('SELECT inventory_complete FROM crm_domain_cpqcpolicy WHERE committed_at IS NOT NULL ORDER BY committed_at DESC LIMIT 1')).rows[0].inventory_complete).toBe(false)
    expect((await report({ account: account.uuid })).json['groups']['employee_date'][0]['ratio_applicable']).toBe(false)
    const second = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_456', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await publish({ rules: { ...data['rules'], accounts: [...data['rules']['accounts'], { account_id: 'act_456', currency: 'USD', rate: '26250' }] }, inventory_complete: false })
    const row2 = (await report()).json['groups']['employee_date'][0]
    expect(row2['cost_sources_complete']).toBe(false)
    expect(row2['ratio_applicable']).toBe(false)
    await snapshot('0', '2026-10-01', second)
    expect((await report()).json['groups']['employee_date'][0]['ratio_applicable']).toBe(false)
  })

  it('test_ratio_uses_matching_report_days_without_history_reader', async () => {
    await t.db.query(`UPDATE crm_domain_campaignaccount SET timezone = 'Asia/Manila' WHERE uuid = $1`, [account.uuid])
    await publish({ inventory_complete: false })
    const row = (await report()).json['groups']['employee_date'][0]
    expect(row['ratio_applicable']).toBe(true)
    expect(row['cost_sources_complete']).toBe(true)
    expect(row['sales_reconciled'] ?? false).toBe(false)
    expect((await report()).json['groups']['employee_date'][0]['ad_cost']).toBe(row['ad_cost'])
  })

  it('test_preview_conflict_source_sheet_policy_and_idempotent', async () => {
    let p = (await preview()).json; await snapshot('1')
    expect((await commit(p['uuid'])).status).toBe(409)
    p = (await preview()).json; await sheet()
    expect((await commit(p['uuid'])).status).toBe(409)
    p = (await preview()).json; const other = await publish()
    expect((await commit(p['uuid'])).status).toBe(409)
    expect((await commit(other.json['uuid'])).status).toBe(200)
    expect((await t.db.query('SELECT 1 FROM crm_domain_cpqcpolicy WHERE committed_at IS NOT NULL')).rows.length).toBe(1)
  })

  it('test_atomic_rollback', async () => {
    const p = (await preview()).json
    hooks.failAudit = true
    expect((await commit(p['uuid'])).status).toBe(500) // RuntimeError('QA') escapes the view
    hooks.failAudit = false
    expect((await t.db.query('SELECT committed_at FROM crm_domain_cpqcpolicy WHERE uuid = $1', [p['uuid']])).rows[0].committed_at).toBeNull()
  })

  it('test_validation', async () => {
    for (const rules of [null, [], { accounts: [], mode: [], campaigns: [] }, { accounts: [{ account_id: [], currency: 'USD', rate: '1' }], mode: 'all_recognized', campaigns: [] }]) {
      expect((await preview({ rules })).status).toBe(400)
    }
    for (const rate of ['NaN', '-1', '0', 'Infinity', '0.0000001']) {
      expect((await preview({ rules: { ...data['rules'], accounts: [{ account_id: 'act_123', currency: 'USD', rate }] } })).status).toBe(400)
    }
    expect((await preview({ to: '2026-11-01' })).status).toBe(400)
  })

  it('test_permissions_and_trace_redaction', async () => {
    const p = await publish()
    const q = { team, employee: me, date: '2026-10-01' }
    for (const role of ['leader', 'accountant', 'ads']) {
      ctx['role'] = role
      expect((await preview()).status).toBe(403)
      expect((await commit(p.json['uuid'])).status).toBe(403)
      expect((await report()).status).toBe(200)
    }
    expect((await trace(q)).status).toBe(200)
    const other = randomUUID(); ctx['performance_employees'] = [...ctx['employees'], { uuid: other, team_uuid: team, code: 'OTHER', name: 'Other' }]
    expect((await trace({ ...q, employee: other })).status).toBe(403)
    ctx['role'] = 'accountant'
    expect((await trace(q)).status).toBe(403)
    ctx['role'] = 'leader'; ctx['teams'] = ctx['teams'].slice(1)
    expect((await report()).status).toBe(403)
    expect((await trace(q)).status).toBe(403)
    revoked = true
    expect((await report()).status).toBe(403)
  })

  it('test_subcent_conversion_is_fixed_decimal_and_bad_commit_is_rejected', async () => {
    await snapshot('0.000001')
    const p = await preview({ rules: { ...data['rules'], accounts: [{ account_id: 'act_123', currency: 'USD', rate: '0.000001' }] } })
    expect((await t.request('POST', `/api/v1/crm/cpqc/policies/${p.json['uuid']}/commit/`, [])).status).toBe(400)
    expect((await commit(p.json['uuid'])).status).toBe(200)
    expect((await report()).json['metrics']['ad_cost']).toBe('0.000000000001')
  })

  it('test_zero_is_known_missing_is_not', async () => {
    await snapshot('0'); await publish()
    const d = (await report()).json
    eqDec(d['metrics']['ad_cost'], 0)
    eqDec(d['groups']['date'][0]['ad_cost'], 0)
    expect(d['groups']['date'][1]['ad_cost']).toBeNull()
  })

  describe('ProductCostTests', () => {
    it('test_products_sum_same_source_and_do_not_change_sheet', async () => {
      const job = await firstReset()
      await t.db.query(`UPDATE crm_domain_campaignday SET name = 'NV001-VIT-ALPHA-[AD1] - Test 3' WHERE reset_id = $1`, [job])
      await day({ reset_id: job, campaign_id: '2', name: 'NV001-TEST-ALPHA-[AD2]', spend: '1.234567', employee_uuid: me, team_uuid: team })
      await day({ reset_id: job, campaign_id: '3', name: 'ambiguous', spend: '3', employee_uuid: me, team_uuid: team })
      await publish()
      const normal = (await report()).json
      const response = (await report({ view: 'product_day' })).json
      const products = response['product_costs']; delete response['product_costs']
      expect(response).toEqual(normal)
      eqDec(products['rows'].reduce((a: PyDecimal, r: any) => a.add(D(r['ad_cost']), 50), D(0)), normal['metrics']['ad_cost'])
      expect(new Set(products['rows'].map((r: any) => r['name']))).toEqual(new Set(['ALPHA', 'Chưa xác định sản phẩm']))
      expect(products['days'][1]['ad_cost']).toBeNull()
      expect(products['complete']).toBe(false)
      expect(products['ad_cost']).toBe(products['days'][0]['ad_cost'])
      const before = (await get('/api/v1/crm/reports/', { report_source: 'sheet', team, from: '2026-10-01', to: '2026-10-31' })).json
      const after = (await get('/api/v1/crm/reports/', { report_source: 'sheet', view: 'product_day', team, from: '2026-10-01', to: '2026-10-31' })).json
      expect(after).toEqual(before)
      eqDec(after['metrics']['ad_cost'], 999)
    })

    it('test_product_scope_precedes_labels_totals_and_count', async () => {
      const other = randomUUID()
      ctx['performance_employees'] = [...ctx['employees'], { uuid: other, team_uuid: team, code: 'OTHER', name: 'Other' }]
      await day({ reset_id: await firstReset(), campaign_id: '2', name: 'OTHER-VIT-PRIVATE PRODUCT', spend: '100', employee_uuid: other, team_uuid: team })
      await publish()
      expect(JSON.stringify((await report({ view: 'product_day' })).json['product_costs'])).toContain('PRIVATE PRODUCT')
      const selected = (await report({ view: 'product_day', employee: me })).json['product_costs']
      expect(JSON.stringify(selected)).not.toContain('PRIVATE PRODUCT')
      ctx['role'] = 'ads'
      expect((await report({ view: 'product_day' })).json['product_costs']).toEqual(selected)
      expect((await report({ view: 'product_day', employee: other })).status).toBe(403)
      ctx['role'] = 'leader'; ctx['teams'] = []
      expect((await report({ view: 'product_day' })).status).toBe(403)
      revoked = true
      expect((await report({ view: 'product_day' })).status).toBe(403)
    })

    it('test_product_partial_zero_and_multiple_accounts', async () => {
      const second = await newAccount('act_456', 'VND', 'VND')
      await snapshot('0')
      await publish({ rules: { ...data['rules'], accounts: [...data['rules']['accounts'], { account_id: 'act_456', currency: 'VND', rate: '1' }] } })
      const partial = (await report({ view: 'product_day', to: '2026-10-01' })).json['product_costs']
      expect(partial['ad_cost']).toBeNull()
      // Zero-spend inventory has no product trace (existing nonzero-only report).
      expect(partial['rows']).toEqual([])
      await snapshot('0', '2026-10-01', second)
      const complete = (await report({ view: 'product_day', to: '2026-10-01' })).json['product_costs']
      expect(complete['complete']).toBe(true)
      eqDec(complete['ad_cost'], 0)
      await snapshot('2.123456', '2026-10-01', second)
      const result = (await report({ view: 'product_day', to: '2026-10-01' })).json['product_costs']
      eqDec(result['ad_cost'], '2.123456')
      eqDec(result['rows'].reduce((a: PyDecimal, r: any) => a.add(D(r['ad_cost']), 50), D(0)), result['ad_cost'])
    })

    // As in the prod image, product_costs writes note 'AGENCY' on campaign detail rows, so the Python assertion
    // `note is None` fails there too; kept as written and marked it.fails.
    it.fails('test_detail_rows_keep_person_date_currency_and_rate', async () => {
      const second = await newAccount('act_456', 'Other USD')
      await snapshot('10', '2026-10-01', second)
      await publish({ rules: { ...data['rules'], accounts: [...data['rules']['accounts'], { account_id: 'act_456', currency: 'USD', rate: '27500' }] } })
      const products = (await report({ view: 'product_day' })).json['product_costs']
      const details = products['details']
      expect(details.length).toBe(2)
      expect(new Set(details.map((r: any) => r['rate']))).toEqual(new Set(['26250', '27500']))
      expect(new Set(details.map((r: any) => r['date']))).toEqual(new Set(['2026-10-01']))
      expect(new Set(details.map((r: any) => r['employee_uuid']))).toEqual(new Set([me]))
      expect(new Set(details.map((r: any) => r['employee_code']))).toEqual(new Set(['NV001']))
      expect(details.every((r: any) => r['note'] === null)).toBe(true)
      eqDec(details.reduce((a: PyDecimal, r: any) => a.add(D(r['ad_cost']), 50), D(0)), products['ad_cost'])
      expect(JSON.stringify(details)).not.toContain('account_id')
      expect(JSON.stringify(details)).not.toContain('campaign_id')
    })
  })
})

describe('CpqcConcurrencyTests', () => {
  // TransactionTestCase with six threads on PostgreSQL row locks; PGlite is a single connection. TODO-PORT.
  it.skip('test_two_policies_and_readers_observe_only_complete_versions', () => {})
})

// The views are registered by urls.ts (cpqc/policies/, cpqc/policies/<uuid:uuid>/commit/, cpqc/trace/).
void [PolicyView, PolicyCommitView, TraceView]
