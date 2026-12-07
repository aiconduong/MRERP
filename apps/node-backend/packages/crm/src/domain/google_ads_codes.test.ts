// Ports of crm_domain/test_ads_codes.py, test_ads_code_fix.py (report/endpoint parts), test_leader_code.py and
// test_code_vietnamese.py: ADR-0096/0118/0121/0128 Ads codes on Google campaign names -> the Team's people.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'

// patch.object(cpqc, 'report_sheet'), patch('crm_domain.webcake_reporting.apply_report_sales') and
// patch('crm_domain.sheet_history.apply'): module mocks calling the real function unless a test sets `patched`.
const patched = vi.hoisted(() => ({} as Record<string, ((...a: any[]) => any) | undefined>))
vi.mock('./sheet_metrics.js', async (orig) => {
  const real: any = await orig()
  return { ...real, report_sheet: (...a: any[]) => (patched.report_sheet ?? real.report_sheet)(...a) }
})
vi.mock('./webcake_reporting.js', async (orig) => {
  const real: any = await orig()
  return { ...real, apply_report_sales: (...a: any[]) => (patched.apply_report_sales ?? real.apply_report_sales)(...a) }
})
vi.mock('./sheet_history.js', async (orig) => {
  const real: any = await orig()
  return { ...real, apply: (...a: any[]) => (patched.history_apply ?? real.apply)(...a) }
})
afterEach(() => { for (const k of Object.keys(patched)) delete patched[k] })
const empty_sheet = async () => ({ groups: { employee_uuid: [], employee_date: [] } })

const { CODE, pickable, register_google_urls } = await import('./google_ads_codes.js')
const { ReportsView } = await import('./views.js')
const { person_refs } = await import('./sheet_metrics.js')
const UNRECOGNIZED = 'Chưa nhận diện'
const google_cost = await import('./google_cost.js')
const { unknown_code } = google_cost

const URL_ = '/api/v1/crm/google/ads-codes/'
const FIX_URL = '/api/v1/crm/google/ads-codes/fixes/'
const UNASSIGNED = '__unassigned__'
const DAY = '2026-11-19'
const USD = PyDecimal.of('26250') // default USD/VND box

