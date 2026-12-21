// Port of test_ads_units.py (ADR-0092/0094: Ads units (Facebook / Google) inside a split Team: Team -> platform -> person).
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ApiError } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { platform_of } from './ads_platform.js'
import { selected_unit, title_people, unit_filter, unit_people, with_google_units } from './ads_units.js'
import { create } from './models.js'

// patch.object(cpqc, 'report_sheet'), patch.object(google_cost, 'converted' / 'team_accounts'),
// patch('crm_domain.webcake_reporting.apply_report_sales') and patch('crm_domain.sheet_history.apply'): module mocks
// that call the real function unless a test sets a replacement in `patched`.
const patched = vi.hoisted(() => ({} as Record<string, ((...a: any[]) => any) | undefined>))
vi.mock('./sheet_metrics.js', async (orig) => {
  const real: any = await orig()
  return { ...real, report_sheet: (...a: any[]) => (patched.report_sheet ?? real.report_sheet)(...a) }
})
vi.mock('./google_cost.js', async (orig) => {
  const real: any = await orig()
  return { ...real, converted: (...a: any[]) => (patched.google_converted ?? real.converted)(...a),
    team_accounts: (...a: any[]) => (patched.team_accounts ?? real.team_accounts)(...a) }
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

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const uuid4 = () => randomUUID()

function split_context(role = 'leader', me: string | null = null) {
  const team = uuid4(), other = uuid4()
  const [fb, gg, test, lead] = [uuid4(), uuid4(), uuid4(), uuid4()]
  const people = [
    { uuid: fb, code: 'FB1', name: 'Ads FB', job_title: 'Ads Facebook', rank: 'staff', team_uuid: team },
    { uuid: gg, code: 'GG1', name: 'Ads GG', job_title: 'Ads Google', rank: 'staff', team_uuid: team },
    { uuid: test, code: 'TE1', name: 'Test', job_title: 'Test', rank: 'staff', team_uuid: team },
    { uuid: lead, code: 'LD1', name: 'Leader', job_title: '', rank: 'leader', team_uuid: team },
  ]
  const ctx: Record<string, any> = {
    employee_uuid: me ?? lead, role, team_uuid: team, company_scope: false,
    team_read_access: true, scope_version: 2, can_read_contacts: true,
    teams: [{ uuid: team, code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'] },
      { uuid: other, code: 'EDU', name: 'EDU', units: [] }],
    write_teams: [], employees: people, performance_employees: people, unit_scope: {},
  }
  return { ctx, team, other, fb, gg, test, lead }
}

const raises = (fn: () => unknown, status: number) => {
  try { fn() } catch (e) { expect(e).toBeInstanceOf(ApiError); expect((e as ApiError).status).toBe(status); return }
  throw new Error('did not raise')
}

describe('UnitRuleTests', () => {
  it('test_who_sees_which_unit_follows_the_title_and_costs_follow_the_source', () => {
    const { ctx, team, other, gg } = split_context()
    expect(unit_people(ctx, team)).toBeNull() // whole Team
    expect(unit_people(ctx, team, 'fb')).toBeNull() // FB: the Team's whole Facebook source
    expect(unit_people(ctx, team, 'GG')).toEqual(new Set()) // no Google cost source in CRM yet
    expect(title_people(ctx, team, 'GG')).toEqual(new Set([gg]))
    raises(() => unit_people(ctx, other, 'FB'), 400) // EDU is not split
    raises(() => unit_people(ctx, team, 'TT'), 400)
    ctx.unit_scope = { [team]: 'GG' } // an Ads Google employee
    expect(selected_unit(ctx, team)).toBe('GG') // forced even without asking
    raises(() => unit_people(ctx, team, 'FB'), 403)
    expect(unit_people(ctx, other)).toBeNull() // other Teams untouched
  })

  it('test_platform_comes_only_from_click_identifiers', () => {
    expect(platform_of('https://x.test/p?fbclid=abc&utm_source=linhtx-piano')).toBe('facebook')
    expect(platform_of('https://x.test/p?gclid=abc')).toBe('google')
    expect(platform_of('https://x.test/p?gbraid=abc')).toBe('google')
    expect(platform_of('https://x.test/p?utm_source=google')).toBe('') // names, not proof
    expect(platform_of('https://x.test/p?gclid=a&fbclid=b')).toBe('') // unclear
    expect(platform_of(null)).toBe('')
  })
})

describe('UnitOrdersTests', () => {
  let t: CrmTestApp
  let s: ReturnType<typeof split_context>
  beforeEach(async () => {
    const register = has('./urls.ts') ? [(await import('./urls.js' as string)).register] : []
    t = await crmTestApp(register)
    s = split_context()
    t.erp.context = s.ctx
    const now = new Date()
    const t7 = new Date(now.getTime() + 7 * 3600_000)
    const day = `${t7.getUTCFullYear()}-${String(t7.getUTCMonth() + 1).padStart(2, '0')}-01`
    // A/B/C: no platform (the person's title decides); E: Ads Facebook person, Google click;
    // F: Ads Google person, Facebook click; D: another Team.
    await t.run(async () => {
      for (const [code, team, employee, platform] of [['A', s.team, s.fb, null], ['B', s.team, s.gg, null],
        ['C', s.team, null, null], ['E', s.team, s.fb, 'google'],
        ['F', s.team, s.gg, 'facebook'], ['D', s.other, uuid4(), null]] as const) {
        const order = await create('Order', { code, team_uuid: team, team_name: 'x', employee_uuid: employee, date: day, source: 'QA', processing: 'x', delivery: 'x', payment: 'x' })
        if (platform) {
          const binding = await create('WebcakeReportBinding', { organization_id: 'o', page_id: uuid4(), employee_uuid: employee,
            team_uuid: team, employee_code: code, date_from: day, new_orders_from: now, price_mode: 'source', currency: 'VND' })
          const source = await create('WebcakeSourceOrder', { organization_id: 'o', source_id: uuid4(), source_created_at: now,
            source_updated_at: now, last_seen_at: now, platform })
          await create('WebcakeReportOrder', { order_id: order.uuid, source_id: source.id, binding_id: binding.id, date: day, state: 'accepted',
            reason: '', currency: 'VND', business_hash: code })
        }
      }
    })
  })

  const filtered = async (params: Record<string, string>) => {
    const cond = await t.run(async () => unit_filter('Order', s.ctx, params))
    const rows = (await t.db.query<{ code: string }>(`SELECT code FROM crm_domain_order WHERE ${cond} ORDER BY code`)).rows
    return rows.map(r => r.code)
  }
  const codes = async (params: Record<string, string> = {}) => {
    const r = await t.request('GET', '/api/v1/crm/orders/?' + new URLSearchParams(params))
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    return (r.json.results as any[]).map(x => x.code).sort()
  }

  it.skipIf(!has('./urls.ts'))('test_platform_first_then_the_person_title', async () => {
    expect(await codes({ team: s.team })).toEqual(['A', 'B', 'C', 'E', 'F'])
    expect(await codes({ team: s.team, unit: 'FB' })).toEqual(['A', 'C', 'F'])
    expect(await codes({ team: s.team, unit: 'GG' })).toEqual(['B', 'E'])
  })

  it.skipIf(!has('./urls.ts'))('test_ads_google_is_limited_to_its_unit', async () => {
    s.ctx.unit_scope = { [s.team]: 'GG' }
    expect(await codes({ team: s.team })).toEqual(['B', 'E'])
    expect((await t.request('GET', `/api/v1/crm/orders/?team=${s.team}&unit=FB`)).status).toBe(403)
    const everything = await codes() // no Team selected: still only its unit in that Team
    expect(everything.filter(c => c !== 'D')).toEqual(['B', 'E'])
    expect(everything).toContain('D')
  })

  it.skipIf(!has('./urls.ts'))('test_combined_team_value_from_a_unit_selector', async () => {
    expect(await codes({ team: `${s.team}:GG` })).toEqual(['B', 'E'])
    s.ctx.unit_scope = { [s.team]: 'FB' }
    expect((await t.request('GET', `/api/v1/crm/orders/?team=${s.team}:GG`)).status).toBe(403)
  })

  // Permission audit 18/12/2026: four reads ignored the viewer's unit.
  const month_start = async () => String((await t.db.query<{ date: string }>('SELECT date::text AS date FROM crm_domain_order LIMIT 1')).rows[0].date)
  const get = (path: string) => t.request('GET', '/api/v1/crm/' + path)
  async function costs() {
    const day = await month_start()
    await t.run(async () => {
      // No platform name: the person's title decides, as for orders.
      for (const [code, employee, platform, amount] of [['CF', s.gg, 'Facebook', '10'], ['CM', s.fb, 'Meta', '20'],
        ['CG', s.fb, 'Google Ads', '300'], ['CT', s.gg, 'Khác', '4000'], ['CN', null, 'Khác', '50000']] as const) {
        await create('AdCost', { code, team_uuid: s.team, team_name: 'x', employee_uuid: employee, date: day, platform, account: 'a', amount })
      }
    })
    await t.db.query('UPDATE crm_domain_order SET value = 100')
    return day
  }

  it('costs, their export and the default report show only the unit of the viewer', async () => {
    const day = await costs()
    const codes_of = async (q = '') => ((await get(`costs/?team=${s.team}${q}`)).json.results as any[]).map(x => x.code).sort()
    expect(await codes_of()).toEqual(['CF', 'CG', 'CM', 'CN', 'CT'])
    s.ctx.unit_scope = { [s.team]: 'GG' }
    expect(await codes_of()).toEqual(['CG', 'CT'])
    expect((await get(`costs/?team=${s.team}&unit=FB`)).status).toBe(403)
    const report = async (q = '') => (await get(`reports/?team=${s.team}&from=${day}&to=${day}${q}`)).json.metrics
    expect(Number((await report()).ad_cost)).toBe(4300)
    s.ctx.unit_scope = { [s.team]: 'FB' }
    expect(await codes_of()).toEqual(['CF', 'CM', 'CN'])
    expect(Number((await report()).ad_cost)).toBe(50030)
    s.ctx.unit_scope = {} // the Leader asks for one unit
    expect(Number((await report('&unit=GG')).ad_cost)).toBe(4300)
  })

  it('performance counts only the orders and costs of the unit and lists only its people', async () => {
    const day = await costs()
    const read = async () => (await get(`performance/?team=${s.team}&month=${day.slice(0, 7)}`)).json
    const all = await read()
    expect([all.computed_totals.count, Number(all.computed_totals.ad_cost)]).toEqual([5, 54330])
    s.ctx.unit_scope = { [s.team]: 'GG' }
    const r = await read()
    expect([r.computed_totals.count, Number(r.computed_totals.ad_cost)]).toEqual([2, 4300])
    const own = Object.fromEntries(r.results.map((p: any) => [p.employee_uuid, p.computed.count]))
    expect(own).toEqual({ [s.gg]: 1, [s.fb]: 1 }) // the Facebook person only through order E (a Google click)
  })

  it('the confirmed month of a person of the other unit is not shown', async () => {
    const day = await month_start()
    const ids: Record<string, string> = {}
    await t.run(async () => {
      for (const employee of [s.fb, s.gg]) {
        ids[employee] = (await create('PerformanceSummary', { code: `P-${employee}`, team_uuid: s.team, team_name: 'x', employee_uuid: employee, employee_name: 'x',
          employee_code: 'x', date: day, personal_sales: '777', confirmed_at: new Date(), confirmed_name: 'L' } as any)).uuid
      }
    })
    s.ctx.unit_scope = { [s.team]: 'GG' }
    const r = (await get(`performance/?team=${s.team}&month=${day.slice(0, 7)}`)).json
    const sales = Object.fromEntries(r.results.map((p: any) => [p.employee_uuid, p.personal_sales && Number(p.personal_sales)]))
    expect(sales[s.gg]).toBe(777)
    expect(sales[s.fb] ?? null).toBeNull()
    expect((await get(`performance/${ids[s.gg]}/`)).status).toBe(200)
    expect((await get(`performance/${ids[s.fb]}/`)).status).toBe(404)
  })

  it('revenue-trace lists only the orders of the unit', async () => {
    const day = await month_start()
    const trace = async (employee: string, q = '') => get(`reports/revenue-trace/?team=${s.team}&employee=${employee}&date=${day}${q}`)
    expect([(await trace(s.fb)).json.count, (await trace(s.gg)).json.count]).toEqual([1, 1])
    s.ctx.unit_scope = { [s.team]: 'GG' } // E: Google click of the Facebook person; F: Facebook click of the Google person
    expect([(await trace(s.fb)).json.count, (await trace(s.gg)).json.count]).toEqual([1, 0])
    expect((await trace(s.gg)).json.rows).toEqual([])
    expect((await trace(s.gg, '&unit=FB')).status).toBe(403)
    s.ctx.unit_scope = { [s.team]: 'FB' }
    expect([(await trace(s.fb)).json.count, (await trace(s.gg)).json.count]).toEqual([0, 1])
  })

  it('the Sheet report and a Sheet day in revenue-trace keep to the people of the unit', async () => {
    const day = await month_start()
    await t.run(async () => {
      const batch = await create('ImportBatch', { kind: 'sheet_metrics', actor_uuid: uuid4(), filename: 'synthetic', storage_key: '', sha256: 'a'.repeat(64),
        expires_at: new Date(), team_uuids: [s.team], baseline: {}, committed_at: new Date(), result: {} } as any)
      const people = [[s.fb, 'FB1', 3], [s.gg, 'GG1', 7]].map(([employee_uuid, code, count]) => ({ employee_uuid, name: code, employee_code: code, count, value: '1000', ad_cost: String(count) }))
      await t.db.query('INSERT INTO crm_domain_sheetday (team_uuid, date, people, batch_id) VALUES ($1, $2, $3::jsonb, $4)', [s.team, day, JSON.stringify(people), batch.uuid])
    })
    await t.db.query('DELETE FROM crm_domain_webcakereportorder')
    await t.db.query('DELETE FROM crm_domain_webcakereportbinding')
    const report = async (q = `&team=${s.team}`) => (await get(`reports/?report_source=sheet&from=${day}&to=${day}${q}`)).json
    const seen = (r: any) => r.groups.employee_uuid.filter((p: any) => p.count !== null).map((p: any) => p.employee_uuid)
    expect((await report()).metrics.count).toBe(10)
    const trace = async (employee: string) => (await get(`reports/revenue-trace/?team=${s.team}&employee=${employee}&date=${day}`)).json.count
    s.ctx.unit_scope = { [s.team]: 'GG' }
    for (const r of [await report(), await report('')]) { // also when no Team is selected
      expect(r.metrics.count).toBe(7)
      expect(seen(r)).toEqual([s.gg])
      expect(r.groups.employee_uuid.map((p: any) => p.employee_uuid)).not.toContain(s.fb)
    }
    expect((await get(`reports/?report_source=sheet&from=${day}&to=${day}&team=${s.team}&unit=FB`)).status).toBe(403)
    expect([await trace(s.fb), await trace(s.gg)]).toEqual([null, 7])
    s.ctx.unit_scope = { [s.team]: 'FB' }
    expect((await report()).metrics.count).toBe(3)
  })

  it('test_unit_needs_a_team', async () => {
    if (has('./urls.ts')) expect((await t.request('GET', '/api/v1/crm/orders/?unit=FB')).status).toBe(400)
    expect(await filtered({ team: s.team, unit: 'FB' })).toEqual(['A', 'C', 'F'])
    // The same rules straight on the SQL condition (what the /orders/ tests above check through the view).
    expect(await filtered({ team: s.team })).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(await filtered({ team: s.team, unit: 'GG' })).toEqual(['B', 'E'])
    s.ctx.unit_scope = { [s.team]: 'GG' }
    expect(await filtered({})).toEqual(['B', 'D', 'E'])
    expect(() => unit_filter('Order', s.ctx, { unit: 'FB' })).toThrow(ApiError)
  })
})

describe('UnitReportTests', () => {
  it('test_cpqc_fb_reads_the_facebook_source_and_gg_reads_google', async () => {
    const t = await crmTestApp([])
    const { ctx, team, fb, gg, test, lead } = split_context()
    const period = ['2026-11-01']
    patched.report_sheet = async () => {
      const people = ([[fb, 'FB1'], [gg, 'GG1']] as const).map(([u, n]) => ({ key: `${team}/${u}`, employee_uuid: u, team_uuid: team, name: n, employee_code: n }))
      const daily = people.map(p => ({ ...p, date: period[0], count: 1, value: '100' }))
      return { groups: { employee_uuid: people, employee_date: daily } }
    }
    const captured: Record<string, any> = {}
    // ADR-0096: GG reads Google Ads, not CampaignDay
    patched.google_converted = async (_ctx: any, _team: any, _start: any, _end: any, refs: any[], k: any = {}) => {
      captured.google = new Set(refs.map(r => r.uuid)); captured.unassigned = k.include_unassigned
      return [new Map(), [], 'gsig', new Map()]
    }
    patched.team_accounts = async () => []
    patched.apply_report_sales = async (r: any) => r
    patched.history_apply = async (r: any) => r
    // cpqc.converted / cpqc.report_accounts are module-internal calls (not patchable in ESM): the real ones run on an
    // empty database (no Facebook accounts, no CampaignDay), which gives the same empty answer as the Python stubs.
    const { _report_cpqc } = await import('./cpqc.js')
    const query = { team, from: '2026-11-01', to: '2026-11-01' }
    const google = await t.run(() => _report_cpqc({ ...query, unit: 'GG' }, ctx))
    expect(captured.google).toEqual(new Set([fb, gg, test, lead])) // owners come from campaign codes, like FB
    expect(captured.unassigned).toBe(true) // the Google source keeps its unassigned costs
    expect(google.cost_source).toBe('google')
    // User 19/11/2026: the GG table lists GG staff only, the FB table never lists GG staff.
    expect(google.groups.employee_uuid.map((p: any) => p.employee_uuid)).toEqual([gg])
    expect(google.metrics.count).toBe(1)
    captured.google = undefined
    const facebook = await t.run(() => _report_cpqc({ ...query, unit: 'FB' }, ctx))
    expect(captured.google).toBeUndefined() // the Google conversion is not used for FB
    expect(facebook).toHaveProperty('unassigned_ad_cost') // the Facebook source keeps its unassigned costs (include_unassigned)
    expect(facebook.cost_source).toBe('facebook')
    expect(facebook.groups.employee_uuid.map((p: any) => p.employee_uuid)).toEqual([fb])
    expect(facebook.metrics.count).toBe(1)
    const whole = await t.run(() => _report_cpqc(query, ctx))
    expect(whole.metrics.count).toBe(2)
  })
})

describe('PlatformBackfillTests', () => {
  // Django data migration 0045_order_platform.backfill: the Node port has no migrations (schema/crm.sql is dumped from
  // prod after it ran). The variant below checks the rule the backfill applied to each stored link.
  it.skip('test_existing_orders_get_their_platform_from_the_stored_link', () => {})

  it('node_backfill_rule_platform_of_the_stored_link', () => {
    expect([platform_of({ location: 'https://x.test/p?fbclid=1' }.location), platform_of({ location: 'https://x.test/p' }.location)]).toEqual(['facebook', ''])
  })
})

describe('with_google_units (ADR-0108)', () => {
  it('gives a Team with a readable Google connection its GG unit', async () => {
    const t = await crmTestApp([])
    const team = uuid4(), other = uuid4()
    await t.run(async () => {
      const conn = await create('GoogleAdsConnection', { team_uuid: team, source_id: 'g1', source_revision: 'rev' })
      await create('GoogleAdsAccount', { connection_id: conn.uuid, customer_id: '1' })
      const ctx = { teams: [{ uuid: team }, { uuid: other }], write_teams: [{ uuid: team }] }
      await with_google_units(ctx)
      expect(ctx).toEqual({ teams: [{ uuid: team, units: ['FB', 'GG'] }, { uuid: other }], write_teams: [{ uuid: team, units: ['FB', 'GG'] }] })
    })
  })
})
