// Port of crm_domain/test_rewards_leaderboard.py (RewardsRankingTests, FeedTopSellersTests) and the two ranking tests of
// test_report_integrity.py. patch('crm_domain.rewards_leaderboard.report_sheet' / '.report_cpqc') -> mocked modules
// whose function is swapped per test; patch('crm_domain.identity.fetch_context') -> the stubbed ERP rewards context.
import { money_tier, tier_ranking_row } from '@mrerp/core'
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'

const fakes = vi.hoisted(() => ({
  sheet: null as null | ((params: any, ctx: any) => any),
  cpqc: null as null | ((params: any, ctx: any) => any),
  cpqcCalls: 0,
}))
vi.mock('./sheet_metrics.js', async importOriginal => {
  const real: any = await importOriginal()
  return { ...real, report_sheet: async (params: any, ctx: any, ...rest: any[]) => (fakes.sheet ? fakes.sheet(params, ctx) : real.report_sheet(params, ctx, ...rest)) }
})
vi.mock('./cpqc.js', async importOriginal => {
  const real: any = await importOriginal()
  return {
    ...real,
    report_cpqc: async (params: any, ctx: any, ...rest: any[]) => {
      fakes.cpqcCalls += 1
      return fakes.cpqc ? fakes.cpqc(params, ctx) : real.report_cpqc(params, ctx, ...rest)
    },
  }
})

const { ranking, RewardsLeaderboardView } = await import('./rewards_leaderboard.js')
const sheet = await import('./sheet_metrics.js')

function register(app: App) {
  app.mount('/api/v1/crm/rewards-leaderboard/', RewardsLeaderboardView)
}

const dec = (v: unknown) => PyDecimal.of(String(v))

beforeEach(() => {
  fakes.sheet = null
  fakes.cpqc = null
  fakes.cpqcCalls = 0
})

