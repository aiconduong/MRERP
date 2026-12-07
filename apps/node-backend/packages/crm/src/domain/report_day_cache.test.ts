// Port of crm_domain/test_report_day_cache.py (DailyReportCacheTests: cpqc.converted per-day cache and the
// cost-details ledger). setUp/snapshot/sheet/preview/commit/publish are CpqcTests' (cpqc.test.ts), copied here.
// override_settings(CRM_REPORT_CACHE_ENABLED=...) -> t.config.CRM_REPORT_CACHE_ENABLED (snapshot_cache.enabled() reads
// currentConfig()); patch('crm_domain.employee_cpqc.scoped_rows', wraps=...) -> a vi.mock wrapper recording the calls
// (cpqc.converted imports employee_cpqc dynamically, so it reaches the mock).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryCache } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'
import { register } from './urls.js'

const reads = vi.hoisted(() => ({ calls: [] as any[][], fail: null as Error | null }))
vi.mock('./employee_cpqc.js', async importOriginal => {
  const orig: any = await importOriginal()
  return {
    ...orig,
    scoped_rows: async (...args: any[]) => {
      reads.calls.push(args)
      if (reads.fail) throw reads.fail
      return orig.scoped_rows(...args)
    },
  }
})

const { converted } = await import('./cpqc.js')