/** test_ads_units.split_context */
function split_context(role = 'leader', me: string | null = null) {
  const team = randomUUID(), other = randomUUID()
  const [fb, gg, test, lead] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  const people = [
    { uuid: fb, code: 'FB1', name: 'Ads FB', job_title: 'Ads Facebook', rank: 'staff', team_uuid: team },
    { uuid: gg, code: 'GG1', name: 'Ads GG', job_title: 'Ads Google', rank: 'staff', team_uuid: team },
    { uuid: test, code: 'TE1', name: 'Test', job_title: 'Test', rank: 'staff', team_uuid: team },
    { uuid: lead, code: 'LD1', name: 'Leader', job_title: '', rank: 'leader', team_uuid: team },
  ]
  const ctx: Record<string, any> = {
    employee_uuid: me ?? lead, role, team_uuid: team, company_scope: false, team_read_access: true, scope_version: 2, can_read_contacts: true,
    teams: [{ uuid: team, code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'] }, { uuid: other, code: 'EDU', name: 'EDU', units: [] }],
    write_teams: [], employees: people, performance_employees: people, unit_scope: {},
  }
  return { ctx, team, other, fb, gg, test, lead }
}

interface Base {
  t: CrmTestApp; ctx: Record<string, any>; team: string; other: string; gg: string; lead: string; edu: string; account: string
  as_role(role: string): void
  costs(): Promise<[Map<string, any>, string[], string, Map<string, any[]>]>
  alias(team: string, code: string, employee: string): Promise<string>
  campaign(id: string, name: string, usd: number): Promise<void>
  fix(wrong?: string, right?: string): Promise<{ status: number; json: any }>
  /** NewCodeRowTests.gg_report: cpqc._report_cpqc (GG unit) with report_sheet, apply_report_sales, sheet_history.apply patched. */
  gg_report(ctx?: Record<string, any>): Promise<any>
  /** The real /api/v1/crm/reports/ endpoint with only report_sheet patched. */
  web_report(): Promise<{ status: number; json: any }>
  rows(): Promise<Record<string, any>>
}

async function base(): Promise<Base> {
  const t = await crmTestApp([(app: App) => { register_google_urls(app); app.mount('/api/v1/crm/reports/', ReportsView) }])
  const { ctx, team, other, gg, lead } = split_context()
  const edu = randomUUID()
  ctx.employees.push({ uuid: edu, code: 'MRE200', name: 'EDU Ads', job_title: 'Ads Google', rank: 'staff', team_uuid: other })
  const connection = randomUUID(), account = randomUUID()
  await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate)
    VALUES ($1, $2, 'gteam-0123456789ab', $3, '1234567890', '', 1, now(), 400)`, [connection, team, 'r'.repeat(64)])
  await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id, mcc_id)
    VALUES ($1, '2222222222', 'MRE COM - LINHTHU - B2', 'USD', 'Asia/Manila', false, '', true, $2, NULL)`, [account, connection])
  await t.db.query(`INSERT INTO crm_domain_googleadssync (kind, slot, date_from, date_to, state, error_code, operations, rows, started_at, finished_at, account_id)
    VALUES ('backfill', NULL, '2026-11-01', '2026-11-30', 'ok', '', 0, 0, now(), now(), $1)`, [account])
  const b: Base = {
    t, ctx, team, other, gg, lead, edu, account,
    as_role(role: string) {
      const c = { ...b.ctx, role, write_teams: role === 'leader' ? [{ uuid: team }] : [] }
      t.config.transport = async () => ({ status: 200, body: structuredClone(c) })
    },
    costs: () => t.run(() => google_cost.converted(b.ctx, team, DAY, DAY, b.ctx.employees, { include_unassigned: true })),
    async alias(teamUuid, code, employee) {
      const id = randomUUID()
      await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, $3, $4, $5, now())`, [id, teamUuid, code, employee, lead])
      return id
    },
    async campaign(id, name, usd) {
      await t.db.query(`INSERT INTO crm_domain_googleadscampaignday (campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at, account_id)
        VALUES ($1, $2, 'ENABLED', $3, $4, 'USD', $5, now(), $6)`, [id, name, DAY, usd * 1_000_000, 'r'.repeat(64), account])
    },
    fix: async (wrong = 'THANHTT', right = 'THANHNN') => await t.request('POST', FIX_URL, { team, wrong, right }),
    async gg_report(over) {
      patched.report_sheet = empty_sheet
      patched.apply_report_sales = async (r: any) => r
      patched.history_apply = async (r: any) => r
      try {
        const { _report_cpqc } = await import('./cpqc.js')
        return await t.run(() => _report_cpqc({ team, from: DAY, to: DAY, unit: 'GG' }, over ?? { ...b.ctx, role: 'leader' }))
      } finally { delete patched.report_sheet; delete patched.apply_report_sales; delete patched.history_apply }
    },
    async web_report() {
      patched.report_sheet = empty_sheet
      try {
        return await t.request('GET', '/api/v1/crm/reports/?' + new URLSearchParams({ report_source: 'facebook_sheet', team, unit: 'GG', from: DAY, to: DAY }))
      } finally { delete patched.report_sheet }
    },
    async rows() { return Object.fromEntries((await b.gg_report()).groups.employee_uuid.map((p: any) => [p.name, p])) },
  }
  for (const [cid, name] of [['1', 'TULT - VIT - TOILET BRUSH - 15/11 - C1'], ['2', 'EDUX - VIT - GLOVES'], ['3', 'KHANHDN - VIT - OATS']]) {
    await b.campaign(cid, name, 10)
  }
  b.as_role('leader')
  return b
}

const cell = (eid: string, day = DAY) => `${eid}|${day}`

describe('AdsCodeTests', () => {
  let b: Base
  beforeEach(async () => { b = await base() })

  it('test_a_mapped_code_puts_the_campaign_on_its_person', async () => {
    await b.alias(b.team, 'TULT', b.gg)
    const [costs, , , traces] = await b.costs()
    expect(PyDecimal.of(costs.get(cell(b.gg))!.ad_cost).eq('262500')).toBe(true) // 10 USD x default 26250
    expect(new Set(traces.get(cell(UNASSIGNED))!.map(t => t.unknown_code))).toEqual(new Set(['EDUX', 'KHANHDN']))
  })

  it('test_another_teams_ads_code_does_not_hide_this_teams_campaigns', async () => {
    // User 26/11/2026: each Team has its own code table; EDUX mapped in another Team is still this Team's money.
    let [costs] = await b.costs()
    const before = PyDecimal.of(costs.get(cell(UNASSIGNED))!.ad_cost)
    await b.alias(b.other, 'EDUX', b.edu)
    let traces
    ;[costs, , , traces] = await b.costs()
    expect(new Set(traces.get(cell(UNASSIGNED))!.map(t => t.unknown_code))).toEqual(new Set(['TULT', 'KHANHDN', 'EDUX']))
    expect(PyDecimal.of(costs.get(cell(UNASSIGNED))!.ad_cost).eq(before)).toBe(true)
    expect(before.gt('525000')).toBe(true)
  })

  // Stale in the prod image too: ADR-0128 (deployed) refuses POST/DELETE with ERP_ONLY, so Python itself fails it.
  it.skip('test_leader_adds_lists_and_removes_a_code_with_audit', async () => {
    let r = await b.t.request('GET', `${URL_}?team=${b.team}`)
    expect(r.status).toBe(200)
    expect(r.json.suggested).toEqual(['EDUX', 'KHANHDN', 'TULT'])
    expect(r.json.people.map((p: any) => p.uuid)).toContain(b.gg)
    r = await b.t.request('POST', URL_, { team: b.team, code: ' tult ', employee: b.gg })
    expect(r.status).toBe(201)
  })

  // Stale in the prod image too (ADR-0128: POST is refused with ERP_ONLY).
  it.skip('test_duplicate_code_outsider_and_bad_code_are_refused', async () => {
    await b.alias(b.other, 'TULT', b.edu)
    expect((await b.t.request('POST', URL_, { team: b.team, code: 'TULT', employee: b.gg })).status).toBe(201)
  })

  it('test_ads_staff_read_but_cannot_change', async () => {
    b.as_role('ads')
    expect([200, 403]).toContain((await b.t.request('GET', `${URL_}?team=${b.team}`)).status)
    expect((await b.t.request('POST', URL_, { team: b.team, code: 'TULT', employee: b.gg })).status).toBe(403)
    const row = await b.alias(b.team, 'TULT', b.gg)
    expect((await b.t.request('DELETE', `${URL_}${row}/`)).status).toBe(403)
    expect((await b.t.db.query('SELECT 1 FROM crm_domain_adscodealias')).rows.length).toBeGreaterThan(0)
  })

  // Node port check (prod behaviour, ADR-0128): the listing works; adding/removing a code is refused for a Leader too.
  it('node_listing_and_erp_only_refusal', async () => {
    b.t.rt.now = () => new Date('2026-11-20T05:00:00Z') // "this month" holds the 19/11 campaigns
    const r = await b.t.request('GET', `${URL_}?team=${b.team}`)
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('private, no-store')
    expect(Object.keys(r.json)).toEqual(['codes', 'suggested', 'fixes', 'people'])
    expect(r.json.suggested).toEqual(['EDUX', 'KHANHDN', 'TULT'])
    expect(r.json.people.find((p: any) => p.uuid === b.gg)).toEqual({ uuid: b.gg, name: 'Ads GG', code: 'GG1', former: false, left_on: null, pickable: true })
    const post = await b.t.request('POST', URL_, { team: b.team, code: 'TULT', employee: b.gg })
    expect(post.status).toBe(403)
    expect(post.json).toEqual({ detail: 'Mã Ads gắn ở hồ sơ nhân sự ERP (ô Mã Ads).' })
    const row = await b.alias(b.team, 'TULT', b.gg)
    const listed = (await b.t.request('GET', `${URL_}?team=${b.team}`)).json
    expect(listed.suggested).toEqual(['EDUX', 'KHANHDN'])
    expect(listed.codes).toEqual([{ uuid: row, code: 'TULT', employee_uuid: b.gg, employee_name: 'Ads GG', employee_code: 'GG1', active: true,
      former: false, left_on: null, locked: false, from_erp: false }])
    expect((await b.t.request('DELETE', `${URL_}${row}/`)).json).toEqual({ detail: 'Mã Ads gắn ở hồ sơ nhân sự ERP (ô Mã Ads).' })
    expect((await b.t.request('DELETE', `${URL_}${randomUUID()}/`)).json).toEqual({ detail: 'Không tìm thấy mã Ads.' })
  })
})

describe('FormerPeopleTests', () => {
  let b: Base, gone: string
  beforeEach(async () => {
    b = await base()
    gone = randomUUID()
    b.ctx.former_employees = [
      { uuid: gone, code: 'MRE020', name: 'Khánh DN', job_title: 'Ads Google', team_uuid: b.team, status: 'terminated', left_on: '2026-11-14' },
      { uuid: randomUUID(), code: 'MRE300', name: 'EDU cũ', job_title: 'Ads Google', team_uuid: b.other, status: 'terminated', left_on: '2026-10-01' },
    ]
    await b.alias(b.team, 'KHANHDN', gone)
    b.as_role('leader') // the request context now carries the former people too
  })

  it('test_former_person_keeps_costs_and_late_spend_is_flagged', async () => {
    const refs = [...b.ctx.employees, b.ctx.former_employees[0]]
    const [costs, issues] = await b.t.run(() => google_cost.converted(b.ctx, b.team, DAY, DAY, refs, { include_unassigned: true }))
    expect(PyDecimal.of(costs.get(cell(gone))!.ad_cost!).eq('262500')).toBe(true)
    expect(issues.some(i => i.includes('đã nghỉ') && i.includes('sau ngày nghỉ'))).toBe(true) // 19/11 is after the 14/11 leave day
  })

  // Stale in the prod image too: deleting the former person's code answers 403 ERP_ONLY (ADR-0128), not 400 "xóa sổ".
  it.skip('test_report_row_is_labelled_and_the_code_is_locked', () => {})

  it('node_report_row_is_labelled_and_the_code_is_locked_prod', async () => {
    const result = await b.gg_report(b.ctx) // fetch_context -> self.ctx; the report runs as a Leader
    const names = Object.fromEntries(result.groups.employee_uuid.map((p: any) => [p.employee_uuid, p.name]))
    expect(names[gone]).toBe('Khánh DN · đã nghỉ 14/11')
    const listing = (await b.t.request('GET', `${URL_}?team=${b.team}`)).json
    const row = listing.codes.find((c: any) => c.code === 'KHANHDN')
    expect([row.former, row.locked, row.active]).toEqual([true, true, false])
    expect(listing.people.filter((p: any) => p.former).map((p: any) => p.uuid)).toContain(gone)
    expect(listing.people.map((p: any) => p.name)).not.toContain('EDU cũ')
    const r = await b.t.request('DELETE', `${URL_}${row.uuid}/`)
    expect(r.status).toBe(403)
    expect(r.json).toEqual({ detail: 'Mã Ads gắn ở hồ sơ nhân sự ERP (ô Mã Ads).' })
    expect((await b.t.db.query(`SELECT 1 FROM crm_domain_adscodealias WHERE code = 'KHANHDN'`)).rows.length).toBe(1)
  })

  it('node_former_code_is_listed_locked', async () => {
    const listing = (await b.t.request('GET', `${URL_}?team=${b.team}`)).json
    const row = listing.codes.find((c: any) => c.code === 'KHANHDN')
    expect([row.former, row.locked, row.active, row.left_on]).toEqual([true, true, false, '2026-11-14'])
    expect(listing.people.filter((p: any) => p.former).map((p: any) => p.uuid)).toContain(gone)
    expect(listing.people.map((p: any) => p.name)).not.toContain('EDU cũ') // another Team's former people stay out
  })
})

describe('FormerPeopleReportFilterTests', () => {
  it('test_report_filter_keeps_former_ads_people_and_ranking_does_not', async () => {
    const { filter_ads_ranking, filter_ads_report } = await import('./ads_participation.js' as string)
    const ctx = {
      performance_employees: [{ uuid: 'a', job_title: 'Ads Google', rank: 'staff' }],
      former_employees: [{ uuid: 'gone', job_title: 'Ads Google', status: 'terminated' }, { uuid: 'hr', job_title: 'HR', status: 'terminated' }],
    }
    const rows = ['a', 'gone', 'hr'].map(u => ({ employee_uuid: u, key: `t/${u}` }))
    const t = await crmTestApp([])
    const report = await t.run(() => filter_ads_report({ groups: { employee_uuid: rows, employee_date: rows } }, ctx))
    expect(report.groups.employee_uuid.map((r: any) => r.employee_uuid)).toEqual(['a', 'gone'])
    const ranking = await t.run(() => filter_ads_ranking({ results: [{ employee_uuid: 'a', rank: 1 }, { employee_uuid: 'gone', rank: 2 }] }, ctx))
    expect(ranking.results.map((r: any) => r.employee_uuid)).toEqual(['a'])
  })
})

describe('NewCodeRowTests', () => {
  // All four are stale in the prod image too: ADR-0128 (cpqc.py 497-511) replaced the per-code "Nhân sự mới · CODE"
  // rows with the Team's one "Chưa nhận diện" row (employee_uuid None, no new_code / new_since). Each variant below
  // asserts the prod behaviour with the same data.
  let b: Base
  beforeEach(async () => { b = await base() })
  const sum = (rows: any[]) => rows.reduce((a, p) => a.add(PyDecimal.of(p.ad_cost || '0')), PyDecimal.of(0))

  it.skip('test_each_unmapped_code_is_its_own_row_and_totals_do_not_change', () => {})
  it.skip('test_mapping_the_code_moves_the_row_to_the_person', () => {})
  it.skip('test_new_code_fields_survive_the_sales_and_history_steps', () => {})
  it.skip('test_new_code_rows_reach_the_web_response', () => {})

  it('node_unmapped_codes_share_the_unrecognized_row_and_totals_do_not_change', async () => {
    await b.alias(b.team, 'TULT', b.gg)
    await b.campaign('4', ' - VIT - NO CODE', 1)
    const result = await b.gg_report()
    const rows = Object.fromEntries(result.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(Object.keys(rows).filter(n => n.startsWith('Nhân sự mới'))).toEqual([])
    const unknown = rows[UNRECOGNIZED]
    expect(unknown.employee_uuid).toBeNull()
    expect(unknown).not.toHaveProperty('new_code')
    expect(PyDecimal.of(unknown.ad_cost).eq(USD.mul(21))).toBe(true) // EDUX + KHANHDN + no code
    expect(PyDecimal.of(rows['Ads GG'].ad_cost).eq('262500')).toBe(true)
    const total = sum(result.groups.employee_uuid)
    expect(total.eq(PyDecimal.of(String(result.metrics.ad_cost)))).toBe(true)
    expect(total.eq(USD.mul(10 * 3).add(PyDecimal.of('26250')))).toBe(true)
  })

  it('node_mapping_the_code_moves_its_cost_out_of_the_unrecognized_row', async () => {
    const before = Object.fromEntries((await b.gg_report()).groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(PyDecimal.of(before[UNRECOGNIZED].ad_cost).eq(USD.mul(30))).toBe(true)
    await b.alias(b.team, 'EDUX', b.gg)
    const rows = await b.rows()
    expect(PyDecimal.of(rows[UNRECOGNIZED].ad_cost).eq(USD.mul(20))).toBe(true) // TULT + KHANHDN
    expect(PyDecimal.of(rows['Ads GG'].ad_cost).eq(USD.mul(10))).toBe(true)
  })

  it('node_person_refs_keeps_the_extra_fields_and_both_steps_use_it', async () => {
    const row = { key: 'k1', employee_uuid: null, team_uuid: b.team, employee_code: '', name: 'X', new_code: 'EDUX', new_since: DAY, fixed_from: ['EDU'] }
    const kept = person_refs([row, { key: 'k', employee_uuid: 'e', team_uuid: 't', employee_code: 'C', name: 'N' }]).find((p: any) => p.key === 'k1')
    expect([kept.new_code, kept.new_since, kept.fixed_from]).toEqual(['EDUX', DAY, ['EDU']])
    const source = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')
    expect(source('./webcake_reporting.ts')).toContain('person_refs(')
    expect(source('./sheet_history.ts')).toContain('person_refs(')
  })

  it('node_unrecognized_row_reaches_the_web_response', async () => {
    const r = await b.web_report()
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    const people = Object.fromEntries(r.json.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(people).toHaveProperty(UNRECOGNIZED)
    expect(PyDecimal.of(people[UNRECOGNIZED].ad_cost).eq(USD.mul(30))).toBe(true)
    expect(Object.keys(people).filter(n => n.startsWith('Nhân sự mới') || n === 'Chưa phân bổ')).toEqual([])
    expect(r.json.groups.employee_date.filter((d: any) => d.name === UNRECOGNIZED).length).toBe(1)
  })
})

describe('CodeFixReportTests', () => {
  let b: Base
  beforeEach(async () => { b = await base() })
  const campaigns = async () => {
    await b.campaign('11', 'THANHNN - VIT - CLOTHING BAG - 23/11 - C1', 10)
    await b.campaign('12', 'THANHTT - VIT - TOILET BRUSH - 23/11 - C1', 1)
  }

  // Both stale in the prod image too: ADR-0128 has no "Nhân sự mới · THANHNN" row (nor fixed_from on it); both codes
  // stay in the Team's one "Chưa nhận diện" row. The variants check the fix and the unchanged totals in prod.
  it.skip('test_fixing_a_typo_merges_its_row_into_the_right_code_and_keeps_the_total', () => {})
  it.skip('test_the_fixed_row_reaches_the_web_response_with_its_typo', () => {})

  it('node_fixing_a_typo_keeps_the_total_and_the_unrecognized_row', async () => {
    await campaigns()
    const before = await b.gg_report()
    const r = await b.fix()
    expect(r.status).toBe(201)
    expect(r.json.fixes.map((f: any) => [f.wrong, f.right])).toEqual([['THANHTT', 'THANHNN']])
    const after = await b.gg_report()
    expect(after.metrics.ad_cost).toEqual(before.metrics.ad_cost)
    const rows = Object.fromEntries(after.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(Object.keys(rows).filter(n => n.startsWith('Nhân sự mới'))).toEqual([])
    expect(PyDecimal.of(rows[UNRECOGNIZED].ad_cost).eq(USD.mul(41))).toBe(true) // 3 x 10 + THANHNN 10 + THANHTT 1
    const [, , , traces] = await b.costs()
    expect(traces.get(cell(UNASSIGNED))!.map(t => t.unknown_code)).not.toContain('THANHTT')
    expect((await b.t.db.query(`SELECT 1 FROM crm_domain_audit WHERE action = 'ads_code_fixed'`)).rows.length).toBe(1)
  })

  it('node_the_fixed_typo_reaches_the_web_response_in_the_unrecognized_row', async () => {
    await campaigns(); await b.fix()
    const r = await b.web_report()
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    const people = Object.fromEntries(r.json.groups.employee_uuid.map((p: any) => [p.name, p]))
    expect(Object.keys(people).filter(n => n.startsWith('Nhân sự mới'))).toEqual([])
    expect(PyDecimal.of(people[UNRECOGNIZED].ad_cost).eq(USD.mul(41))).toBe(true)
  })

  it('test_mapping_the_right_code_later_takes_the_typo_too', async () => {
    await campaigns(); await b.fix()
    await b.alias(b.team, 'THANHNN', b.gg)
    const [costs] = await b.costs()
    expect(PyDecimal.of(costs.get(cell(b.gg))!.ad_cost).eq(USD.mul(11))).toBe(true)
    // cpqc.team_code_owners (Facebook code table) is checked by the cpqc port.
  })

  it('test_undo_brings_the_row_back', async () => {
    await campaigns()
    const fix = (await b.fix()).json.fixes[0]
    const r = await b.t.request('DELETE', FIX_URL + fix.uuid + '/')
    expect(r.status).toBe(200)
    expect(r.json.fixes).toEqual([])
    // The report half (self.rows() lists 'Nhân sự mới · THANHTT') needs the cpqc port; the GG costs show the code again:
    const [, , , traces] = await b.costs()
    expect(traces.get(cell(UNASSIGNED))!.map(t => t.unknown_code)).toContain('THANHTT')
  })

  it('test_a_chain_is_flattened_and_a_loop_is_refused', async () => {
    expect((await b.fix('THANHT', 'THANHTT')).status).toBe(201)
    expect((await b.fix('THANHTT', 'THANHNN')).status).toBe(201)
    const rows = (await b.t.db.query('SELECT wrong, "right" FROM crm_domain_adscodefix')).rows
    expect(Object.fromEntries(rows.map((r: any) => [r.wrong, r.right]))).toEqual({ THANHT: 'THANHNN', THANHTT: 'THANHNN' })
    const r = await b.fix('THANHNN', 'THANHT')
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.json)).toContain('vòng')
  })

  it('test_bad_input_and_a_code_that_already_has_a_person_are_refused', async () => {
    await b.alias(b.team, 'TULT', b.gg)
    for (const [wrong, right] of [['THANH TT', 'THANHNN'], ['THANHNN', 'THANHNN'], ['TULT', 'THANHNN']]) {
      expect((await b.fix(wrong, right)).status).toBe(400)
    }
    expect(JSON.stringify((await b.fix('TULT', 'THANHNN')).json)).toContain('TULT')
    expect((await b.t.db.query('SELECT 1 FROM crm_domain_adscodefix')).rows).toEqual([])
  })

  it('test_ads_staff_and_another_team_cannot_fix', async () => {
    b.as_role('ads')
    expect([403, 404]).toContain((await b.fix()).status)
    const r = await b.t.request('POST', FIX_URL, { team: b.other, wrong: 'THANHTT', right: 'THANHNN' })
    expect([403, 404]).toContain(r.status)
    expect((await b.t.db.query('SELECT 1 FROM crm_domain_adscodefix')).rows).toEqual([])
  })

  it('node_fix_response_shape_and_audit', async () => {
    const r = await b.fix()
    expect(r.status).toBe(201)
    expect(r.json.fixes).toHaveLength(1)
    expect(Object.keys(r.json.fixes[0])).toEqual(['uuid', 'wrong', 'right', 'created_at'])
    expect(r.json.fixes[0].created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{6})?Z$/)
    const audit = (await b.t.db.query(`SELECT action, after FROM crm_domain_audit WHERE kind = 'google'`)).rows
    expect(audit).toEqual([{ action: 'ads_code_fixed', after: { team: b.team, wrong: 'THANHTT', right: 'THANHNN' } }])
    expect((await b.t.request('DELETE', `${FIX_URL}${randomUUID()}/`)).json).toEqual({ detail: 'Không tìm thấy mã đã sửa.' })
  })
})

// CodeFixOrderTests.test_a_typo_on_the_form_goes_to_the_right_person (Webcake receive/process flow) is ported, and
// passes, in ads_code_fix.test.ts, the file that ports the whole of test_ads_code_fix.py.

describe('LeaderCodeTests', () => {
  const team = randomUUID(), other = randomUUID()
  const leader = { uuid: randomUUID(), code: 'MRE020', name: 'Tâm', team_uuid: team, job_title: '', rank: 'leader' }
  const staff = { uuid: randomUUID(), code: 'MRE025', name: 'Hữu', team_uuid: team, job_title: 'Ads Facebook', rank: 'staff' }
  const other_leader = { uuid: randomUUID(), code: 'MRE004', name: 'Dũng', team_uuid: other, job_title: '', rank: 'leader' }
  const ctx = { role: 'ceo', employee_uuid: 'me', employees: [], former_employees: [], performance_employees: [leader, staff, other_leader] }
  const row = (p: any) => ({ key: `${p.team_uuid}/${p.uuid}`, employee_uuid: p.uuid, team_uuid: p.team_uuid })
  const report = () => {
    const rows = [leader, staff, other_leader].map(row)
    return { groups: { employee_uuid: rows, employee_date: rows.map(r => ({ ...r, date: '2026-12-01' })) } }
  }

  it('test_a_leader_can_take_a_code_but_not_a_non_ads_staff', async () => {
    expect(await pickable(leader)).toBe(true)
    expect(await pickable(staff)).toBe(true)
    expect(await pickable({ ...staff, job_title: 'Kế toán' })).toBe(false)
    expect(await pickable({ ...leader, rank: 'ceo' })).toBe(false)
  })

  it('test_leader_with_a_code_keeps_a_report_row', async () => {
    const t = await crmTestApp([])
    const { filter_ads_report } = await import('./ads_participation.js' as string)
    const shown = async () => new Set((await t.run(() => filter_ads_report(report(), ctx))).groups.employee_uuid.map((r: any) => r.employee_uuid))
    expect(await shown()).toEqual(new Set([staff.uuid])) // no code yet: Leaders stay hidden as before
    await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, 'TAMVD', $3, $4, now())`, [randomUUID(), team, leader.uuid, randomUUID()])
    expect(await shown()).toEqual(new Set([staff.uuid, leader.uuid]))
    const days = (await t.run(() => filter_ads_report(report(), ctx))).groups.employee_date
    expect(days.map((r: any) => r.employee_uuid)).toContain(leader.uuid)
    expect(days.map((r: any) => r.employee_uuid)).not.toContain(other_leader.uuid) // a code in another Team only
  })

  it('test_leader_is_never_ranked', async () => {
    const t = await crmTestApp([])
    const { filter_ads_ranking } = await import('./ads_participation.js' as string)
    await t.db.query(`INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, 'TAMVD', $3, $4, now())`, [randomUUID(), team, leader.uuid, randomUUID()])
    const ranked = await t.run(() => filter_ads_ranking({ results: [{ employee_uuid: leader.uuid, rank: 1 }, { employee_uuid: staff.uuid, rank: 2 }] }, ctx))
    expect(ranked.results.map((r: any) => r.employee_uuid)).toEqual([staff.uuid])
  })
})

describe('VietnameseCodeTests', () => {
  it('test_campaign_codes_with_vietnamese_letters', () => {
    expect(unknown_code('ĐAIGG-VIT-ANTI-RUST PAINT IMPORTED FROM GERMANY-MR101')).toBe('ĐAIGG')
    expect(unknown_code('đainp - VIT - BIOLOGICAL WEED KILLER POWDER')).toBe('ĐAINP')
    expect(unknown_code('DONGNT - VIT - SOMETHING')).toBe('DONGNT')
  })

  it('test_broken_names_still_have_no_code', () => {
    for (const name of ['Chiến dịch mới - VIT - X', 'ĐAIGG', 'A-VIT-X', 'MR.A-VIT-X', '']) expect(unknown_code(name)).toBe('')
  })

  it('test_code_table_accepts_the_same_codes', () => {
    expect(CODE.test('ĐAIGG')).toBe(true)
    expect(CODE.test('ĐAI GG')).toBe(false)
  })
})