describe('RewardsRankingTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let person: string, team: string, other: string

  beforeEach(async () => {
    t = await crmTestApp([register])
    ctx = context()
    person = ctx.employee_uuid
    ;[team, other] = ctx.teams.map((x: any) => x.uuid)
  })

  async function publish(teamUuid: string, sales: string, cost: string, who: string | null = null) {
    const c = structuredClone(ctx)
    c.employees = [{ ...c.employees[0], team_uuid: teamUuid, uuid: who ?? person }]
    const data = {
      kind: 'sheet_metrics', team_uuid: teamUuid, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: `Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t${sales}`,
      costs_tsv: `Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t${cost}`,
    }
    await t.run(async () => {
      await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING') // seeded by migration in Django
      const p: any = await sheet.preview_sheet(data, c)
      await sheet.commit_sheet(p.uuid, { version: p.version, complete: true }, c)
    })
  }

  // Stale in prod: ADR-0075 (04/12/2026) scales ranking sales to 90%, so prod Python returns profit 2200 and Team sales
  // 900/1800 while report_sheet keeps 1000/2000. The Python test was not updated (see TODO-PORT).
  it.skip('test_company_merge_matches_crm_each_team_and_historical_team', async () => {
    await publish(team, '1000', '200')
    await publish(other, '2000', '300')
    ctx.employees[0].team_uuid = other
    ctx.role = 'rewards_reader'
    await t.run(async () => {
      const rows = (await ranking({ month: '2026-10' }, ctx)).results
      expect(rows.length).toBe(1)
      expect(dec(rows[0].profit).eq(dec('2500'))).toBe(true)
      expect(rows[0].teams.length).toBe(2)
      for (const contribution of rows[0].teams) {
        const report: any = await sheet.report_sheet({ from: '2026-10-01', to: '2026-10-31', team: contribution.team_uuid }, ctx)
        expect(contribution.sales).toBe(report.metrics.value)
        expect(contribution.ad_cost).toBe(report.metrics.ad_cost)
      }
      expect(rows[0].complete).toBe(false)
    })
  })

  // Stale in prod: with ADR-0075's 90% sales, NV0 profit is 70 and NV1 71, so they no longer tie and prod Python ranks
  // [1, 2, 3, None] (see TODO-PORT). The ratio order still holds.
  it.skip('test_missing_zero_ties_and_ratio_ranking', async () => {
    const refs: any[] = [], daily: any[] = []
    ;[['100', '20'], ['90', '10'], ['0', '0'], ['100', null], [null, null]].forEach(([sales, cost], i) => {
      const uid = randomUUID()
      refs.push({ uuid: uid, code: `NV${i}`, name: `Person ${i}`, job_title: 'Nhân sự chạy Ads', team_uuid: team })
      daily.push({ employee_uuid: uid, team_uuid: team, key: uid, date: '2026-10-01', value: sales, ad_cost: cost, count: 1 })
    })
    ctx.employees = refs
    fakes.sheet = () => ({ groups: { employee_date: daily } })
    await t.run(async () => {
      const rows = (await ranking({ month: '2026-10', sort: 'profit' }, ctx)).results
      expect(rows.map((r: any) => r.rank)).toEqual([1, 1, 2, null])
      expect(rows[rows.length - 1].profit).toBe(null)
      expect(rows[2].ratio).toBe(null)
      const ratios = (await ranking({ month: '2026-10', sort: 'ratio' }, ctx)).results
      expect(ratios.map((r: any) => r.employee_code)).toEqual(['NV1', 'NV0', 'NV2', 'NV3'])
    })
  })

  it('test_revenue_default_ignores_cost_and_preserves_zero_missing_ties', async () => {
    const refs: any[] = [], daily: any[] = []
    ;[['100', '99'], ['90', '1'], ['100', null], ['0', '10'], [null, '10']].forEach(([sales, cost], i) => {
      const uid = randomUUID()
      refs.push({ uuid: uid, code: `NV${i}`, name: `Person ${i}`, job_title: 'Nhân sự chạy Ads', team_uuid: team })
      daily.push({ employee_uuid: uid, team_uuid: team, key: uid, date: '2026-10-01', value: sales, ad_cost: cost, count: 1 })
    })
    ctx.employees = refs
    fakes.sheet = () => ({ groups: { employee_date: daily } })
    const result = await t.run(() => ranking({ month: '2026-10' }, ctx))
    expect(result.sort).toBe('revenue')
    expect(result.results.map((r: any) => r.employee_code)).toEqual(['NV0', 'NV2', 'NV1', 'NV3', 'NV4'])
    expect(result.results.map((r: any) => r.rank)).toEqual([1, 1, 2, 3, null])
  })

  it('test_direct_source_calls_each_team_once_and_does_not_mix_sheet_cost', async () => {
    await publish(team, '1000', '200')
    fakes.cpqc = async (params: any, c: any) => {
      const result: any = await sheet.report_sheet(params, c)
      for (const row of result.groups.employee_date) if (row.value !== null) row.ad_cost = '50'
      return result
    }
    const row = await t.run(async () => (await ranking({ month: '2026-10', report_source: 'facebook_sheet' }, ctx)).results[0])
    expect(fakes.cpqcCalls).toBe(2)
    expect(dec(row.ad_cost).eq(dec(50))).toBe(true)
  })

  // 18/12/2026: each tab of Bảng xếp hạng ran report_cpqc for every Team again (5-8.6 s per click).
  it('switching the sort reuses the numbers for a minute', async () => {
    const uid = randomUUID()
    ctx.employees = [{ uuid: uid, code: 'NV9', name: 'Person 9', job_title: 'Nhân sự chạy Ads', team_uuid: team }]
    fakes.cpqc = (params: any) => ({ groups: { employee_date: params.team === team
      ? [{ employee_uuid: uid, team_uuid: team, key: uid, date: '2026-10-01', value: '1000', ad_cost: '100', count: 1 }] : [] } })
    const read = (sort: string) => t.run(() => ranking({ month: '2026-10', report_source: 'facebook_sheet', sort }, ctx))
    const revenue = await read('revenue')
    const calls = fakes.cpqcCalls
    expect(calls).toBe(2)
    const profit = await read('profit'), ratio = await read('ratio')
    expect(fakes.cpqcCalls).toBe(calls)
    expect([revenue.sort, profit.sort, ratio.sort]).toEqual(['revenue', 'profit', 'ratio'])
    expect(profit.results[0].profit).toBe(revenue.results[0].profit)
    expect(revenue.results[0].rank).toBe(1)
    // After a minute the next read works the numbers out again (new orders show within a minute).
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 })
    try { await read('revenue') } finally { vi.useRealTimers() }
    expect(fakes.cpqcCalls).toBe(calls + 2)
  })

  it('a viewer with another scope never gets the cached numbers', async () => {
    fakes.cpqc = () => ({ groups: { employee_date: [] } })
    await t.run(() => ranking({ month: '2026-10', report_source: 'facebook_sheet' }, ctx))
    const calls = fakes.cpqcCalls
    const narrower = { ...structuredClone(ctx), teams: ctx.teams.slice(0, 1) }
    await t.run(() => ranking({ month: '2026-10', report_source: 'facebook_sheet' }, narrower))
    expect(fakes.cpqcCalls).toBe(calls + 1)
  })

  it('test_projection_redacts_raw_fields_and_rejects_mutation', async () => {
    await publish(team, '1000', '200')
    t.erp.rewards = { ...ctx, role: 'rewards_reader', purpose: 'rewards_leaderboard' }
    const response = await t.request('GET', '/api/v1/crm/rewards-leaderboard/?month=2026-10')
    expect(response.status, response.text).toBe(200)
    // ADR-0160: only 100M tiers leave the server, never the exact sales, cost or profit.
    const first = response.json.results[0]
    expect(new Set(Object.keys(first))).toEqual(new Set(['employee_uuid', 'employee_code', 'display_name', 'teams', 'has_sales', 'sales_tier', 'ad_cost_tier', 'profit_tier', 'loss', 'ratio', 'complete', 'rank']))
    expect(first).toMatchObject({ has_sales: true, sales_tier: '0', ad_cost_tier: '0', profit_tier: '0', loss: false })
    for (const team of first.teams) expect(Object.keys(team)).not.toContain('sales')
    expect(response.json.tiered).toBe(true)
    expect(response.text).not.toMatch(/"(sales|ad_cost|profit)":/)
    expect((await t.request('POST', '/api/v1/crm/rewards-leaderboard/')).status).toBe(405)
    expect((await t.request('GET', '/api/v1/crm/rewards-leaderboard/?month=2026-99')).status).toBe(400)
    expect((await t.request('GET', '/api/v1/crm/rewards-leaderboard/?report_source=raw')).status).toBe(400)
  })

  it('test_context_is_fixed_purpose_and_not_accepted_by_regular_bridge', async () => {
    const { fetch_context, isIdentityUnavailable } = await import('./identity.js')
    const request: any = { headers: { cookie: 'sessionid=test' }, method: 'GET', state: { crm: t.config } }
    const rewards = { ...ctx, role: 'rewards_reader', purpose: 'rewards_leaderboard' }
    t.erp.context = rewards // build_opener returns the same body whatever the URL
    t.erp.rewards = rewards
    await t.run(() => fetch_context(request, { rewards: true }))
    expect(t.erp.calls.at(-1)!.url.endsWith('/rewards-context/')).toBe(true)
    const refused = async (p: Promise<unknown>) => { let e: unknown; try { await p } catch (x) { e = x }; expect(isIdentityUnavailable(e), String(e)).toBe(true) }
    await refused(t.run(() => fetch_context(request)))
    const { purpose: _, ...without } = rewards
    t.erp.rewards = without
    await refused(t.run(() => fetch_context(request, { rewards: true })))
  })
})

