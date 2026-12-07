// Port of crm_domain/test_report_tabs.py (ReportTabTests: report_employees of /api/v1/crm/context/, views.py).
// The cases after it cover report_tabs.py's own endpoints (ADR-0122/0128) with the same people fixture.
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { ReportTabView, ReportTabsView, fingerprint } from './report_tabs.js'
import { create } from './models.js'
import { register as urls } from './urls.js'

function register(app: App) {
  app.mount('/api/v1/crm/report-tabs/', ReportTabsView)
  app.mount('/api/v1/crm/report-tabs/<uuid:uuid>/', ReportTabView)
}

const person = (team: string, code: string, name: string) =>
  ({ uuid: randomUUID(), code, name, job_title: 'Ads Facebook', rank: 'staff', team_uuid: team })

describe('ReportTabTests', () => {
  let t: CrmTestApp
  let team: string, other: string
  let hist: any, table: any, two: any, plain: any, same_a: any, same_b: any

  beforeEach(async () => {
    t = await crmTestApp([app => urls(app)])
    team = randomUUID(); other = randomUUID()
    hist = person(team, 'MRE008', 'Hoàng Trung Minh')
    table = person(team, 'MRE10', 'Lê Xuân Hữu')
    two = person(team, 'MRE2', 'Trần Văn Nam')
    plain = person(team, 'MRE065', 'Phan Anh Thái')
    same_a = person(other, 'MRE070', 'Nguyễn Thị Lan')
    same_b = person(other, 'MRE071', 'Trần Thị Lan')
    const people = [hist, table, two, plain, same_a, same_b]
    const ctx = { employee_uuid: hist.uuid, role: 'ceo', team_uuid: team, company_scope: true,
      teams: [{ uuid: team, code: 'MY', name: 'Malaysia' }, { uuid: other, code: 'TH', name: 'Thái Lan' }],
      employees: people, performance_employees: people }
    // patch('crm_domain.identity.fetch_context', side_effect=lambda request: self.ctx)
    Object.defineProperty(t.erp, 'context', { get: () => structuredClone(ctx), set: () => {}, configurable: true })
    await t.run(async () => {
      await create('CampaignRecognition', { account_id: 'act_1', campaign_id: 'c1', history: [{ employee_uuid: hist.uuid, team_uuid: team, employee_code: 'TRUNGHM' }] })
      await create('AdsCodeAlias', { team_uuid: team, code: 'HUULX', employee_uuid: table.uuid, created_by: randomUUID() })
      for (const code of ['NAMTV', 'NAMTV2']) await create('AdsCodeAlias', { team_uuid: team, code, employee_uuid: two.uuid, created_by: randomUUID() })
      await create('AdsCodeAlias', { team_uuid: other, code: 'HUULX', employee_uuid: plain.uuid, created_by: randomUUID() }) // another Team's table
    })
  })

  async function tabs(): Promise<Record<string, any>> {
    const r = await t.request('GET', '/api/v1/crm/context/')
    expect(r.status, r.text).toBe(200)
    return Object.fromEntries(r.json.report_employees.map((p: any) => [p.uuid, p]))
  }

  it('test_labels_and_erp_codes', async () => {
    const x = await tabs()
    expect(x[hist.uuid].tab_label).toBe('TRUNGHM') // campaign history
    expect(x[table.uuid].tab_label).toBe('HUULX') // the Team's Ads code table
    expect(x[two.uuid].tab_label).toBe('Nam') // two codes: not used, short name
    expect(x[plain.uuid].tab_label).toBe('Thái') // other Team's code is not his
    expect(x[same_a.uuid].tab_label).toBe('Nguyễn Thị Lan') // shared short name: full name
    for (const p of [hist, table, two, plain]) expect(x[p.uuid].erp_code).toBe(p.code)
  })

  it('test_existing_code_is_unchanged', async () => {
    const x = await tabs()
    expect(x[hist.uuid].code).toBe('TRUNGHM')
    expect(x[table.uuid].code).toBe('MRE10')
    expect(x[plain.uuid].code).toBe('MRE065')
  })
})

