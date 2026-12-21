// ADR-0168: ERP lists a person of two Teams once per Team. Their campaigns, codes and orders count in the Team they happened
// in, never twice and never under "Chưa nhận diện"; a one-Team person keeps every rule as it was.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { ConnectionsView, PublishView, ResetProgressView, ResetView, ResetsView, recognizable, visible } from './campaigns.js'
import { report_display_references, source_references } from './campaign_identity.js'
import { code_owning_leaders } from './ads_participation.js'
import { wanted } from './erp_ads_codes.js'
import { MetaClient } from './facebook_client.js'
import { owners } from './google_cost.js'
import { access, team_people } from './manual_ad_cost.js'
import { create } from './models.js'
import { by_person, one_team, own_teams, person_in_team } from './people_teams.js'
import { selected_team } from './performance.js'
import { performance_scope, scope } from './policy.js'
import { revalidate_refs } from './services.js'
import { read_people, read_rows } from './webcake_manage.js'

vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))
vi.mock('./snapshot_purge.js', () => ({ purge_after_publication: async () => {} }))

const A64 = 'a'.repeat(64)
const BASE = Date.parse('2026-12-15T05:00:00Z')
const home = randomUUID(), thai = randomUUID(), malay = randomUUID(), both = randomUUID(), solo = randomUUID(), thaiOnly = randomUUID()

const row = (uuid: string, code: string, team: string, over: Record<string, any> = {}) =>
  ({ uuid, code, ads_code: '', name: code + ' Name', job_title: 'Ads Facebook', rank: 'staff', market: 'PH', team_uuid: team, ...over })
const pair = (over: Record<string, any> = {}) => [
  row(both, 'MRE050', home, { ads_code: 'TWOB', own_teams: [home, thai], ...over }),
  row(both, 'MRE050', thai, { ads_code: 'TWOB', market: 'TH', own_teams: [home, thai], also: true, ...over }),
]
function context(role = 'ceo', two = true): Record<string, any> {
  const people = [...(two ? pair() : [pair()[0]].map(({ own_teams: _, ...e }: Record<string, any>) => e as any)), row(solo, 'MRE051', home, { ads_code: 'SOLO' }), row(thaiOnly, 'MRE052', thai, { ads_code: 'THAI', market: 'TH' })]
  return {
    role, employee_uuid: both, team_uuid: home, ...(two ? { own_team_uuids: [home, thai] } : {}), write_teams: [],
    teams: [{ uuid: home, code: 'T01', name: 'Trend' }, { uuid: thai, code: 'T02', name: 'Thái Lan' }, { uuid: malay, code: 'T03', name: 'Malaysia' }],
    employees: people, performance_employees: structuredClone(people), former_employees: [],
  }
}

afterEach(() => { vi.restoreAllMocks() })

describe('people of two Teams: the shared helpers', () => {
  const ctx = context()
  it('give the row of the Team asked for, else the main one', () => {
    expect(person_in_team(ctx.employees, both, thai)).toMatchObject({ team_uuid: thai, market: 'TH' })
    expect(person_in_team(ctx.employees, both, malay)).toMatchObject({ team_uuid: home })
    expect(person_in_team(ctx.employees, randomUUID(), home)).toBeUndefined()
    const codes = (team: string) => one_team(ctx.employees, team).map(e => [e.code, e.team_uuid])
    expect(codes(thai)).toEqual([['MRE050', thai], ['MRE051', home], ['MRE052', thai]])
    expect(codes(malay)).toEqual([['MRE050', home], ['MRE051', home], ['MRE052', thai]])
    expect(by_person<any>(ctx.employees).get(both)!.team_uuid).toBe(home)
  })
  it('change nothing for one-Team people, and an older ERP still works', () => {
    const one = context('ads', false)
    expect(one_team(one.employees, thai)).toBe(one.employees)
    expect(own_teams(one)).toEqual([home])
    expect(own_teams({ team_uuid: null })).toEqual([])
  })
})

