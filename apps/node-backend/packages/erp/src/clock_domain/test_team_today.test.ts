// "Team hôm nay" (24/12/2026): everybody sees who of their own Teams works or is off today; never why, never other Teams.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const URL = '/api/v1/attendance-clock/team-today/'

describe('Team hôm nay', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-18T03:05:00Z') }) }) // Thursday 10:05
  afterAll(() => { vi.useRealTimers() })
  const as = (k: string) => t.client.login(uid[k])
  const make = async (k: string, code: string, teamKey: string | null, o: { groups?: string[]; status?: string } = {}) => {
    uid[k] = await makeUser(t.db, { username: k, groups: o.groups ?? ['People Staff'] })
    emp[k] = await makeEmployee(t.db, { code, userId: uid[k], name: k, status: o.status, teamId: teamKey ? team[teamKey] : null })
  }
  const leave = (who: string, o: { kind?: string; status?: string; from?: string; to?: string; start?: string; end?: string } = {}) => t.db.query(
    `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at, version, requester_id, requester_team_id,
       reviewer_id, end_period, start_period, assigned_approver_id, hr_follower_id, kind, late_minutes)
     VALUES (now(), now(), gen_random_uuid(), $1, $2, 'chuyen rieng', $3, '', now(), 1, $4, NULL, NULL, $5, $6, NULL, NULL, $7, NULL)`,
    [o.from ?? '2027-03-18', o.to ?? '2027-03-18', o.status ?? 'approved', emp[who], o.end ?? 'pm', o.start ?? 'am', o.kind ?? 'leave'])
  const punch = (who: string, date = '2027-03-18', status = 'ok') => t.db.query(
    `INSERT INTO clock_domain_event (employee_id, type, server_ts, local_date, local_time, work_mode, status, prev_hash, hash) VALUES ($1, 'in', now(), $2, '08:01:00', 'office', $3, '', md5(random()::text))`, [emp[who], date, status])
  const seen = async () => { const r = await t.client.get(URL); expect(r.status).toBe(200); return Object.fromEntries(r.json.people.map((p: any) => [p.name, p])) as Record<string, any> }

  beforeEach(async () => {
    t = await erpTestApp([register])
    team.a = await makeTeam(t.db, { code: 'TA', name: 'EDU' }); team.b = await makeTeam(t.db, { code: 'TB', name: 'THÁI' })
    for (const [i, k] of ['anna', 'binh', 'chi', 'dung', 'em'].entries()) await make(k, `MRE02${i}`, 'a')
    await make('other', 'MRE030', 'b'); await make('gone', 'MRE031', 'a', { status: 'terminated' }); await make('alone', 'MRE032', null)
  })

  it('works, off all day or half a day, not in yet; without the reason of the leave', async () => {
    await punch('binh'); await leave('chi', { from: '2027-03-17', to: '2027-03-19' }); await leave('dung', { start: 'pm' }); await punch('dung')
    await leave('em', { status: 'pending' }); await leave('anna', { kind: 'late' })
    await as('anna')
    const p = await seen()
    expect(Object.keys(p)).toEqual(['anna', 'binh', 'chi', 'dung', 'em']) // own Team, working people only, by ERP code
    expect(p.anna).toMatchObject({ state: 'wait', off: null, me: true })
    expect(p.binh).toMatchObject({ state: 'in', off: null, me: false })
    expect(p.chi).toMatchObject({ state: 'off', off: 'all' })
    expect(p.dung).toMatchObject({ state: 'off', off: 'pm' })
    expect(p.em).toMatchObject({ state: 'wait' }) // still waiting for the approver: not off
    expect(JSON.stringify(p)).not.toMatch(/chuyen rieng|reason|late|08:01/)
  })

  it('a rejected punch is no work; the first day of a leave from noon is half a day, the last day until noon too', async () => {
    await punch('binh', '2027-03-18', 'rejected'); await leave('chi', { to: '2027-03-19', start: 'pm' }); await leave('dung', { from: '2027-03-17', end: 'am' })
    await as('anna')
    expect(await seen()).toMatchObject({ binh: { state: 'wait' }, chi: { off: 'pm' }, dung: { off: 'am' } })
  })

  it('a second Team is seen both ways; another Team and no Team show nothing', async () => {
    await t.db.query('INSERT INTO people_domain_extrateam (uuid, employee_id, team_id, created_at) VALUES (gen_random_uuid(), $1, $2, now())', [emp.anna, team.b])
    await as('other')
    expect(Object.keys(await seen()).sort()).toEqual(['anna', 'other'])
    await as('anna')
    expect((await t.client.get(URL)).json.teams.map((x: any) => x.name).sort()).toEqual(['EDU', 'THÁI'])
    expect(Object.keys(await seen())).toContain('other')
    await as('binh')
    expect(Object.keys(await seen())).not.toContain('other')
    await as('alone')
    expect((await t.client.get(URL)).json).toMatchObject({ teams: [], people: [] })
  })

  it('a day off for everybody is no absence; signed out or no longer employed is refused', async () => {
    await t.db.query("INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, created_by_id) VALUES (gen_random_uuid(), 'Nghi chung', '2027-03-18', '2027-03-18', true, true, '1', $1)", [emp.anna])
    await punch('binh')
    await as('anna')
    expect(await seen()).toMatchObject({ anna: { state: 'off', off: 'day' }, binh: { state: 'in' } })
    await as('gone')
    expect((await t.client.get(URL)).status).toBe(403)
    await t.client.logout?.()
  })
})