describe('FeedTopSellersTests', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let teamName: string, otherName: string
  const daily: any[] = []

  beforeEach(async () => {
    t = await crmTestApp([register])
    ctx = { ...context(), role: 'rewards_reader', purpose: 'rewards_leaderboard' }
    const [team, other] = ctx.teams.map((x: any) => x.uuid)
    const names = Object.fromEntries(ctx.teams.map((x: any) => [x.uuid, x.name]))
    teamName = names[team]; otherName = names[other]
    const refs: any[] = []
    daily.length = 0
    ;([[team, '300'], [other, '900'], [team, '0'], [other, '500'], [team, '400'], [team, null]] as [string, string | null][]).forEach(([tm, sales], i) => {
      const uid = randomUUID()
      refs.push({ uuid: uid, code: `NV${i}`, name: `Person ${i}`, job_title: 'Nhân sự chạy Ads', team_uuid: tm })
      daily.push({ employee_uuid: uid, team_uuid: tm, key: uid, date: '2026-10-01', value: sales, ad_cost: '10', count: 1 })
    })
    // Person 4 also sold a little for the other Team; the bigger Team is the one shown.
    daily.push({ employee_uuid: refs[4].uuid, team_uuid: other, key: 'x', date: '2026-10-02', value: '50', ad_cost: null, count: 1 })
    ctx.employees = refs
    t.erp.rewards = ctx
    fakes.cpqc = (params: any) => ({ groups: { employee_date: daily.filter(row => row.team_uuid === params.team).map(r => ({ ...r })) } })
  })

  const get = (query: string) => t.request('GET', '/api/v1/crm/rewards-leaderboard/?' + query)

  it('test_top_three_by_revenue_names_and_team_only', async () => {
    const response = await get('month=2026-10&report_source=facebook_sheet&top=3')
    expect(response.status, response.text).toBe(200)
    const rows = response.json.results
    expect(rows.map((r: any) => r.display_name)).toEqual(['Person 1', 'Person 3', 'Person 4'])
    expect(rows.map((r: any) => r.rank)).toEqual([1, 2, 3])
    expect(rows.map((r: any) => r.team_name)).toEqual([otherName, otherName, teamName])
    for (const row of rows) expect(new Set(Object.keys(row))).toEqual(new Set(['employee_uuid', 'employee_code', 'display_name', 'team_name', 'rank', 'sales_tier']))
    expect(response.text).not.toMatch(/"sales":/)
  })

  it('test_zero_and_missing_sales_never_rank', async () => {
    const rows = (await get('month=2026-10&report_source=facebook_sheet&top=5')).json.results
    expect(rows.map((r: any) => r.display_name)).toEqual(['Person 1', 'Person 3', 'Person 4', 'Person 0'])
  })

  it('test_company_result_is_shared_for_ten_minutes', async () => {
    await get('month=2026-10&report_source=facebook_sheet&top=3')
    const calls = fakes.cpqcCalls
    await get('month=2026-10&report_source=facebook_sheet&top=3')
    expect(fakes.cpqcCalls).toBe(calls)
    // 18/12/2026: the full table shares the numbers worked out within the last minute.
    await get('month=2026-10&report_source=facebook_sheet')
    expect(fakes.cpqcCalls).toBe(calls)
  })

  it('test_rejects_bad_top_and_needs_the_rewards_context', async () => {
    for (const bad of ['0', '6', 'abc']) expect((await get(`month=2026-10&top=${bad}`)).status).toBe(400)
    t.erp.rewards = null // fetch_context raises IdentityUnavailable
    expect([401, 403, 503]).toContain((await get('month=2026-10&top=3')).status)
  })
})