describe('ReportTabsView (ADR-0122/0128)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string, other: string, people: Record<string, any>[]

  beforeEach(async () => {
    t = await crmTestApp([register])
    team = randomUUID(); other = randomUUID()
    people = [person(team, 'MRE008', 'Hoàng Trung Minh'), person(team, 'MRE10', 'Lê Xuân Hữu'), person(other, 'MRE070', 'Nguyễn Thị Lan')]
    ctx = {
      employee_uuid: people[0].uuid, role: 'ceo', team_uuid: team, company_scope: true,
      teams: [{ uuid: team, code: 'MY', name: 'Malaysia' }, { uuid: other, code: 'TH', name: 'Thái Lan' }],
      employees: people, performance_employees: people,
    }
    Object.defineProperty(t.erp, 'context', { get: () => ctx, set: () => {}, configurable: true })
  })

  const list = (q: string) => t.request('GET', '/api/v1/crm/report-tabs/?team=' + q)
  const add = (body: unknown) => t.request('POST', '/api/v1/crm/report-tabs/', body)

  it('CEO adds, sees and removes an ERP person tab; duplicates and other Teams are refused', async () => {
    const empty = await list(team)
    expect(empty.status, empty.text).toBe(200)
    expect(empty.json).toEqual({
      tabs: [], can_edit: true,
      candidates: { codes: [], people: [
        { uuid: people[0].uuid, name: 'Hoàng Trung Minh', code: 'MRE008', job_title: 'Ads Facebook', rank: 'staff', has_tab: false },
        { uuid: people[1].uuid, name: 'Lê Xuân Hữu', code: 'MRE10', job_title: 'Ads Facebook', rank: 'staff', has_tab: false },
      ] },
    })
    const added = await add({ team, kind: 'employee', value: people[1].uuid })
    expect(added.status, added.text).toBe(201)
    expect(added.json.tabs).toEqual([{ tab_uuid: added.json.added, kind: 'employee', value: people[1].uuid, uuid: people[1].uuid, tab_label: 'Hữu', name: 'Lê Xuân Hữu', code: 'MRE10' }])
    expect(Object.keys(added.json)).toEqual(['tabs', 'candidates', 'can_edit', 'added'])
    expect(await t.run(() => fingerprint())).toEqual([[team, 'employee', people[1].uuid]])
    const audit = (await t.db.query<any>(`SELECT action FROM crm_domain_audit`)).rows.map(r => r.action)
    expect(audit).toEqual(['report_tab_added'])

    const dup = await add({ team, kind: 'employee', value: people[1].uuid })
    expect(dup.status).toBe(400)
    expect(dup.text).toContain('Tab này đã có.')
    expect((await add({ team, kind: 'employee', value: people[2].uuid })).status).toBe(400) // another Team's person
    expect((await add({ team, kind: 'code', value: 'DAT' })).status).toBe(400) // ADR-0128: no more code tabs
    expect((await add({ team, kind: 'employee', value: people[1].uuid, extra: 1 })).status).toBe(400)

    const removed = await t.request('DELETE', `/api/v1/crm/report-tabs/${added.json.added}/`)
    expect(removed.status, removed.text).toBe(200)
    expect(removed.json.tabs).toEqual([])
    expect((await t.request('DELETE', `/api/v1/crm/report-tabs/${added.json.added}/`)).status).toBe(404)
  })

  it('only CEO or the Team Leader write; readers see tabs without candidates; out-of-scope Team is 403', async () => {
    await add({ team, kind: 'employee', value: people[0].uuid })
    ctx.role = 'ads'
    const read = await list(team)
    expect(read.status).toBe(200)
    expect(read.json.can_edit).toBe(false)
    expect(read.json.candidates).toBe(null)
    expect(read.json.tabs.map((x: any) => x.tab_label)).toEqual(['Minh'])
    expect((await add({ team, kind: 'employee', value: people[1].uuid })).status).toBe(403)
    ctx.role = 'leader'; ctx.teams = ctx.teams.slice(0, 1)
    expect((await add({ team, kind: 'employee', value: people[1].uuid })).status).toBe(201)
    expect((await list(other)).status).toBe(403)
    expect((await list('bad')).status).toBe(400)
  })
})