describe('people of two Teams: what they may read', () => {
  it('an Ads person reads both own Teams and no third one', () => {
    const ctx = { ...context('ads'), write_teams: context().teams }
    expect([selected_team(ctx, home), selected_team(ctx, thai)]).toEqual([home, thai])
    expect(() => selected_team(ctx, malay)).toThrow()
    expect([access(ctx, home), access(ctx, thai), access(ctx, malay)]).toEqual(['own', 'own', null])
    for (const sql of [scope(null, ctx), performance_scope(null, ctx)]) {
      expect(sql).toContain(home); expect(sql).toContain(thai)
    }
    expect(performance_scope(null, ctx)).not.toContain(malay)
  })
  it('a one-Team Ads person keeps the one Team', () => {
    const ctx = { ...context('ads', false), write_teams: context().teams }
    expect(() => selected_team(ctx, thai)).toThrow()
    expect(access(ctx, thai)).toBeNull()
    expect(performance_scope(null, ctx)).not.toContain(thai)
  })
  it('campaign rows of either Team are theirs; a Team they do not work in is not', () => {
    const ctx = context('leader')
    expect([home, thai, malay].map(team_uuid => visible(ctx, { employee_uuid: both, team_uuid }))).toEqual([true, true, false])
    expect(visible(ctx, { employee_uuid: solo, team_uuid: thai })).toBe(false)
  })
  it('imports accept the person in both Teams; connection screens list them once, with a row per Team to search', () => {
    const ctx = context()
    expect(() => revalidate_refs([{ team_uuid: home, employee_uuid: both }, { team_uuid: thai, employee_uuid: both }], ctx)).not.toThrow()
    expect(() => revalidate_refs([{ team_uuid: malay, employee_uuid: both }], ctx)).toThrow()
    expect(() => revalidate_refs([{ team_uuid: thai, employee_uuid: solo }], ctx)).toThrow()
    expect(read_people(ctx)[both].team_uuid).toBe(home)
    expect(read_rows(ctx).filter(e => e.uuid === both).map(e => e.team_uuid)).toEqual([home, thai])
    expect([...team_people(ctx, thai).keys()].sort()).toEqual([both, thaiOnly].sort())
  })
})

describe('people of two Teams: codes', () => {
  let t: CrmTestApp
  beforeEach(async () => { t = await crmTestApp([]) })

  it('the ERP Ads code fills the table of both Teams', () => {
    const [teams, codes] = wanted(context())!
    expect([...teams].sort()).toEqual([home, thai].sort())
    expect(Object.fromEntries(codes)).toEqual({ [`${home}\u0000TWOB`]: both, [`${thai}\u0000TWOB`]: both, [`${home}\u0000SOLO`]: solo, [`${thai}\u0000THAI`]: thaiOnly })
  })

  it('an old campaign alias is theirs in both Teams, also when both Teams used it; a stranger’s stays out', async () => {
    const seen = (employee_uuid: string, team_uuid: string, employee_code: string) =>
      t.run(() => create('CampaignRecognition', { account_id: 'act_1', campaign_id: randomUUID().slice(0, 20), history: [{ employee_uuid, team_uuid, employee_code, from: '0001-01-01' }] }))
    await seen(both, home, 'OLDNAME'); await seen(both, thai, 'OLDNAME')
    await seen(both, home, 'SHARED'); await seen(solo, home, 'SHARED')
    await seen(solo, malay, 'MOVED'); await seen(solo, home, 'MOVED')
    const refs = await t.run(() => source_references(context().employees))
    expect(refs.filter(e => e.code === 'OLDNAME').map(e => e.team_uuid)).toEqual([home, thai])
    expect(refs.filter(e => ['SHARED', 'MOVED'].includes(e.code))).toEqual([])
    expect([home, thai].map(team => recognizable('OLDNAME - Book', one_team(refs, team))!.team_uuid)).toEqual([home, thai])
    expect((await t.run(() => report_display_references(context().employees)))[both].code).toBe('OLDNAME')
    // Only one of the two Teams in view (that Team's Leader): the alias is still theirs.
    const half = await t.run(() => source_references(context().employees.filter((e: any) => e.team_uuid === thai)))
    expect(half.filter(e => e.code === 'OLDNAME').map(e => e.team_uuid)).toEqual([thai])
  })

  it('Google campaigns with their ERP code are read in each Team, not treated as another Team’s', async () => {
    const ctx = context()
    for (const [team, name, uuid] of [[home, 'MRE050 - Book', both], [thai, 'MRE050 - Book', both], [home, 'MRE051 - Book', solo]] as const) {
      const of = await t.run(() => owners(ctx, team))
      expect((await t.run(() => of(name)))?.uuid, name).toBe(uuid)
    }
    const of = await t.run(() => owners(ctx, thai))
    expect((await t.run(() => of('MRE051 - Book')))?.uuid).not.toBe(solo)
  })

  it('a Leader who works in a second Team keeps the row of the Team whose code they own', async () => {
    const ctx = context(); ctx.performance_employees = [...pair({ rank: 'leader' })]
    await t.db.query('INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, $3, $4, $4, now())', [randomUUID(), home, 'TWOB', both])
    expect([...await t.run(() => code_owning_leaders(ctx, new Set([home, thai])))]).toEqual([both])
    expect([...await t.run(() => code_owning_leaders(ctx, new Set([thai])))]).toEqual([])
  })
})