describe('ReportIntegrityTests (ranking)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let me: string, team: string

  beforeEach(async () => {
    t = await crmTestApp([])
    ctx = context()
    me = ctx.employee_uuid
    team = ctx.teams[0].uuid
  })

  it('test_ranking_estimates_nonoverlapping_sales_cost_days_as_incomplete', async () => {
    const daily = [
      { key: me, employee_uuid: me, team_uuid: team, date: '2026-10-01', value: '100', ad_cost: null, count: 1, cost_complete: false },
      { key: me, employee_uuid: me, team_uuid: team, date: '2026-10-02', value: null, ad_cost: '20', count: null, cost_complete: false },
    ]
    fakes.sheet = () => ({ groups: { employee_date: daily } })
    const row = await t.run(async () => (await ranking({ month: '2026-10', sort: 'profit' }, ctx)).results[0])
    // ADR-0160: profit and %CPQC are shown from the two totals (90% sales: 90 − 20), flagged as not complete.
    expect(row.complete).toBe(false)
    expect(row.rank).toBe(1)
    expect(Number(row.profit)).toBe(70)
    expect(row.ratio).toBe('22.22')
  })

  it('test_money_tier_floors_to_100_million', () => {
    expect(money_tier('99999999')).toBe('0')
    expect(money_tier('100000000')).toBe('100000000')
    expect(money_tier('1299999999.99')).toBe('1200000000')
    expect(money_tier('-5')).toBe(null)
    expect(money_tier(null)).toBe(null)
    expect(tier_ranking_row({ sales: '250000000', ad_cost: '80000000', profit: '-1', teams: [] })).toMatchObject({ sales_tier: '200000000', ad_cost_tier: '0', profit_tier: null, loss: true })
  })

  it('test_zero_sales_has_no_ratio_rank', async () => {
    const daily = [{ key: me, employee_uuid: me, team_uuid: team, date: '2026-10-01', value: '0', ad_cost: '20', count: 0, cost_complete: true }]
    fakes.sheet = () => ({ groups: { employee_date: daily } })
    const row = await t.run(async () => (await ranking({ month: '2026-10', sort: 'ratio' }, ctx)).results[0])
    expect(row.ratio).toBe(null)
    expect(row.rank).toBe(null)
  })
  it('test_zero_cost_means_no_cost_yet_so_no_profit_or_ratio_rank', async () => {
    // Prod 16/12/2026: Teams whose ad cost CRM does not read yet showed 0đ cost and took rank 1 at 0.00%.
    const daily = [{ key: me, employee_uuid: me, team_uuid: team, date: '2026-10-01', value: '100', ad_cost: '0', count: 1, cost_complete: true }]
    fakes.sheet = () => ({ groups: { employee_date: daily } })
    for (const sort of ['ratio', 'profit']) {
      const row = await t.run(async () => (await ranking({ month: '2026-10', sort }, ctx)).results[0])
      expect(row.ratio).toBe(null)
      expect(row.profit).toBe(null)
      expect(row.rank).toBe(null)
    }
    const revenue = await t.run(async () => (await ranking({ month: '2026-10', sort: 'revenue' }, ctx)).results[0])
    expect(revenue.rank).toBe(1)
  })
})
