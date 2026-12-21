// ADR-0164: Ngày nghỉ chung. HR / CEO set a span of days, the groups it covers (Thử việc / Chính thức) and how it counts
// (1, 1.5 or 2 công, or a day of paid leave).
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { type CompanyDay, companyEffect } from './company_days.js'
import { register } from './urls.js'

const U = '/api/v1/leave/company-days/'
const day = (o: Partial<CompanyDay> = {}): CompanyDay =>
  ({ uuid: 'x', name: 'Ngày thành lập', start_date: '2027-03-12', end_date: '2027-03-15', for_probation: true, for_official: true, mode: '1.5', people: [], ...o })

describe('companyEffect', () => {
  it('credits the ticked groups with the chosen công', () => {
    expect(companyEffect([day()], '2027-03-12', 5, 'official')).toEqual({ name: 'Ngày thành lập', kind: 'credit', credit: 1.5 })
    expect(companyEffect([day({ mode: '2' })], '2027-03-15', 1, 'probation')).toEqual({ name: 'Ngày thành lập', kind: 'credit', credit: 2 })
    expect(companyEffect([day({ mode: '1' })], '2027-03-13', 6, 'official')).toMatchObject({ kind: 'credit', credit: 1 })
    expect(companyEffect([day({ mode: '0.5' })], '2027-03-12', 5, 'official')).toMatchObject({ kind: 'credit', credit: 0.5 })
  })

  it('a group left out is off without công; Sunday and days outside the span are untouched', () => {
    expect(companyEffect([day({ for_probation: false })], '2027-03-12', 5, 'probation')).toEqual({ name: 'Ngày thành lập', kind: 'off' })
    expect(companyEffect([day()], '2027-03-14', 0, 'official')).toBeNull()
    expect(companyEffect([day()], '2027-03-16', 2, 'official')).toBeNull()
    expect(companyEffect([], '2027-03-12', 5, 'official')).toBeNull()
  })

  it('"Trừ ngày phép" is a leave day for official people in the group, off for the others', () => {
    const d = day({ mode: 'leave' })
    expect(companyEffect([d], '2027-03-12', 5, 'official')).toEqual({ name: 'Ngày thành lập', kind: 'leave' })
    expect(companyEffect([d], '2027-03-12', 5, 'probation')).toEqual({ name: 'Ngày thành lập', kind: 'off' })
    expect(companyEffect([day({ mode: 'leave', for_official: false })], '2027-03-12', 5, 'official')).toMatchObject({ kind: 'off' })
  })
})

describe('companyEffect for named people (user, 18/12/2026)', () => {
  const only = (o: Partial<CompanyDay> = {}) => day({ for_probation: false, for_official: false, people: ['a', 'b'], ...o })

  it('a day for named people only covers them and leaves everyone else on a normal working day', () => {
    expect(companyEffect([only()], '2027-03-12', 5, 'official', 'a')).toEqual({ name: 'Ngày thành lập', kind: 'credit', credit: 1.5 })
    expect(companyEffect([only()], '2027-03-12', 5, 'probation', 'b')).toMatchObject({ kind: 'credit' })
    expect(companyEffect([only()], '2027-03-12', 5, 'official', 'c')).toBeNull()
    expect(companyEffect([only()], '2027-03-14', 0, 'official', 'a')).toBeNull()
    expect(companyEffect([only({ mode: 'leave' })], '2027-03-12', 5, 'official', 'a')).toMatchObject({ kind: 'leave' })
    expect(companyEffect([only({ mode: 'leave' })], '2027-03-12', 5, 'probation', 'a')).toMatchObject({ kind: 'off' })
  })

  it('a group plus named people covers both; the rest of the other group is off without công', () => {
    const d = day({ for_probation: false, people: ['a'] })
    expect(companyEffect([d], '2027-03-12', 5, 'probation', 'a')).toMatchObject({ kind: 'credit' })
    expect(companyEffect([d], '2027-03-12', 5, 'official', 'z')).toMatchObject({ kind: 'credit' })
    expect(companyEffect([d], '2027-03-12', 5, 'probation', 'z')).toMatchObject({ kind: 'off' })
  })

  it('on the same date the day naming the person wins over the day of their group', () => {
    const both = [day({ mode: '1' }), only({ name: 'Trực lễ', mode: '2' })]
    expect(companyEffect(both, '2027-03-12', 5, 'official', 'a')).toEqual({ name: 'Trực lễ', kind: 'credit', credit: 2 })
    expect(companyEffect(both, '2027-03-12', 5, 'official', 'c')).toMatchObject({ kind: 'credit', credit: 1 })
  })
})