/** crm_domain.tests.context(role) */
function context(role = 'ceo') {
  const team = randomUUID(), other = randomUUID(), person = randomUUID()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

describe('DailyReportCacheTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, me: string
  let account: any
  let data: Record<string, any>

  // CpqcTests.setUp (LocMemCache default cache, as @override_settings(CACHES=...)).
  beforeEach(async () => {
    t = await crmTestApp([app => register(app)])
    reads.calls = []; reads.fail = null
    ctx = context('ceo'); team = ctx['team_uuid']; me = ctx['employee_uuid']
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    const connection = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    account = await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_123', name: 'QA', currency: 'USD', timezone: 'Asia/Shanghai' }))
    await snapshot()
    await sheet()
    data = { team, from: '2026-10-01', to: '2026-10-31', evidence: 'QA synthetic fixture: rate and all-recognized rule confirmed', inventory_complete: true,
      rules: { accounts: [{ account_id: 'act_123', currency: 'USD', rate: '26250' }], mode: 'all_recognized', campaigns: [] } }
  })

  const settings = (enabled: boolean) => { (t.config as any).CRM_REPORT_CACHE_ENABLED = enabled }

  async function snapshot(spend = '82.32', day = '2026-10-01') {
    const job = await t.run(() => create('CampaignReset', { account_id: account.uuid, revision: 1, actor_uuid: me, date_from: day, date_to: day,
      currency: account.currency, timezone: account.timezone, status: 'complete', fetched_at: new Date() }))
    await t.run(() => create('CampaignDay', { reset_id: job.uuid, campaign_id: '1', name: 'NV001 - VIT - QA', source_status: 'ACTIVE', date: day, spend,
      employee_uuid: me, team_uuid: team, employee_code: 'NV001', basis: 'initial' }))
    const found = (await t.db.query('SELECT id FROM crm_domain_campaigncoverage WHERE account_id = $1 AND date = $2', [account.uuid, day])).rows[0]
    if (found) await t.db.query('UPDATE crm_domain_campaigncoverage SET reset_id = $2 WHERE id = $1', [found.id, job.uuid])
    else await t.run(() => create('CampaignCoverage', { account_id: account.uuid, date: day, reset_id: job.uuid }))
    return job
  }

  async function sheet() {
    const { preview_sheet, commit_sheet } = await import('./sheet_metrics.js')
    const payload = { kind: 'sheet_metrics', team_uuid: team, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t10.000.000', costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t999' }
    const p: any = await t.run(() => preview_sheet(payload, ctx))
    await t.run(() => commit_sheet(p['uuid'], { version: p['version'], complete: true, reason: 'QA replacement' }, ctx))
  }

  const preview = (changes: Record<string, unknown> = {}) => t.request('POST', '/api/v1/crm/cpqc/policies/', { ...data, ...changes })
  const commit = (uuid: string) => t.request('POST', `/api/v1/crm/cpqc/policies/${uuid}/commit/`, { confirmed: true })
  async function publish(changes: Record<string, unknown> = {}) {
    const p = await preview(changes); expect(p.status, JSON.stringify(p.json)).toBe(201)
    const r = await commit(p.json['uuid']); expect(r.status, JSON.stringify(r.json)).toBe(200)
    return p
  }

  async function prepare() {
    t.rt.cache = memoryCache() // cache.clear()
    await snapshot('3.123456', '2026-10-02')
    await publish()
  }

  const conversion = () => t.run(() => converted(team, '2026-10-01', '2026-10-03', ctx['employees']))

  async function ledger(extra: Record<string, string> = {}) {
    const q = new URLSearchParams({ team, from: '2026-10-01', to: '2026-10-03', ...extra })
    const response = await t.request('GET', `/api/v1/crm/campaigns/cost-details/?${q}`)
    expect(response.status, response.text).toBe(200)
    return response.json
  }

  it('test_only_changed_day_is_converted_and_ledger_matches_uncached', async () => {
    await prepare()
    settings(false)
    const expected = await conversion()
    const expected_ledger = await ledger()
    settings(true)
    expect(await conversion()).toEqual(expected)
    expect(await ledger()).toEqual(expected_ledger)
    await snapshot('22.089', '2026-10-02')
    reads.calls = []
    const changed = await conversion()
    const changed_ledger = await ledger()
    expect(reads.calls.length).toBeTruthy()
    expect(new Set(reads.calls.map(c => `${c[2]}|${c[3]}`))).toEqual(new Set(['2026-10-02|2026-10-02']))
    settings(false)
    expect(await conversion()).toEqual(changed)
    expect(await ledger()).toEqual(changed_ledger)
    expect(changed[0].get(`${me}|2026-10-01`)).toEqual(expected[0].get(`${me}|2026-10-01`))
  })

  it('test_policy_change_for_one_day_preserves_other_day_cache', async () => {
    await prepare()
    settings(true)
    await conversion()
    await publish({ from: '2026-10-02', to: '2026-10-02',
      rules: { ...data['rules'], accounts: [{ account_id: 'act_123', currency: 'USD', rate: '27000' }] } })
    reads.calls = []
    const actual = await conversion()
    expect(new Set(reads.calls.map(c => String(c[2])))).toEqual(new Set(['2026-10-02']))
    settings(false)
    expect(await conversion()).toEqual(actual)
  })

  it('test_fragment_cache_failure_keeps_filters_detail_and_money', async () => {
    await prepare()
    settings(false)
    const expected = await ledger({ employee: me })
    settings(true)
    // patch('crm_domain.snapshot_cache.cache.get', side_effect=ConnectionError)
    const cache = t.rt.cache!
    t.rt.cache = { ...cache, get: async () => { throw new Error('ConnectionError') } }
    expect(await ledger({ employee: me })).toEqual(expected)
    const detail = await ledger({ employee: me, row: expected['results'][0]['key'], signature: expected['source_signature'] })
    expect(detail['count']).toBe(1)
  })

  it('test_roster_labels_do_not_recompute_money_but_uuid_scope_does', async () => {
    await prepare()
    settings(true)
    const expected = await conversion()
    for (const ref of ctx['employees']) {
      ref['job_title'] = 'Changed position'
      ref['name'] = 'Changed label'
    }
    reads.fail = new Error('AssertionError: unnecessary rebuild')
    expect(await conversion()).toEqual(expected)
    reads.fail = null
    const reduced = await t.run(() => converted(team, '2026-10-01', '2026-10-03', []))
    expect(reduced[0].size).toBe(0)
  })
})
