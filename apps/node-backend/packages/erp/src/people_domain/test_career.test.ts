// ADR-0168 (user 18/12/2026): "nhật ký sự nghiệp (từng ở vị trí nào, thị trường nào)". Read by the person, their Leaders, HR
// and CEO; HR/CEO type the years before the system, the rest is built from its own history.
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('Nhật ký sự nghiệp', () => {
  let t: TestApp
  let ids: Record<string, number>
  let home: string, homeName: string, thai: string, uid: string
  const url = (entry = '') => `/api/v1/people/employees/${uid}/career/${entry ? `${entry}/` : ''}`
  const log = async () => { const r = await t.client.get(url()); expect(r.status, r.text).toBe(200); return r.json }
  const short = (p: any) => [p.from, p.to, p.current, p.job_title, p.second_job_title, p.team_name, p.market]
  const at = (day: string) => { t.rt.now = () => new Date(`${day}T03:00:00Z`) }
  const version = async () => (await t.db.query('SELECT version FROM people_domain_employee WHERE uuid = $1', [uid])).rows[0].version
  /** Edits as HR on a given day, then back to the present so the HR session stays valid. */
  const on = async (day: string, edits: () => Promise<void>) => { at(day); await t.client.login(ids.hr); await edits() }
  const patch = async (body: Record<string, unknown>) => { const r = await t.client.patch(`/api/v1/people/employees/${uid}/`, { ...body, expected_version: await version() }); expect(r.status, r.text).toBe(200) }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Career-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    const person = (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids.staff])).rows[0]
    uid = person.uuid; home = person.team_id
    homeName = (await t.db.query('SELECT name FROM people_domain_team WHERE uuid = $1', [home])).rows[0].name
    thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái Lan' })
    for (const table of ['auditevent', 'teammembershiphistory', 'employmenttransition']) await t.db.query(`DELETE FROM people_domain_${table}`)
    await t.db.query(`UPDATE people_domain_employee SET job_title = 'Test', market = '', rank = 'staff', employment_status = 'official', joined_on = '2025-03-10' WHERE uuid = $1`, [uid])
    await t.client.login(ids.hr)
  })

  it('shows the present position with no made-up start day when nothing ever changed', async () => {
    const body = await log()
    expect(body.periods.map(short)).toEqual([[null, null, true, 'Test', '', homeName, '']])
    expect(body.milestones).toEqual([{ date: '2025-03-10', kind: 'joined', note: '' }])
    expect(body.can_edit).toBe(true)
  })

  it('turns the history into periods: one row per day, filling a blank is not a change', async () => {
    await on('2026-12-09', () => patch({ market: 'PH' })) // first time the market is written down
    await on('2026-12-11', async () => {
      await patch({ job_title: 'Ads Google' }); await patch({ job_title: 'Ads Facebook', second_job_title: 'Test' })
      expect((await t.client.put(`/api/v1/people/employees/${uid}/extra-team/`, { team_uuid: thai, market: 'TH' })).status).toBe(200)
    })
    await on('2026-12-14', () => patch({ rank: 'captain' }))
    await on('2026-12-15', () => patch({ display_name: 'Tên khác' }))
    const body = await log()
    expect(body.periods.map((p: any) => [...short(p), p.rank, p.extra])).toEqual([
      ['2026-12-14', null, true, 'Ads Facebook', 'Test', homeName, 'PH', 'captain', [{ team_name: 'Thái Lan', market: 'TH' }]],
      ['2026-12-11', '2026-12-13', false, 'Ads Facebook', 'Test', homeName, 'PH', 'staff', [{ team_name: 'Thái Lan', market: 'TH' }]],
      [null, '2026-12-10', false, 'Test', '', homeName, 'PH', 'staff', []],
    ])
    expect(body.periods.every((p: any) => p.source === 'auto' && p.uuid === null)).toBe(true)
  })

  it('a change undone the same day leaves no row, and moving Team starts one', async () => {
    await on('2026-12-11', async () => { await patch({ job_title: 'Ads Google' }); await patch({ job_title: 'Test' }) })
    await on('2026-12-12', async () => { expect((await t.client.put(`/api/v1/people/employees/${uid}/membership/`, { team_uuid: thai })).status).toBe(200) })
    expect((await log()).periods.map(short)).toEqual([['2026-12-12', null, true, 'Test', '', 'Thái Lan', ''], [null, '2026-12-11', false, 'Test', '', homeName, '']])
  })

  it('a person added in the system starts on the join day', async () => {
    await on('2026-12-10', async () => {
      const made = await t.client.post('/api/v1/people/employees/', { employee_code: 'MRE950', display_name: 'Người mới', joined_on: '2026-12-08', create_account: false })
      expect(made.status, made.text).toBe(201)
      uid = made.json.uuid
    })
    await on('2026-12-12', () => patch({ job_title: 'Test' })) // first title written down two days later
    expect((await log()).periods.map(short)).toEqual([['2026-12-08', null, true, 'Test', '', '', '']])
  })

  it('milestones: official, paused, back, left; a person who left has no present period', async () => {
    const move = (from: string, to: string, day: string) => t.db.query(
      `INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id) VALUES (gen_random_uuid(), $1, $2, 'ghi chú', $3, $4, $5)`, [from, to, `${day}T03:00:00Z`, ids.hr, uid])
    await move('probation', 'official', '2026-05-12'); await move('official', 'paused', '2026-08-01'); await move('paused', 'official', '2026-09-01'); await move('official', 'terminated', '2026-12-10')
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [uid])
    const body = await log()
    expect(body.milestones.map((m: any) => [m.date, m.kind])).toEqual([['2025-03-10', 'joined'], ['2026-05-12', 'official'], ['2026-08-01', 'paused'], ['2026-09-01', 'reactivated'], ['2026-12-10', 'terminated']])
    expect(body.periods.map(short)).toEqual([[null, '2026-12-10', false, 'Test', '', homeName, '']])
  })

  it('HR types old periods; the system period then starts the day after; every edit is audited', async () => {
    at('2026-12-18'); await t.client.login(ids.hr)
    const body = { from: '2025-03-10', to: '2026-06-30', job_title: 'Ads Shopee', team_name: 'Sàn', market: 'PH', note: 'Nhập tay' }
    const made = await t.client.post(url(), body)
    expect(made.status, made.text).toBe(201)
    expect(made.json.periods.map((p: any) => [p.source, ...short(p)])).toEqual([
      ['auto', '2026-07-01', null, true, 'Test', '', homeName, ''], ['manual', '2025-03-10', '2026-06-30', false, 'Ads Shopee', '', 'Sàn', 'PH']])
    const entry = made.json.periods[1].uuid
    expect((await t.client.patch(url(entry), { ...body, from: null, to: null, job_title: 'Ads TikTok' })).json.periods[1].job_title).toBe('Ads TikTok')
    expect((await t.client.delete(url(entry))).json.periods.length).toBe(1)
    expect((await t.client.delete(url(entry))).status).toBe(404)
    const actions = (await t.db.query(`SELECT action FROM people_domain_auditevent WHERE action LIKE 'people.career.%' AND target_uuid = $1`, [uid])).rows.map(r => r.action)
    expect(actions.sort()).toEqual(['people.career.added', 'people.career.changed', 'people.career.removed'])
  })

  it('refuses an empty period, a reversed or future one and an unknown market', async () => {
    at('2026-12-18'); await t.client.login(ids.hr)
    const base = { from: '2025-01-01', to: '2025-02-01', job_title: 'Test', team_name: '', market: '', note: '' }
    for (const bad of [{ ...base, job_title: '  ' }, { ...base, to: '2024-12-01' }, { ...base, to: '2026-12-19' }, { ...base, market: 'VN' }, { ...base, from: 'x' }]) {
      expect((await t.client.post(url(), bad)).status, JSON.stringify(bad)).toBe(400)
    }
  })

  it('the person, the Leaders of both Teams, HR and CEO read it; others do not, and only HR/CEO edit', async () => {
    const lead = await makeUser(t.db, { username: 'thai.lead', groups: ['People Leader'] })
    await makeLeader(t.db, thai, await makeEmployee(t.db, { code: 'MRE701', userId: lead, rank: 'leader', teamId: thai }))
    const mate = await makeUser(t.db, { username: 'mate.demo2', groups: ['People Staff'] })
    await makeEmployee(t.db, { code: 'MRE703', userId: mate, teamId: home })
    const entry = { from: null, to: null, job_title: 'Test', team_name: '', market: '', note: '' }
    const made = (await t.client.post(url(), entry)).json.periods.find((p: any) => p.source === 'manual').uuid
    await t.client.login(lead)
    expect((await t.client.get(url())).status).toBe(403)
    await t.client.login(ids.hr)
    expect((await t.client.put(`/api/v1/people/employees/${uid}/extra-team/`, { team_uuid: thai, market: 'TH' })).status).toBe(200)
    for (const user of [ids.staff, ids.leader, lead]) {
      await t.client.login(user)
      const body = await log()
      expect([body.can_edit, body.job_titles]).toEqual([false, undefined])
      expect((await t.client.post(url(), entry)).status).toBe(403)
      expect((await t.client.patch(url(made), entry)).status).toBe(403)
      expect((await t.client.delete(url(made))).status).toBe(403)
      const seen = await t.client.get(user === ids.staff ? '/api/v1/people/employees/me/' : `/api/v1/people/employees/${uid}/`)
      expect(seen.json.can_view_career).toBe(true)
    }
    await t.client.login(mate)
    expect((await t.client.get(url())).status).toBe(403)
    expect((await t.client.get(`/api/v1/people/employees/${uid}/`)).json.can_view_career).toBe(false)
    await t.client.login(ids.ceo)
    expect((await log()).can_edit).toBe(true)
    // An entry belongs to one person: it cannot be edited through someone else's address.
    const other = (await t.db.query('SELECT uuid FROM people_domain_employee WHERE identity_user_id = $1', [mate])).rows[0].uuid
    expect((await t.client.delete(`/api/v1/people/employees/${other}/career/${made}/`)).status).toBe(404)
    await t.client.login(ids.staff)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [ids.staff])
    expect([401, 403]).toContain((await t.client.get(url())).status)
  })
})
