// ADR-0164 in Lịch sử and Bảng công: company days (công credit / paid leave / off), không phép, remote days and the
// carried leave balance. "Today" is Thursday 18/03/2027.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/attendance-clock'
const PHONE = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' }

describe('ADR-0164 in Chấm công', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as = (k: string) => t.client.login(uid[k])
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-18T03:05:00Z') }) })
  afterAll(() => { vi.useRealTimers() })

  const companyDay = (name: string, start: string, end: string, groups: string[], mode: string) => t.db.query(
    `INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, created_by_id) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7)`,
    [name, start, end, groups.includes('probation'), groups.includes('official'), mode, emp.hr])
  const request = (who: string, kind: string, start: string, end = start) => t.db.query(
    `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at, version, requester_id, requester_team_id,
       reviewer_id, end_period, start_period, assigned_approver_id, hr_follower_id, kind, late_minutes)
     VALUES (now(), now(), gen_random_uuid(), $1, $2, 'x', 'approved', '', now(), 1, $3, NULL, NULL, 'pm', 'am', NULL, NULL, $4, NULL)`, [start, end, emp[who], kind])
  const month = async (m = '2027-03', who?: string) => (await t.client.get(`${B}/my-month/?month=${m}${who ? `&employee=${emp[who]}` : ''}`)).json
  const dayOf = (r: any, d: string) => r.days.find((x: any) => x.date === d)
  const sheetRow = async (who: string, m = '2027-03') => { await as('hr'); return (await t.client.get(`${B}/sheet/?month=${m}`)).json.rows.find((r: any) => r.id === emp[who]) }

  beforeEach(async () => {
    t = await erpTestApp([register])
    const make = async (k: string, code: string, o: { groups: string[]; status?: string }) => {
      uid[k] = await makeUser(t.db, { username: k, groups: o.groups })
      emp[k] = await makeEmployee(t.db, { code, userId: uid[k], name: k, status: o.status })
    }
    await make('hr', 'MRE054', { groups: ['People HR'] })
    await make('anna', 'MRE020', { groups: ['People Staff'] })
    await make('tam', 'MRE040', { groups: ['People Staff'], status: 'probation' })
    await companyDay('Team building', '2027-03-10', '2027-03-10', ['official'], '1')
    await companyDay('Ngày thành lập', '2027-03-13', '2027-03-14', ['probation', 'official'], '1.5')
    await companyDay('Nghỉ phép toàn công ty', '2027-03-26', '2027-03-26', ['official'], 'leave')
  })

  it('Lịch sử: a company day with công is a holiday with its credit; the group left out is off, never không phép', async () => {
    await as('anna')
    const a = await month()
    expect(dayOf(a, '2027-03-13')).toMatchObject({ status: 'holiday', holiday: 'Ngày thành lập', holiday_credit: 1.5, absent_np: false })
    expect(dayOf(a, '2027-03-14')).toMatchObject({ status: 'none', holiday: null, holiday_credit: null }) // Sunday in the span: nothing
    expect(dayOf(a, '2027-03-10')).toMatchObject({ status: 'holiday', holiday: 'Team building', holiday_credit: 1 })
    expect(dayOf(a, '2027-03-26')).toMatchObject({ status: 'leave', holiday: 'Nghỉ phép toàn công ty', leave: { days: 1, pending: false } })
    // 27 working days in March 2027, two of them company days with công
    expect(a.summary.scheduled).toBe(25)
    await as('tam')
    const p = await month()
    expect(dayOf(p, '2027-03-13')).toMatchObject({ status: 'holiday', holiday_credit: 1.5 })
    expect(dayOf(p, '2027-03-10')).toMatchObject({ status: 'none', holiday: 'Team building', holiday_credit: null, company: 'off', absent_np: false })
    expect(dayOf(p, '2027-03-26')).toMatchObject({ status: 'future', leave: null, company: 'off' })
  })

  it('Lịch sử counts không phép exactly like Bảng công, HR edits and typed totals included', async () => {
    await as('anna')
    let a = await month()
    // 1–17/03 without Sundays (7, 14) and the two company days (10, 13): 13 working days with no punch
    expect(dayOf(a, '2027-03-05')).toMatchObject({ status: 'none', absent_np: true })
    expect(dayOf(a, '2027-03-18').absent_np).toBe(false) // today is not over
    expect(a.summary).toMatchObject({ np: 0, off_np: 13 })
    const row = await sheetRow('anna')
    expect(Object.values(row.cells).filter((c: any) => c.mark === 'KP')).toHaveLength(13)
    expect((await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: '2027-03-05', mark: 'mk', note: 'HR xác nhận có đi làm' })).status).toBe(200)
    await as('anna')
    a = await month()
    expect(dayOf(a, '2027-03-05').absent_np).toBe(false)
    expect(a.summary).toMatchObject({ np: 1, off_np: 12 })
    await as('hr')
    expect((await t.client.put(`${B}/sheet/total/`, { employee: emp.anna, month: '2027-03', field: 'off_np', value: 2, auto: 12 })).status).toBe(200)
    await as('anna')
    expect((await month()).summary).toMatchObject({ np: 1, off_np: 2 })
  })

  it('Bảng công: L carries the credit, "Trừ ngày phép" is P for official people, the group left out has no mark', async () => {
    const a = await sheetRow('anna')
    expect(a.cells['2027-03-13']).toMatchObject({ mark: 'L', credit: 1.5 })
    expect(a.cells['2027-03-10']).toMatchObject({ mark: 'L' })
    expect(a.cells['2027-03-10'].credit).toBeUndefined()
    expect(a.cells['2027-03-14']).toBeUndefined()
    expect(a.cells['2027-03-26']).toMatchObject({ mark: 'P' })
    const p = await sheetRow('tam')
    expect(p.cells['2027-03-13']).toMatchObject({ mark: 'L', credit: 1.5 })
    expect(p.cells['2027-03-10']).toMatchObject({ mark: '', away: true })
    expect(p.cells['2027-03-26']).toBeUndefined()
    expect(p.cells['2027-03-05']).toMatchObject({ mark: 'KP' })
    expect((await t.client.get(`${B}/sheet/?month=2027-03`)).json.standard).toBe(25)
  })

  it('a leave request over a company day with công does not use leave for that day', async () => {
    await request('anna', 'leave', '2027-03-12', '2027-03-15') // Fri, Sat (company day), Sun, Mon
    await as('anna')
    const a = await month()
    expect(a.summary.leave).toBe(3) // 12, 15 and the company leave day 26
    expect(dayOf(a, '2027-03-13')).toMatchObject({ status: 'holiday', leave: null })
  })

  it('phép cộng dồn: March opens with what January and February left; days beyond the balance are unpaid', async () => {
    await as('anna')
    let a = await month()
    expect(a.summary).toMatchObject({ leave: 1, leave_quota: 3, leave_left: 2, leave_over: 0, leave_earned: 3, leave_used: 1 })
    // January: 3 days asked, 1 paid. February: HR wrote P on a day.
    await request('anna', 'leave', '2027-01-04', '2027-01-06')
    await t.db.query(`INSERT INTO clock_domain_sheetcell (employee_id, date, mark, note, by_id, updated_at, source) VALUES ($1, '2027-02-10', 'P', 'HR', $2, now(), 'hr')`, [emp.anna, emp.hr])
    a = await month()
    expect(a.summary).toMatchObject({ leave_quota: 1, leave_left: 0, leave_over: 0, leave_earned: 3, leave_used: 3 })
    expect((await month('2027-01')).summary).toMatchObject({ leave: 3, leave_quota: 1, leave_left: 0, leave_over: 2, leave_earned: 1, leave_used: 1 })
    expect((await month('2027-02')).summary).toMatchObject({ leave_quota: 1, leave_left: 0, leave_earned: 2, leave_used: 2 })
    expect((await month('2026-12')).summary).toMatchObject({ leave_quota: 1, leave_left: 1 })
    const row = await sheetRow('anna')
    expect(row.cells['2027-03-26']).toMatchObject({ mark: 'P' })
    // probation: no paid leave; made official on 02/03/2027: earns from March
    await as('tam')
    expect((await month()).summary).toMatchObject({ leave_quota: 0, leave_left: 0, leave_earned: 0 })
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [emp.tam])
    await t.db.query(`INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id)
      VALUES (gen_random_uuid(), 'probation', 'official', 'x', '2027-03-02T02:00:00Z', $1, $2)`, [uid.hr, emp.tam])
    expect((await month()).summary).toMatchObject({ leave_quota: 1, leave_earned: 1, leave_used: 1, leave_left: 0 }) // the company leave day 26
  })

  it('an approved leave day on which the person came to work uses no paid leave, in that month or the next ones', async () => {
    await as('hr')
    expect((await t.client.put(`${B}/config/`, { ip_prefixes: '127.0.0.1' })).status).toBe(200)
    await request('anna', 'leave', '2027-01-11')
    for (const [type, at] of [['in', '2027-01-11T07:55:00+07:00'], ['out', '2027-01-11T17:31:00+07:00']] as const) {
      vi.setSystemTime(new Date(at)); await as('anna')
      expect((await t.client.post(`${B}/punch/`, { type }, PHONE)).status).toBe(201)
    }
    vi.setSystemTime(new Date('2027-03-18T03:05:00Z'))
    expect((await sheetRow('anna', '2027-01')).cells['2027-01-11']).toMatchObject({ mark: 'x' })
    await as('anna')
    expect((await month('2027-01')).summary).toMatchObject({ workdays: 1, leave_left: 1, leave_used: 0, leave_over: 0 })
    expect((await month('2027-02')).summary).toMatchObject({ leave_quota: 2, leave_left: 2, leave_used: 0 })
    expect((await month('2027-03')).summary).toMatchObject({ leave_quota: 3, leave_left: 2, leave_used: 1 }) // the company leave day 26
  })

  it('each month opens with exactly what Bảng công left the month before', async () => {
    await t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, reviewed_at, version, requester_id, end_period, start_period, kind)
      VALUES (now(), now(), gen_random_uuid(), '2027-01-11', '2027-01-11', 'x', 'approved', '', now(), 1, $1, 'am', 'am', 'leave')`, [emp.anna])
    await request('anna', 'leave', '2027-02-09', '2027-02-10') // 1.5 left: the first day is paid, the second has only half a day left
    const feb = (await sheetRow('anna', '2027-02')).cells
    expect([feb['2027-02-09']?.mark, feb['2027-02-10']?.mark]).toEqual(['P', ''])
    await as('anna')
    const s = []
    for (const m of ['2027-01', '2027-02', '2027-03']) s.push((await month(m)).summary)
    expect(s.map(x => [x.leave_quota, x.leave_left])).toEqual([[1, 0.5], [1.5, 0.5], [1.5, 0.5]])
    expect((await month('2028-01')).summary).toMatchObject({ leave_quota: 1, leave_used: 0 }) // a new year starts again
  })

  it('a confirmed remote day: the phone punch needs no office wifi and the day is marked Remote', async () => {
    await as('hr')
    expect((await t.client.put(`${B}/config/`, { ip_prefixes: '10.9.9.9' })).status).toBe(200)
    await as('anna')
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)).status).toBe(403)
    expect((await t.client.get(`${B}/status/`)).json.employee.work_mode).toBe('office')
    await request('anna', 'remote', '2027-03-18')
    await request('tam', 'remote', '2027-03-19')
    expect((await t.client.get(`${B}/status/`)).json.employee.work_mode).toBe('remote')
    const inn = await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)
    expect(inn.status).toBe(201)
    expect(inn.json.event.work_mode).toBe('remote')
    const a = await month()
    expect(dayOf(a, '2027-03-18')).toMatchObject({ remote: true, status: 'working' })
    expect(dayOf(a, '2027-03-17').remote).toBe(false)
    await as('hr') // Hôm nay of HR shows who is remote today
    const people = (await t.client.get(`${B}/today/`)).json.people
    expect(people.find((p: any) => p.employee_code === 'MRE020').work_mode).toBe('remote')
    expect(people.find((p: any) => p.employee_code === 'MRE040').work_mode).toBe('office')
    await as('tam') // remote tomorrow, not today
    expect((await t.client.post(`${B}/punch/`, { type: 'in' }, PHONE)).status).toBe(403)
  })
  it('a company day for named people: only they get the công or the leave day, the others work as usual', async () => {
    const named = (name: string, date: string, mode: string) => t.db.query(
      `INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, created_by_id, people) VALUES (gen_random_uuid(), $1, $2, $2, false, false, $3, $4, $5)`,
      [name, date, mode, emp.hr, [emp.anna]])
    await named('Nghỉ bù', '2027-03-09', '1.5'); await named('Nghỉ phép', '2027-02-09', 'leave')
    await as('anna')
    const a = await month()
    expect(dayOf(a, '2027-03-09')).toMatchObject({ status: 'holiday', holiday: 'Nghỉ bù', holiday_credit: 1.5, absent_np: false })
    expect(a.summary.scheduled).toBe(24) // one working day less than the others
    expect(a.summary).toMatchObject({ leave_earned: 3, leave_used: 2, leave_left: 1 }) // 09/02 by name and 26/03 by group
    await as('tam')
    const p = await month()
    expect(dayOf(p, '2027-03-09')).toMatchObject({ status: 'none', holiday: null, company: null, absent_np: true })
    expect(p.summary.scheduled).toBe(25)
    expect((await sheetRow('anna')).cells['2027-03-09']).toMatchObject({ mark: 'L', credit: 1.5 })
    expect((await sheetRow('tam')).cells['2027-03-09']).toMatchObject({ mark: 'KP' })
    expect((await t.client.get(`${B}/sheet/?month=2027-03`)).json.standard).toBe(25)
  })
  it('remote for half a day: that half needs no office wifi, the other half does; lunch belongs to both', async () => {
    const at = (hhmm: string) => vi.setSystemTime(new Date(`2027-03-18T${hhmm}:00+07:00`))
    const half = async (who: string, part: string) => {
      await request(who, 'remote', '2027-03-18')
      await t.db.query("UPDATE leave_domain_leaverequest SET start_period = $2, end_period = $2 WHERE requester_id = $1 AND kind = 'remote'", [emp[who], part])
    }
    const punch = async (who: string, type: string) => { await as(who); return (await t.client.post(`${B}/punch/`, { type }, PHONE)).status }
    try {
      await as('hr')
      expect((await t.client.put(`${B}/config/`, { ip_prefixes: '10.9.9.9' })).status).toBe(200)
      await half('anna', 'am'); await half('tam', 'pm')
      await as('tam')
      expect((await t.client.get(`${B}/status/`)).json).toMatchObject({ employee: { work_mode: 'office', remote_half: 'pm' }, wifi: { required: true, ok: false } })
      expect(await punch('tam', 'in')).toBe(403)
      expect(await punch('anna', 'in')).toBe(201)
      expect((await t.client.get(`${B}/status/`)).json.employee).toMatchObject({ work_mode: 'remote', remote_half: 'am' })
      at('11:59'); expect(await punch('tam', 'in')).toBe(403)
      at('12:00'); expect(await punch('tam', 'in')).toBe(201)
      at('13:29'); expect(await punch('anna', 'out')).toBe(201)
      at('13:30'); expect(await punch('anna', 'out')).toBe(403)
      at('17:31'); expect(await punch('tam', 'out')).toBe(201)
      await as('anna')
      expect(dayOf(await month(), '2027-03-18')).toMatchObject({ remote: true, remote_half: 'am', leave: null })
      await as('hr')
      const people = (await t.client.get(`${B}/today/`)).json.people, who = (c: string) => people.find((p: any) => p.employee_code === c)
      expect(who('MRE020')).toMatchObject({ remote_half: 'am' }); expect(who('MRE040')).toMatchObject({ remote_half: 'pm' })
      expect(who('MRE054')).toMatchObject({ work_mode: 'office', remote_half: null })
    } finally { at('10:05') }
  })
})