describe('people of two Teams: Facebook campaigns', () => {
  let t: CrmTestApp, ctx: Record<string, any>
  const day = '2026-12-12'
  beforeEach(async () => {
    t = await crmTestApp([(app: App) => {
      app.mount('/api/v1/crm/campaigns/connections/', ConnectionsView)
      app.mount('/api/v1/crm/campaigns/resets/', ResetsView)
      app.mount('/api/v1/crm/campaigns/reset-progress/', ResetProgressView)
      app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/', ResetView)
      app.mount('/api/v1/crm/campaigns/resets/<uuid:uuid>/publish/', PublishView)
    }])
    let tick = 0
    t.rt.now = () => new Date(BASE + tick++)
    ctx = context(); t.erp.context = ctx
    vi.spyOn(MetaClient.prototype, 'verify_read_only').mockResolvedValue({ revision: A64 } as any)
  })
  const account = async (team: string, id: string) => {
    const connection: any = await t.run(() => create('CampaignConnection', { team_uuid: team }))
    return t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: id, name: id, currency: 'USD', timezone: 'Asia/Shanghai' })) as Promise<any>
  }
  const publish = async (acc: any, names: string[], on = day) => {
    const job: any = await t.run(() => create('CampaignReset', {
      account_id: acc.uuid, revision: 1, actor_uuid: both, date_from: on, date_to: on, currency: 'USD', timezone: acc.timezone, status: 'ready', fetched_at: t.rt.now!(),
      payload: { catalog: names.map((name, i) => ({ id: `${acc.account_id}-${i}`, name, status: 'ACTIVE' })), spend: Object.fromEntries(names.map((_, i) => [`${acc.account_id}-${i}:${on}`, '10'])) },
    }))
    expect((await t.request('POST', `/api/v1/crm/campaigns/resets/${job.uuid}/publish/`, {})).status).toBe(200)
    return (await t.db.query('SELECT name, employee_uuid, team_uuid FROM crm_domain_campaignday WHERE reset_id = $1 ORDER BY id', [job.uuid])).rows.map((r: any) => [r.employee_uuid, r.team_uuid])
  }

  it('count for the person in the Team of the ad account; each campaign once', async () => {
    const names = ['MRE050 - Book', 'MRE051 - Book']
    expect(await publish(await account(home, 'act_h'), names)).toEqual([[both, home], [solo, home]])
    expect(await publish(await account(thai, 'act_t'), names)).toEqual([[both, thai], [solo, home]])
    // A Team they do not work in: as for everyone, the main Team.
    expect(await publish(await account(malay, 'act_m'), names)).toEqual([[both, home], [solo, home]])
  })

  it('a campaign already running in the second Team moves there from the day HR says so, with no unassigned day', async () => {
    const acc = await account(thai, 'act_t')
    t.erp.context = context('ceo', false)
    expect(await publish(acc, ['MRE050 - Book'])).toEqual([[both, home]])
    t.erp.context = ctx
    t.rt.now = () => new Date(Date.parse('2026-12-16T05:00:00Z'))
    expect(await publish(acc, ['MRE050 - Book'], '2026-12-15')).toEqual([[both, home]])
    t.rt.now = () => new Date(Date.parse('2026-12-17T05:00:00Z'))
    expect(await publish(acc, ['MRE050 - Book'], '2026-12-16')).toEqual([[both, thai]])
    expect(await publish(acc, ['MRE050 - Book'], '2026-12-17')).toEqual([[both, thai]])
  })
})