describe('company-days API', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const body = { name: 'Giỗ Tổ Hùng Vương', start: '2027-04-16', end: '2027-04-16', groups: ['probation', 'official'], mode: '1' }

  beforeEach(async () => {
    t = await erpTestApp([register])
    uid.hr = await makeUser(t.db, { username: 'hr', groups: ['People HR'], perms: ['leave_domain.manage_company_days'] })
    uid.staff = await makeUser(t.db, { username: 'staff', groups: ['People Staff'] })
    uid.nobody = await makeUser(t.db, { username: 'nobody', perms: ['leave_domain.manage_company_days'] })
    emp.hr = await makeEmployee(t.db, { code: 'MRE054', userId: uid.hr })
    emp.staff = await makeEmployee(t.db, { code: 'MRE020', userId: uid.staff, name: 'Anna' })
    emp.gone = await makeEmployee(t.db, { code: 'MRE099', userId: uid.nobody, status: 'terminated' })
  })

  it('HR adds, lists and removes a day; each change is audited', async () => {
    await t.client.login(uid.hr)
    const made = await t.client.post(U, body)
    expect(made.status).toBe(201)
    await t.client.post(U, { name: '30/4 và 1/5', start: '2027-04-30', end: '2027-05-01', groups: ['official'], mode: 'leave' })
    const list = (await t.client.get(U)).json.items
    expect(list.map((d: any) => [d.name, d.start, d.end, d.groups, d.mode])).toEqual([
      ['Giỗ Tổ Hùng Vương', '2027-04-16', '2027-04-16', ['probation', 'official'], '1'],
      ['30/4 và 1/5', '2027-04-30', '2027-05-01', ['official'], 'leave'],
    ])
    expect((await t.client.delete(`${U}${list[0].uuid}/`)).status).toBe(200)
    expect((await t.client.get(U)).json.items.map((d: any) => d.name)).toEqual(['30/4 và 1/5'])
    expect((await t.client.delete(`${U}${list[0].uuid}/`)).status).toBe(404)
    const actions = (await t.db.query<{ action: string }>("SELECT action FROM people_domain_auditevent WHERE action LIKE 'leave.company_day.%' ORDER BY created_at")).rows.map(r => r.action)
    expect(actions).toEqual(['leave.company_day.created', 'leave.company_day.created', 'leave.company_day.deleted'])
  })

  it('without the capability, or with an account that no longer works here, nothing is read or changed', async () => {
    await t.client.login(uid.staff)
    expect((await t.client.get(U)).status).toBe(403)
    expect((await t.client.post(U, body)).status).toBe(403)
    expect((await t.client.delete(`${U}00000000-0000-4000-8000-000000000001/`)).status).toBe(403)
    await t.client.login(uid.nobody)
    expect((await t.client.post(U, body)).status).toBe(403)
    expect((await t.db.query('SELECT 1 FROM leave_domain_companyday')).rows).toHaveLength(0)
  })

  it('refuses a bad day: no name, no group, unknown mode, end before start, more than 31 days, overlap', async () => {
    await t.client.login(uid.hr)
    for (const bad of [{ name: ' ' }, { groups: [] }, { groups: ['ceo'] }, { mode: 'x' }, { end: '2027-04-15' }, { end: '2027-05-20' }, { start: 'x' }]) {
      expect((await t.client.post(U, { ...body, ...bad })).status, JSON.stringify(bad)).toBe(400)
    }
    expect((await t.client.post(U, body)).status).toBe(201)
    const again = await t.client.post(U, { ...body, name: 'Khác', start: '2027-04-15', end: '2027-04-17' })
    expect(again.status).toBe(400)
    expect(JSON.stringify(again.json)).toContain('Giỗ Tổ Hùng Vương')
  })
  it('HR can name people, with or without a group; the list offers everyone working here', async () => {
    await t.client.login(uid.hr)
    const made = await t.client.post(U, { ...body, groups: [], people: [emp.staff, emp.staff] })
    expect(made.status).toBe(201)
    expect(made.json).toMatchObject({ groups: [], people: [{ uuid: emp.staff, code: 'MRE020', name: 'Anna' }] })
    const got = (await t.client.get(U)).json
    expect(got.items[0].people.map((p: any) => p.code)).toEqual(['MRE020'])
    expect(got.people.map((p: any) => p.code)).toEqual(['MRE020', 'MRE054'])
    // a day of the groups on the same date is fine; the same person twice is not
    expect((await t.client.post(U, { ...body, name: 'Cả công ty' })).status).toBe(201)
    expect((await t.client.post(U, { ...body, groups: [], people: [emp.hr] })).status).toBe(201)
    const again = await t.client.post(U, { ...body, name: 'Khác', groups: [], people: [emp.staff] })
    expect(again.status).toBe(400)
    expect(JSON.stringify(again.json)).toContain('Giỗ Tổ Hùng Vương')
  })

  it('refuses someone who left, an unknown person, a malformed list and nobody at all', async () => {
    await t.client.login(uid.hr)
    for (const people of [[emp.gone], ['00000000-0000-4000-8000-000000000001'], ['x'], [7], 'x', []]) {
      expect((await t.client.post(U, { ...body, groups: [], people })).status, JSON.stringify(people)).toBe(400)
    }
    expect((await t.db.query('SELECT 1 FROM leave_domain_companyday')).rows).toHaveLength(0)
  })

  it('HR edits a day in place: every field changes, its own dates do not clash, the edit is audited', async () => {
    await t.client.login(uid.hr)
    const { uuid } = (await t.client.post(U, body)).json
    const next = { name: 'Giỗ Tổ', start: '2027-04-15', end: '2027-04-17', groups: ['official'], mode: 'leave', people: [emp.staff] }
    const saved = await t.client.put(`${U}${uuid}/`, next)
    expect(saved.status).toBe(200)
    expect(saved.json).toMatchObject({ uuid, ...next, people: [{ code: 'MRE020' }] })
    const items = (await t.client.get(U)).json.items
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ uuid, name: 'Giỗ Tổ', start: '2027-04-15', end: '2027-04-17', groups: ['official'], mode: 'leave' })
    const log = (await t.db.query<{ changes: any }>("SELECT changes FROM people_domain_auditevent WHERE action = 'leave.company_day.updated'")).rows
    expect(log).toHaveLength(1)
    expect(log[0].changes).toMatchObject({ before: { name: 'Giỗ Tổ Hùng Vương', mode: '1', people: [] }, after: { name: 'Giỗ Tổ', mode: 'leave', people: [emp.staff] } })
  })

  it('an edit is checked like a new day, and a refused edit changes nothing', async () => {
    await t.client.login(uid.hr)
    const { uuid } = (await t.client.post(U, body)).json
    await t.client.post(U, { ...body, name: '30/4', start: '2027-04-30', end: '2027-04-30' })
    for (const bad of [{ name: ' ' }, { groups: [] }, { mode: 'x' }, { end: '2027-04-15' }, { end: '2027-05-20' }, { groups: [], people: [emp.gone] }]) {
      expect((await t.client.put(`${U}${uuid}/`, { ...body, ...bad })).status, JSON.stringify(bad)).toBe(400)
    }
    const clash = await t.client.put(`${U}${uuid}/`, { ...body, end: '2027-04-30' })
    expect(clash.status).toBe(400)
    expect(JSON.stringify(clash.json)).toContain('30/4')
    expect((await t.client.get(U)).json.items[0]).toMatchObject({ name: body.name, start: body.start, end: body.end })
    expect((await t.client.put(`${U}00000000-0000-4000-8000-000000000001/`, body)).status).toBe(404)
    expect((await t.client.put(`${U}x/`, body)).status).toBe(404)
  })

  it('someone named on the day who has left since stays on it when the day is edited', async () => {
    await t.client.login(uid.hr)
    const { uuid } = (await t.client.post(U, { ...body, groups: [], people: [emp.staff] })).json
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.staff])
    expect((await t.client.put(`${U}${uuid}/`, { ...body, groups: [], mode: '2', people: [emp.staff] })).status).toBe(200)
    expect((await t.client.put(`${U}${uuid}/`, { ...body, groups: [], people: [emp.staff, emp.gone] })).status).toBe(400)
  })

  it('nobody without the capability, or who no longer works here, edits a day', async () => {
    await t.client.login(uid.hr)
    const { uuid } = (await t.client.post(U, body)).json
    for (const who of [uid.staff, uid.nobody]) {
      await t.client.login(who)
      expect((await t.client.put(`${U}${uuid}/`, { ...body, name: 'X' })).status).toBe(403)
    }
    expect((await t.db.query<{ name: string }>('SELECT name FROM leave_domain_companyday')).rows).toEqual([{ name: body.name }])
  })

  it('HR types any công up to 10 with one decimal; it is stored in one form', async () => {
    await t.client.login(uid.hr)
    const { uuid } = (await t.client.post(U, body)).json
    for (const [typed, kept] of [['3', '3'], ['0.5', '0.5'], ['2.50', '2.5'], ['1,5', '1.5'], [' 10 ', '10'], [1.5, '1.5'], ['leave', 'leave']]) {
      const saved = await t.client.put(`${U}${uuid}/`, { ...body, mode: typed })
      expect([saved.status, saved.json.mode], String(typed)).toEqual([200, kept])
    }
    for (const mode of ['', '0', '0.00', '-1', '10.01', '11', '1.25', '1e1', 'NaN', 'Infinity', '0x2', '1.', null, true, ['2'], {}]) {
      expect((await t.client.put(`${U}${uuid}/`, { ...body, mode })).status, JSON.stringify(mode)).toBe(400)
      expect((await t.client.post(U, { ...body, start: '2027-05-04', end: '2027-05-04', mode })).status, JSON.stringify(mode)).toBe(400)
    }
    expect((await t.client.get(U)).json.items.map((d: any) => d.mode)).toEqual(['leave'])
    await expect(t.db.query("UPDATE leave_domain_companyday SET mode = '11'")).rejects.toThrow()
  })
})
