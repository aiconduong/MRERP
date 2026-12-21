// ADR-0167: "Quy tắc tên camp". Who reads and who writes, what a rule may hold, and which campaigns are listed.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { CampRulesView, DEFAULT_RULES } from './camp_rules.js'

const URL_ = '/api/v1/crm/campaigns/name-rules/'
const register = (app: App) => { app.mount(URL_, CampRulesView); app.mount('/api/v1/crm/other/', CampRulesView) }
const rule = (over: Record<string, unknown> = {}) => ({ id: 'r1', name: 'Camp VIT', platforms: ['google'], pieces: [
  { id: 'a', kind: 'code', value: '', required: true }, { id: 'b', kind: 'word', value: 'vit', required: true }, { id: 'c', kind: 'product', value: '', required: true }], ...over })

describe('CampRules', () => {
  let t: CrmTestApp, ctx: Record<string, any>, team: string, other: string, me: string
  const get = (id = team) => t.request('GET', `${URL_}?team=${id}`)
  const put = (over: Record<string, unknown> = {}) => t.request('PUT', URL_, { team, version: 0, rules: [rule()], ...over })
  const google = async (owner: string, name: string, cost: number, date = '2026-12-10') => {
    const a = randomUUID()
    const c = (await t.db.query<{ uuid: string }>('SELECT uuid FROM crm_domain_googleadsconnection WHERE team_uuid = $1', [owner])).rows[0]?.uuid ?? randomUUID()
    await t.db.query(`INSERT INTO crm_domain_googleadsconnection (uuid, team_uuid, source_id, source_revision, mcc_id, identity, version, updated_at, rate) VALUES ($1, $2, $3, 'r', '1', 'x', 1, now(), 1) ON CONFLICT DO NOTHING`, [c, owner, c.slice(0, 20)])
    await t.db.query(`INSERT INTO crm_domain_googleadsaccount (uuid, customer_id, name, currency, timezone, manager, status, available, connection_id) VALUES ($1, $2, 'A', 'VND', 'Asia/Manila', false, 'ENABLED', true, $3)`, [a, a.slice(0, 10), c])
    await t.db.query(`INSERT INTO crm_domain_googleadscampaignday (campaign_id, name, status, date, cost_micros, currency, source_revision, fetched_at, account_id) VALUES ($1, $2, 'ENABLED', $3, $4, 'VND', 'r', now(), $5)`, [a.slice(0, 8), name, date, cost * 1e6, a])
  }

  beforeEach(async () => {
    t = await crmTestApp([register])
    t.rt.now = () => new Date('2026-12-18T05:00:00Z')
    team = randomUUID(); other = randomUUID(); me = randomUUID()
    const teams = [{ uuid: team, code: 'T01', name: 'Team' }], employees = [{ uuid: me, code: 'KHOA01', name: 'Khoa', team_uuid: team }]
    ctx = { role: 'leader', employee_uuid: me, team_uuid: team, teams, write_teams: teams, employees, performance_employees: employees, former_employees: [], team_read_access: true, camp_rule_teams: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
  })
  const accountant = () => { ctx.role = 'viewer'; ctx.team_uuid = other; ctx.write_teams = []; ctx.camp_rule_teams = ctx.teams }

  it('a Team without saved rules gets the default ones', async () => {
    const r = await get()
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ team, month: '2026-12', version: 0, can_edit: true, rules: DEFAULT_RULES, codes: ['KHOA01'], campaigns: [] })
    expect(r.headers['cache-control']).toBe('private, no-store')
  })

  it('leader saves, the fixed word is upper-cased, a stale version is refused, audit kept', async () => {
    const r = await put()
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ version: 1 })
    expect(r.json.rules[0].pieces[1].value).toBe('VIT')
    expect((await put()).status).toBe(409)
    expect((await put({ version: 1, rules: [] })).json).toMatchObject({ version: 2, rules: [] })
    expect((await t.db.query(`SELECT count(*)::int AS n FROM crm_domain_audit WHERE action = 'camp_rules.update'`)).rows[0].n).toBe(2)
  })

  it('an accountant (CRM viewer) writes rules here and nothing anywhere else', async () => {
    accountant()
    expect((await get()).json.can_edit).toBe(true)
    expect((await put()).status).toBe(200)
    expect((await t.request('PUT', '/api/v1/crm/other/', { team, version: 1, rules: [] })).status).toBe(403)
    expect((await put({ team: other })).status).toBe(403)
  })

  it('a plain viewer and Ads staff read but cannot write; BackOffice without the claim cannot open it', async () => {
    ctx.role = 'viewer'; ctx.write_teams = []
    expect((await get()).json.can_edit).toBe(false)
    expect((await put()).status).toBe(403)
    ctx.role = 'ads'; ctx.write_teams = ctx.teams
    expect((await get()).json.can_edit).toBe(false)
    expect((await put()).status).toBe(403)
    ctx.role = 'viewer'; ctx.teams = [{ uuid: team, code: 'BACKOFFICE', name: 'BackOffice' }]
    expect((await get()).status).toBe(403)
  })

  it('leader of another Team cannot read or write it', async () => {
    expect((await get(other)).status).toBe(403)
    expect((await put({ team: other })).status).toBe(403)
  })

  it('a leader who only reads a Team cannot write its rules', async () => {
    ctx.write_teams = []
    expect((await get()).json.can_edit).toBe(false)
    expect((await put()).status).toBe(403)
  })

  it('the admin login edits rules but sees no campaign, code or person', async () => {
    await google(team, 'KHOA01 - VIT - FILTER - 17/12', 50000)
    ctx = { ...ctx, role: 'viewer', mkt_sales_gross: true, teams: [], write_teams: [], employees: [], performance_employees: [], camp_rule_teams: [{ uuid: team, code: 'T01', name: 'Team' }] }
    const r = await get()
    expect(r.json).toMatchObject({ can_edit: true, campaigns: [], codes: null })
    expect((await put()).status).toBe(200)
  })

  it('lists only this Team and this month, with the person and the cost', async () => {
    await google(team, 'KHOA01 - VIT - FILTER - 17/12', 50000)
    await google(team, 'GHOST - VIT - X - 1/12', 20000)
    await google(team, 'KHOA01 - VIT - OLD - 1/11', 9000, '2026-11-20')
    await google(other, 'KHOA01 - VIT - OTHER - 1/12', 7000)
    const r = await get()
    expect(r.json.campaigns.map((c: any) => [c.platform, c.name, c.person, Number(c.spend), c.currency])).toEqual([
      ['google', 'KHOA01 - VIT - FILTER - 17/12', 'Khoa', 50000, 'VND'], ['google', 'GHOST - VIT - X - 1/12', null, 20000, 'VND']])
  })

  it('the number of queries does not grow with the number of campaigns', async () => {
    const real = t.db.query.bind(t.db); let n = 0
    const count = async () => { n = 0; t.db.query = ((...a: any[]) => { n++; return (real as any)(...a) }) as any; try { expect((await get()).status).toBe(200) } finally { t.db.query = real as any } return n }
    await google(team, 'KHOA01 - VIT - P0 - 1/12', 1000)
    const one = await count()
    for (let i = 1; i < 12; i++) await google(team, `KHOA01 - VIT - P${i} - 1/12`, 1000)
    expect(one).toBeGreaterThan(0)
    expect(await count()).toBe(one)
  })

  it.each([
    ['not a list', 'x'], ['no pieces', [rule({ pieces: [] })]], ['code not first', [rule({ pieces: [...rule().pieces].reverse() })]],
    ['code optional', [rule({ pieces: [{ id: 'a', kind: 'code', value: '', required: false }, rule().pieces[1]] })]],
    ['empty word', [rule({ pieces: [rule().pieces[0], { id: 'b', kind: 'word', value: ' ', required: true }] })]],
    ['dash in word', [rule({ pieces: [rule().pieces[0], { id: 'b', kind: 'word', value: 'A-B', required: true }] })]],
    ['two products', [rule({ pieces: [rule().pieces[0], rule().pieces[2], { ...rule().pieces[2], id: 'z' }] })]],
    ['unknown kind', [rule({ pieces: [rule().pieces[0], { id: 'b', kind: 'regex', value: '', required: true }] })]],
    ['no platform', [rule({ platforms: [] })]], ['unknown platform', [rule({ platforms: ['tiktok'] })]], ['no name', [rule({ name: '  ' })]],
    ['same id twice', [rule(), rule()]], ['extra field', [rule({ sql: 1 })]], ['too many', Array.from({ length: 21 }, (_, i) => rule({ id: 'r' + i }))],
  ])('refuses a bad rule: %s', async (_name, rules) => {
    expect((await put({ rules })).status).toBe(400)
  })
})
