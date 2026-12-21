// ADR-0168 (user 18/12/2026): "1 người có thể ở 2 thị trường", "có người có thể làm cả ads và test".
import { type AuthUser, authUser, makePassword, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { crm_context, crm_reads } from './crm_bridge.js'
import { ads_employee_ids } from './job_titles.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { role_members } from './matrix_services.js'
import { seed_roles, sync_role_groups } from './roles.js'
import { company_references } from '../rewards_domain/ranking_sync.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('second Team and Ads + Test', () => {
  let t: TestApp
  let ids: Record<string, number>
  let home: string, thai: string, office: string, thaiLead: number, thaiStaff: string, uid: string
  const emp = async (uuid = uid) => (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [uuid])).rows[0]
  const url = (tail = '') => `/api/v1/people/employees/${uid}/${tail}`
  const extra = (team_uuid: string | null, market = 'TH') => t.client.put(url('extra-team/'), { team_uuid, market })
  const patch = async (body: Record<string, unknown>) => t.client.patch(url(), { ...body, expected_version: (await emp()).version })
  const groupsOf = async (userId: number) => (await t.db.query<{ name: string }>(
    'SELECT g.name FROM auth_user_groups ug JOIN auth_group g ON g.id = ug.group_id WHERE ug.user_id = $1 ORDER BY g.name', [userId])).rows.map(r => r.name)
  const ctx = async (userId: number) => {
    const user: AuthUser = await authUser(t.db, (await userById(t.db, userId))!)
    return await t.run(() => crm_context(user)) as Record<string, any>
  }

  beforeEach(async () => {
    t = await erpTestApp([register], { config: { extra: { MRERP_CRM_TEAM_READ_ACCESS: 'true' } } })
    await t.run(() => seed_demo({ password: 'QA-only-Second-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    const person = (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids.staff])).rows[0]
    uid = person.uuid; home = person.team_id
    thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái Lan' })
    office = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    thaiLead = await makeUser(t.db, { username: 'thai.lead', groups: ['People Leader'] })
    await makeLeader(t.db, thai, await makeEmployee(t.db, { code: 'MRE701', userId: thaiLead, rank: 'leader', teamId: thai }))
    thaiStaff = await makeEmployee(t.db, { code: 'MRE702', teamId: thai, name: 'Thái staff' })
    await t.db.query(`UPDATE people_domain_employee SET market = 'PH', job_title = 'Ads Facebook', ads_code = 'TWOB' WHERE uuid = $1`, [uid])
    await t.db.query(`UPDATE people_domain_employee SET market = 'TH' WHERE uuid = $1`, [thaiStaff])
  })

  it('HR gives a second Team; the profile, directory filter and audit carry it, and null takes it away', async () => {
    await t.client.login(ids.hr)
    const r = await extra(thai)
    expect(r.status, r.text).toBe(200)
    expect(r.json.extra_teams).toEqual([{ team: thai, team_name: 'Thái Lan', market: 'TH' }])
    expect([r.json.team, r.json.market]).toEqual([home, 'PH'])
    for (const team of [home, thai]) {
      const list = (await t.client.get(`/api/v1/people/employees/?team=${team}`)).json.results
      expect(list.filter((e: any) => e.uuid === uid).length).toBe(1)
    }
    const audit = (await t.db.query(`SELECT changes FROM people_domain_auditevent WHERE action = 'people.extra_team.changed' AND target_uuid = $1`, [uid])).rows
    expect(audit.map(a => a.changes)).toEqual([{ extra_teams: { from: [], to: [{ team: thai, market: 'TH' }] } }])
    expect((await extra(null, '')).json.extra_teams).toEqual([])
    expect((await t.db.query('SELECT 1 FROM people_domain_extrateam')).rows.length).toBe(0)
  })

  it('only HR/CEO set it: Leaders, staff, signed-out people and the person themself are refused', async () => {
    for (const user of [ids.leader, thaiLead, ids.staff]) {
      await t.client.login(user)
      expect((await extra(thai)).status).toBe(403)
    }
    t.client.logout()
    expect([401, 403]).toContain((await extra(thai)).status)
    const hr = (await t.db.query('SELECT uuid FROM people_domain_employee WHERE identity_user_id = $1', [ids.hr])).rows[0].uuid
    await t.client.login(ids.hr)
    expect((await t.client.put(`/api/v1/people/employees/${hr}/extra-team/`, { team_uuid: thai, market: 'TH' })).status).toBe(403)
    expect((await t.db.query('SELECT 1 FROM people_domain_extrateam')).rows.length).toBe(0)
  })

  it('refuses the main Team, BackOffice, an unknown market, a closed Team and someone without a main Team', async () => {
    await t.client.login(ids.hr)
    expect((await extra(home, 'PH')).status).toBe(400)
    expect((await extra(office, 'PH')).status).toBe(400)
    expect((await extra(thai, '')).status).toBe(400)
    expect((await extra(thai, 'VN')).status).toBe(400)
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [thai])
    expect((await extra(thai)).status).toBe(404)
    await t.db.query('UPDATE people_domain_team SET is_active = true WHERE uuid = $1', [thai])
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [uid])
    expect((await extra(thai)).status).toBe(400)
  })

  it('an Ads code stays with one person in both Teams', async () => {
    await t.client.login(ids.hr)
    await t.db.query(`UPDATE people_domain_employee SET ads_code = 'TWOB' WHERE uuid = $1`, [thaiStaff])
    const taken = await extra(thai)
    expect(taken.status).toBe(400)
    expect(taken.text).toContain('Thái staff')
    await t.db.query(`UPDATE people_domain_employee SET ads_code = 'OTHER' WHERE uuid = $1`, [thaiStaff])
    expect((await extra(thai)).status).toBe(200)
    expect((await patch({ ads_code: 'OTHER' })).status).toBe(400) // held in the second Team
    const staff = await emp(thaiStaff)
    expect((await t.client.patch(`/api/v1/people/employees/${thaiStaff}/`, { ads_code: 'TWOB', expected_version: staff.version })).status).toBe(400)
  })

  it('moving into a Team where someone already holds the Ads code is refused, not a server error', async () => {
    await t.db.query(`UPDATE people_domain_employee SET ads_code = 'TWOB' WHERE uuid = $1`, [thaiStaff])
    await t.client.login(ids.hr)
    const r = await t.client.put(url('membership/'), { team_uuid: thai })
    expect(r.status).toBe(400)
    expect(r.text).toContain('Thái staff')
  })

  it('swaps the main and the second Team; BackOffice or no Team drops the second one', async () => {
    await t.client.login(ids.hr)
    await extra(thai)
    const moved = await t.client.put(url('membership/'), { team_uuid: thai })
    expect(moved.status, moved.text).toBe(200)
    expect([moved.json.team, moved.json.extra_teams]).toEqual([thai, []])
    expect((await extra(home, 'PH')).json.extra_teams).toEqual([{ team: home, team_name: expect.any(String), market: 'PH' }])
    expect((await t.client.put(url('membership/'), { team_uuid: office })).json.extra_teams).toEqual([])
  })

  it('the second Team sees the person, without editing the profile or resetting the password', async () => {
    await t.client.login(thaiLead)
    expect((await t.client.get(url())).status).toBe(404)
    await t.client.login(ids.hr); await extra(thai)
    await t.client.login(thaiLead)
    const seen = await t.client.get(url())
    expect(seen.status).toBe(200)
    expect([seen.json.can_edit, seen.json.can_reset_password]).toEqual([false, false])
    expect(seen.json.phone).toBeUndefined()
    expect((await patch({ display_name: 'x' })).status).toBe(403)
    expect((await t.client.post(url('account/reset-password/'), {})).status).toBe(403)
    // The person sees the colleagues of both Teams.
    await t.client.login(ids.staff)
    expect((await t.client.get(`/api/v1/people/employees/${thaiStaff}/`)).status).toBe(200)
  })

  it('an archived Team cannot still be someone’s second Team', async () => {
    const other = await makeTeam(t.db, { code: 'MALAY', name: 'Malaysia' })
    await t.client.login(ids.ceo)
    expect((await extra(other, 'MY')).status).toBe(200)
    expect((await t.client.post(`/api/v1/people/teams/${other}/archive/`, {})).status).toBe(400)
  })

  it('Ads + Test is the only pair; a title change that breaks it clears the second title', async () => {
    await t.client.login(ids.hr)
    expect((await patch({ second_job_title: 'Ads Google' })).status).toBe(400)
    expect((await patch({ second_job_title: 'HCNS' })).status).toBe(400)
    const ok = await patch({ second_job_title: 'Test' })
    expect(ok.status, ok.text).toBe(200)
    expect(ok.json.second_job_title).toBe('Test')
    expect((await patch({ job_title: 'Ads Google' })).json.second_job_title).toBe('Test')
    expect((await patch({ job_title: 'Test' })).json.second_job_title).toBe('')
    expect((await patch({ job_title: 'Test', second_job_title: 'Ads Google' })).json.second_job_title).toBe('Ads Google')
    expect((await patch({ job_title: '' })).json.second_job_title).toBe('')
    expect((await patch({ second_job_title: 'Test' })).status).toBe(400) // needs a first title
    // The Leader of the person's own Team edits it like the first title; a colleague does not.
    await patch({ job_title: 'Ads Facebook' })
    await t.client.login(ids.leader)
    expect((await patch({ second_job_title: 'Test' })).status).toBe(200)
    await t.client.login(ids.staff)
    expect((await patch({ second_job_title: '' })).status).toBe(403)
  })

  it('both titles give their rights: Trello comes with Test and goes with it', async () => {
    await t.run(async () => {
      await seed_roles()
      for (const id of Object.values(ids)) await sync_role_groups((await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [id])).rows[0])
    })
    await t.client.login(ids.ceo)
    expect((await patch({ second_job_title: 'Test' })).status).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · Ads Facebook', 'Role · Nhân viên', 'Role · Test'])
    for (const key of ['title:Ads Facebook', 'title:Test']) {
      const member = (await t.run(() => role_members(key))).find(m => m.employee_uuid === uid)
      expect(member?.via).toBe('profile')
    }
    expect((await patch({ second_job_title: '' })).status).toBe(200)
    expect(await groupsOf(ids.staff)).toEqual(['Role · Ads Facebook', 'Role · Nhân viên'])
  })

  it('a Leader cannot hand out a sensitive right through the second title', async () => {
    await t.run(async () => {
      await seed_roles()
      for (const id of Object.values(ids)) await sync_role_groups((await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [id])).rows[0])
    })
    const group = (await t.db.query(`SELECT group_id FROM people_domain_role WHERE key = 'title:Test'`)).rows[0].group_id
    const perm = (await t.db.query(`SELECT id FROM auth_permission WHERE codename = 'view_hr_detail'`)).rows[0].id
    await t.db.query('INSERT INTO auth_group_permissions (group_id, permission_id) VALUES ($1, $2)', [group, perm])
    await t.client.login(ids.leader)
    expect((await patch({ ads_code: 'PLAIN' })).status).toBe(200)
    const r = await patch({ second_job_title: 'Test' })
    expect(r.status).toBe(403)
    expect(r.text).toContain('Cần CEO, Quản trị hoặc HR.')
  })

  it('Test + Ads counts for the Ads ranking, and CRM is told the Ads title', async () => {
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'Test', second_job_title = 'Ads Google' WHERE uuid = $1`, [uid])
    expect((await t.run(() => ads_employee_ids())).has(uid)).toBe(true)
    const sent = (await t.run(() => company_references())).employees.filter(e => e.uuid === uid)
    expect(sent.map(e => e.job_title)).toEqual(['Ads Google'])
    const crm = (await ctx(ids.leader)).employees.filter((e: any) => e.uuid === uid)
    expect(crm.map((e: any) => e.job_title)).toEqual(['Ads Google'])
  })

  it('CRM gets one row per Team with that Team’s market; a one-Team person is unchanged', async () => {
    const before = await ctx(ids.ceo)
    expect(JSON.stringify(before)).not.toContain('"also"')
    await t.client.login(ids.hr); await extra(thai)
    const ceo = await ctx(ids.ceo)
    for (const key of ['employees', 'performance_employees']) {
      const mine = ceo[key].filter((e: any) => e.uuid === uid)
      expect(mine.map((e: any) => [e.team_uuid, e.market, e.also ?? false, e.ads_code])).toEqual([[home, 'PH', false, 'TWOB'], [thai, 'TH', true, 'TWOB']])
      expect(ceo[key].filter((e: any) => e.uuid !== uid)).toEqual(before[key].filter((e: any) => e.uuid !== uid))
    }
    expect(ceo.teams.find((x: any) => x.uuid === thai).markets).toEqual(['TH'])
    // The person reads both Teams; their main Team stays the home one.
    const own = await ctx(ids.staff)
    expect(own.teams.map((x: any) => x.uuid).sort()).toEqual([home, thai].sort())
    expect([own.team_uuid, own.own_team_uuids]).toEqual([home, [home, thai]])
    // The second Team's Leader gets the person in that Team only.
    expect((await ctx(thaiLead)).employees.filter((e: any) => e.uuid === uid).map((e: any) => e.team_uuid)).toEqual([thai])
    // After leaving, the costs of both Teams keep their person.
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [uid])
    expect((await ctx(ids.ceo)).former_employees.filter((e: any) => e.uuid === uid).map((e: any) => e.team_uuid)).toEqual([home, thai])
  })

  it('an Ads + Test person sees both units of a split Team, and crm_reads agrees with crm_context', async () => {
    await t.db.query('UPDATE people_domain_team SET ads_unit_split = true')
    expect((await ctx(ids.staff)).unit_scope).toEqual({ [home]: 'FB' })
    await t.client.login(ids.hr); await extra(thai)
    expect((await ctx(ids.staff)).unit_scope).toEqual({ [home]: 'FB', [thai]: 'FB' })
    await patch({ second_job_title: 'Test' })
    expect((await ctx(ids.staff)).unit_scope).toEqual({})
    // Main Team switched off: the second one still opens CRM, in both places.
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = $1', [home])
    expect((await ctx(ids.staff)).teams.map((x: any) => x.uuid)).toEqual([thai])
    expect((await t.run(() => crm_reads())).get(uid)).toBe('team')
  })
})
