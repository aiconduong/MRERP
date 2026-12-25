// Bảng công: the Administrator sets the Vào / Ra of a day; the clock's own record stays and can come back.
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/attendance-clock', D = '2026-11-03' // a Tuesday
describe('Admin sửa giờ vào/ra', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  beforeEach(async () => {
    t = await erpTestApp([register])
    const team = await makeTeam(t.db, { code: 'TA', name: 'Đội mẫu' })
    const make = async (key: string, code: string, o: { rank?: string; groups?: string[]; superuser?: boolean; status?: string } = {}) => {
      uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
      emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, name: key, status: o.status, teamId: key === 'anna' || key === 'lead' ? team : null })
    }
    await make('ceo', 'MRE001', { rank: 'ceo', groups: ['People CEO'] }); await make('hr', 'MRE054', { groups: ['People HR'] })
    await make('lead', 'MRE010', { groups: ['People Leader'] }); await make('anna', 'MRE020'); await make('admin', 'MRE090', { superuser: true })
    await make('gone', 'MRE040', { status: 'terminated' }); await makeLeader(t.db, team, emp.lead)
    const batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'mau.xlsx', 'mau', '2026-11-01', '{}', '{}', '{}', now(), 0, $1) RETURNING uuid`, [uid.hr])).rows[0].uuid
    await t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2, 1, $3, $4)`, [D, JSON.stringify({ punches: ['08:47:00', '17:40:00'], workdays: '0.9', hr_daily_mark: 'm' }), batch, emp.anna])
  })
  const as = (k: string) => t.client.login(uid[k])
  const put = (body: Record<string, unknown>) => t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: D, mark: null, note: 'Máy lỗi, đã xác nhận', ...body })
  const cell = async (date = D) => (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((r: any) => r.code === 'MRE020').cells[date]
  const good = { in: '08:00', out: '17:40' }

  it('only the Administrator: nobody else is offered it or may send it', async () => {
    for (const k of ['ceo', 'hr', 'lead', 'anna']) {
      await as(k)
      expect((await t.client.get(`${B}/sheet/?month=2026-11`)).json).not.toHaveProperty('can_edit_times')
      expect((await put({ times: good })).status).toBe(403)
      expect((await put({ times: null })).status).toBe(403)
    }
    expect((await t.db.query('SELECT 1 FROM clock_domain_sheettime')).rows).toHaveLength(0)
    await as('admin')
    expect((await t.client.get(`${B}/sheet/?month=2026-11`)).json).toMatchObject({ can_edit_times: true, shift: { early_before: 1050, am_end: 720 } })
    expect((await put({ employee: emp.admin, times: good })).status).toBe(403) // not one's own
    expect((await put({ employee: emp.gone, times: good })).status).toBe(404)
  })

  it('refuses wrong times, no reason, a day to come', async () => {
    await as('admin')
    for (const bad of [{ times: { in: '8h', out: '' } }, { times: { in: '25:00', out: '' } }, { times: { in: '17:00', out: '08:00' } }, { times: 'x' }, { times: good, note: 'a' }, { times: good, mark: 'zz' }, { times: good, date: '2099-01-05' }])
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400)
    expect(await cell()).toMatchObject({ mark: 'm', check_in: '08:47' })
  })

  it('new times give the mark, the late count and Lịch sử; "Về giờ máy" brings everything back', async () => {
    await as('hr')
    await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: D, mark: 'x/2', note: 'HR đã xem' })
    await as('admin')
    expect((await put({ times: good })).status).toBe(200)
    expect(await cell()).toMatchObject({ mark: 'x', check_in: '08:00', check_out: '17:40', edited: true, note: 'Máy lỗi, đã xác nhận', punched: { in: '08:47', out: '17:40' } })
    expect((await put({ times: { in: '09:00', out: '17:40' } })).status).toBe(200)
    expect(await cell()).toMatchObject({ mark: 'mk', check_in: '09:00', punched: { in: '08:47', out: '17:40' } })
    await as('anna')
    const me = (await t.client.get(`${B}/my-month/?month=2026-11`)).json
    expect(me.days.find((d: any) => d.date === D)).toMatchObject({ check_in: '09:00', check_out: '17:40', status: 'late' })
    expect(me.summary).toMatchObject({ late: 1, workdays: 1 })
    await as('admin')
    expect((await put({ times: { in: '08:00', out: '' }, mark: 'x' })).status).toBe(200) // a mark picked by hand wins
    expect(await cell()).toMatchObject({ mark: 'x', check_out: null })
    expect((await put({ times: null, note: '' })).status).toBe(200)
    const back = await cell()
    expect(back).toMatchObject({ mark: 'x/2', note: 'HR đã xem', check_in: '08:47' })
    expect(back).not.toHaveProperty('punched')
    expect((await t.client.get(`${B}/sheet/log/?month=2026-11`)).json.filter((x: any) => x.kind === 'time').map((x: any) => [x.from, x.to])).toEqual([
      ['08:00 – thiếu', null], ['09:00 – 17:40', '08:00 – thiếu'], ['08:00 – 17:40', '09:00 – 17:40'], ['08:47 – 17:40', '08:00 – 17:40']])
  })

  it('only the Administrator sees that the Administrator changed something', async () => {
    const sheet = async () => (await t.client.get(`${B}/sheet/?month=2026-11`)).json.rows.find((r: any) => r.code === 'MRE020')
    const log = async () => (await t.client.get(`${B}/sheet/log/?month=2026-11`)).json
    const total = (field: string, value: number) => t.client.put(`${B}/sheet/total/`, { employee: emp.anna, month: '2026-11', field, value, auto: 0 })
    await as('hr')
    expect((await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: '2026-11-05', mark: 'x', note: 'HR xác nhận' })).status).toBe(200)
    expect((await total('off', 1)).status).toBe(200)
    await as('admin')
    expect((await put({ times: good })).status).toBe(200)
    expect((await put({ date: '2026-11-06', times: { in: '', out: '' } })).status).toBe(200)
    expect((await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: '2026-11-04', mark: 'P', note: 'Admin cho phép' })).status).toBe(200)
    expect((await total('leave', 2)).status).toBe(200)
    expect((await sheet()).cells).toMatchObject({ [D]: { edited: true, punched: { in: '08:47' } }, '2026-11-04': { edited: true, note: 'Admin cho phép' } })
    expect(await sheet()).not.toHaveProperty('totals_plain')
    expect(await log()).toHaveLength(6)
    for (const k of ['ceo', 'hr', 'lead', 'anna']) {
      await as(k)
      const row = await sheet()
      expect(row.cells[D], k).toEqual({ mark: 'x', check_in: '08:00', check_out: '17:40' }) // the new times, nothing else
      expect(row.cells['2026-11-04'], k).toEqual({ mark: 'P', check_in: null, check_out: null })
      expect(row.cells['2026-11-06'], k).toBeUndefined()
      expect(row.cells['2026-11-05'], k).toMatchObject({ edited: true, note: 'HR xác nhận' }) // HR's own change still shows
      expect(row, k).toMatchObject({ totals_edit: { off: 1, leave: 2 }, totals_plain: ['leave'] })
    }
    await as('hr')
    expect((await log()).map((x: any) => x.by)).toEqual(['hr', 'hr'])
    await t.client.put(`${B}/sheet/cell/`, { employee: emp.anna, date: '2026-11-04', mark: 'x', note: 'HR sửa lại' })
    expect(JSON.stringify((await t.client.get(`${B}/audit/`)).json)).not.toMatch(/sheet_time|Admin cho phép/)
    // nothing is lost: the system's own record still holds every change
    expect((await t.db.query("SELECT 1 FROM clock_domain_audit WHERE action LIKE 'sheet%'")).rows).toHaveLength(7)
  })

  it('a day without any punch can be filled in', async () => {
    await as('admin')
    expect((await put({ date: '2026-11-04', times: { in: '07:58', out: '17:31' } })).status).toBe(200)
    expect(await cell('2026-11-04')).toMatchObject({ mark: 'x', check_in: '07:58', punched: { in: null, out: null } })
  })
})
