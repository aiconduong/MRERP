// ADR-0173: To do of Quản lý Task — small work of one person, ticked by them, read by their Leader.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { register as reports } from '../report_domain/urls.js'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { runTodoReminders } from './todos.js'
import { register, runTaskDeadlineReminders } from './urls.js'

const B = '/api/v1/taskboard/todos/', T = '/api/v1/taskboard/tasks/'
const THU = '2026-12-17', FRI = '2026-12-18', SAT = '2026-12-19' // 20 is a Sunday
const clock = (date: string, hhmm = '10:00') => vi.setSystemTime(new Date(`${date}T${hhmm}:00+07:00`))
function upload_body(name: string, data: Buffer) {
  const boundary = 'BoUnDaRytodotest'
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`), data, Buffer.from(`\r\n--${boundary}--\r\n`)])
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('To do (ADR-0173)', () => {
  let t: TestApp, media: string, last = ''
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; group?: string; status?: string; team?: string; superuser?: boolean } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: [o.group ?? 'People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: key, teamId: o.team ? team[o.team] : null })
  }
  const as = (key: string) => { last = key; return t.client.login(uid[key]) }
  const tickClock = async (date: string, hhmm?: string) => { clock(date, hhmm); await as(last) }
  const ok = (r: any) => { expect([200, 201], JSON.stringify(r.json)).toContain(r.status); return r.json }
  const list = async (who: string) => ok(await t.client.get(`${B}?person=${emp[who]}`))
  const add = async (who: string, title: string, due_date: string | null = FRI) => ok(await t.client.post(B, { person: emp[who], title, due_date }))
  const put = (id: string, body: object) => t.client.put(`${B}${id}/`, body)
  const titles = (l: any[]) => l.map(x => x.title)
  const inbox = async (key: string) => (await t.db.query<any>('SELECT title, body, target_type, target_uuid FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows

  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(FRI) })
  afterAll(() => { vi.useRealTimers() })
  afterEach(() => rmSync(media, { recursive: true, force: true }))
  beforeEach(async () => {
    clock(FRI)
    media = mkdtempSync(join(tmpdir(), 'todo-media-'))
    t = await erpTestApp([register, reports], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-11-01'")
    team.edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' }); team.thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái' }); team.trend = await makeTeam(t.db, { code: 'TREND', name: 'Trend' })
    await make('ceo', 'CEO01', { rank: 'ceo', group: 'People CEO' }); await make('hr', 'HR01', { group: 'People HR', team: 'thai' })
    await make('lead', 'LD01', { rank: 'leader', team: 'edu' }); await make('tlead', 'LD02', { rank: 'leader', team: 'thai' })
    await make('anna', 'STF01', { team: 'edu' }); await make('binh', 'STF02', { team: 'edu' }); await make('dan', 'STF03', { team: 'trend' })
    await make('left', 'STF04', { status: 'terminated', team: 'edu' }); await make('admin', 'MRE0', { superuser: true })
    await makeLeader(t.db, team.edu, emp.lead); await makeLeader(t.db, team.thai, emp.tlead)
    await t.db.query("UPDATE people_domain_employee SET created_at = '2026-10-01'")
  })

  it('added, ticked into the finished ones, and ticked back', async () => {
    await as('anna'); const x = await add('anna', '  Kiểm đơn  ')
    expect(x).toMatchObject({ title: 'Kiểm đơn', done: false, done_at: null, due_date: FRI, created_by: emp.anna, creator_name: 'anna', repeat: null })
    expect(ok(await put(x.id, { done: true }))).toMatchObject({ done: true, done_at: '2026-12-18T10:00:00+07:00' })
    let l = await list('anna'); expect(l.person).toMatchObject({ id: emp.anna, full_name: 'anna', username: 'STF01' }); expect([titles(l.open), titles(l.done)]).toEqual([[], ['Kiểm đơn']])
    ok(await put(x.id, { done: true })); expect((await list('anna')).done).toHaveLength(1)
    expect(ok(await put(x.id, { done: false }))).toMatchObject({ done: false, done_at: null })
    l = await list('anna'); expect([titles(l.open), titles(l.done)]).toEqual([['Kiểm đơn'], []])
  })

  it('finished work is newest first, for 30 days', async () => {
    await as('anna'); const ids = []; for (const n of ['A', 'B', 'C']) ids.push((await add('anna', n)).id)
    for (const [i, at] of [[0, '2026-12-17T09:00:00+07:00'], [1, '2026-12-18T08:00:00+07:00'], [2, '2026-11-10T08:00:00+07:00']] as const) { ok(await put(ids[i], { done: true })); await t.db.query('UPDATE taskboard_domain_task SET completed_at = $2 WHERE uuid = $1', [ids[i], at]) }
    expect(titles((await list('anna')).done)).toEqual(['B', 'A'])
  })

  it('renamed and moved to another day by who wrote it; nothing else gets through', async () => {
    await as('anna'); const x = await add('anna', 'Viết bài', null); expect(x.due_date).toBeNull()
    expect(ok(await put(x.id, { title: 'Viết 2 bài', due_date: SAT }))).toMatchObject({ title: 'Viết 2 bài', due_date: SAT, done: false })
    expect(ok(await put(x.id, { due_date: null })).due_date).toBeNull()
    for (const body of [{ title: ' ' }, { title: 'x'.repeat(301) }, { due_date: '2026-02-30' }, { due_date: '2026-12-18T10:00' }, { done: 'yes' }]) expect((await put(x.id, body)).status, JSON.stringify(body)).toBe(400)
    for (const body of [{ person: emp.anna, title: '' }, { person: 'x', title: 'a' }, { title: 'a' }]) expect((await t.client.post(B, body)).status, JSON.stringify(body)).toBe(400)
    expect((await t.client.get(`${B}?person=x`)).status).toBe(400)
    expect(titles((await list('anna')).open)).toEqual(['Viết 2 bài'])
  })

  it('only the worker and who leads them see the list', async () => {
    await as('anna'); const x = await add('anna', 'Kiểm đơn')
    await as('lead'); expect(titles((await list('anna')).open)).toEqual(['Kiểm đơn'])
    for (const who of ['binh', 'tlead', 'hr', 'ceo', 'admin', 'dan']) {
      await as(who); expect((await t.client.get(`${B}?person=${emp.anna}`)).status, who).toBe(403); expect((await t.client.post(B, { person: emp.anna, title: 'a' })).status, who).toBe(403)
      expect((await put(x.id, { done: true })).status, who).toBe(403)
    }
    await as('left'); expect((await t.client.get(`${B}?person=${emp.left}`)).status).toBe(403); expect((await t.client.get(`${B}team/`)).status).toBe(403)
    await as('lead'); expect((await t.client.get(`${B}?person=${emp.left}`)).status).toBe(403)
    // a Team without a Leader is read by the CEO
    await as('ceo'); expect((await list('dan')).open).toEqual([]); expect((await list('lead')).open).toEqual([])
  })

  it('a Leader gives work: the worker is told, ticks it, but does not rewrite it; the Leader cannot tick', async () => {
    await as('lead'); const x = await add('anna', 'Gửi số tuần'); expect(x).toMatchObject({ created_by: emp.lead, creator_name: 'lead' })
    expect(await inbox('anna')).toEqual([{ title: 'lead giao việc cho bạn', body: 'Gửi số tuần', target_type: 'taskboard_todo', target_uuid: x.id }])
    expect((await put(x.id, { done: true })).status).toBe(403)
    expect(ok(await put(x.id, { title: 'Gửi số tuần này' })).title).toBe('Gửi số tuần này')
    await as('anna')
    expect((await put(x.id, { title: 'Khác' })).status).toBe(403); expect((await put(x.id, { due_date: SAT })).status).toBe(403); expect((await t.client.delete(`${T}${x.id}/`)).status).toBe(403)
    ok(await put(x.id, { done: true })); expect(await inbox('lead'), 'a tick tells nobody').toEqual([])
    await as('lead'); expect(titles((await list('anna')).done)).toEqual(['Gửi số tuần này']); expect((await list('lead')).open).toEqual([])
    expect((await put(x.id, { title: 'Khác' })).status, 'finished work stays as it was').toBe(400)
  })

  it('the worker\'s own work is not for the Leader to change', async () => {
    await as('anna'); const x = await add('anna', 'Kiểm đơn')
    await as('lead'); expect((await put(x.id, { title: 'Khác' })).status).toBe(403); expect((await t.client.delete(`${T}${x.id}/`)).status).toBe(403); expect((await t.client.put(`${T}${x.id}/repeat/`, { repeat: null })).status).toBe(403)
    await as('anna'); ok(await t.client.delete(`${T}${x.id}/`)); expect((await list('anna')).open).toEqual([])
  })

  it('the Team at a glance: done, owed today and late, the reader first', async () => {
    await as('lead'); await add('lead', 'Họp'); await as('anna')
    const a = await add('anna', 'A'); await add('anna', 'B', THU); await add('anna', 'C', null); await add('anna', 'D', SAT); ok(await put(a.id, { done: true }))
    const old = await add('anna', 'E', THU); ok(await put(old.id, { done: true })); await t.db.query("UPDATE taskboard_domain_task SET completed_at = '2026-12-17T23:59:00+07:00' WHERE uuid = $1", [old.id])
    await as('lead'); const rows = ok(await t.client.get(`${B}team/`))
    expect(rows.map((r: any) => [r.person.full_name, r.done, r.total, r.late])).toEqual([['lead', 0, 1, 0], ['anna', 1, 3, 1], ['binh', 0, 0, 0]])
    await as('anna'); expect(ok(await t.client.get(`${B}team/`))).toEqual([]); await as('hr'); expect(ok(await t.client.get(`${B}team/`))).toEqual([])
    await as('ceo'); expect(ok(await t.client.get(`${B}team/`)).map((r: any) => r.person.full_name)).toEqual(['ceo', 'lead', 'tlead', 'dan'])
  })

  it('ADR-0192: on the board it is a task like any other', async () => {
    await as('lead'); const x = await add('anna', 'Nhỏ'); expect(titles(ok(await t.client.get(T)))).toEqual(['Nhỏ'])
    await as('anna'); const [row] = ok(await t.client.get(T)); expect(row).toMatchObject({ id: x.id, status: 'todo', is_assignee: true, assignees: [{ user_id: emp.anna }] })
    expect(ok(await t.client.put(`${T}${x.id}/`, { status: 'in_progress', priority: 'high' }))).toMatchObject({ status: 'in_progress', priority: 'high' })
    await as('lead'); ok(await t.client.post(`${T}${x.id}/assignees/`, { user_id: emp.binh }))
    await as('binh'); ok(await t.client.put(`${T}${x.id}/steps/`, { id: '11111111-1111-4111-8111-111111111111', title: 'Một' })); const m = upload_body('a.png', Buffer.from('abc')); ok(await t.client.request('POST', `${T}${x.id}/attachments/`, m.body, m.headers))
    for (const who of ['tlead', 'dan', 'hr']) { await as(who); expect(titles(ok(await t.client.get(T))), who).toEqual([]); expect((await t.client.get(`${T}${x.id}/`)).status, who).toBe(403); expect((await t.client.put(`${T}${x.id}/`, { status: 'done' })).status, who).toBe(403) }
    expect(await t.run(() => runTaskDeadlineReminders(new Date(`${FRI}T22:59:00+07:00`)))).toBe(1)
  })

  it('a repeating one leaves its next turn in the same list', async () => {
    await as('anna'); const x = await add('anna', 'Kiểm đơn', FRI)
    ok(await t.client.put(`${T}${x.id}/repeat/`, { repeat: { freq: 'daily', since: FRI } })); ok(await put(x.id, { done: true }))
    let l = await list('anna'); expect(l.open).toEqual([expect.objectContaining({ title: 'Kiểm đơn', due_date: SAT, repeat: { freq: 'daily', since: FRI } })])
    ok(await put(x.id, { done: false })); ok(await put(x.id, { done: true })); l = await list('anna'); expect([l.open.length, l.done.length]).toEqual([1, 1])
    expect(ok(await t.client.get(T))).toHaveLength(2)
    await tickClock(SAT); ok(await put(l.open[0].id, { done: true })); expect((await list('anna')).open[0].due_date, 'Sunday is skipped').toBe('2026-12-21')
  })

  it('counts in Báo cáo, where the same rules hold', async () => {
    const R = `/api/v1/reports/mine/?kind=day&date=${FRI}`
    await as('lead'); const given = await add('anna', 'Được giao'); expect(titles(ok(await t.client.get(R)).work)).toEqual([])
    await as('anna'); await add('anna', 'Tự thêm'); await add('anna', 'Mai làm', SAT)
    const d = ok(await t.client.get(R)); expect([titles(d.work).sort(), titles(d.next)]).toEqual([['Tự thêm', 'Được giao'].sort(), ['Mai làm']])
    const full = { title: 'Được giao', description: null, priority: 'normal', due_date: FRI, group_id: null, type_id: null, custom_fields: {} }
    expect(ok(await t.client.put(`${T}${given.id}/`, { ...full, status: 'done' })).status).toBe('done'); expect(titles((await list('anna')).done)).toEqual(['Được giao'])
    expect((await inbox('lead')).map((x: any) => x.body), 'a task like any other: who gave it hears').toEqual(['anna đã chuyển "Được giao" sang Hoàn thành'])
  })

  describe('opened in detail, after Microsoft To Do', () => {
    const step = (id: string, body: object) => put(id, { step: body })
    const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222'
    const remind = (at: Date | string) => t.run(() => runTodoReminders(new Date(at)))

    it('a new one is empty inside', async () => {
      await as('anna'); expect(await add('anna', 'A')).toMatchObject({ important: false, remind_at: null, note: '', steps: [], files: [], created_at: '2026-12-18T10:00:00+07:00' })
    })

    it('steps are added, renamed, ticked and taken out one at a time, so two people never undo each other', async () => {
      await as('lead'); const x = await add('anna', 'Gỡ mẫu'); ok(await step(x.id, { id: S1, title: ' Lọc mẫu ' }))
      await as('anna'); ok(await step(x.id, { id: S2, title: 'Tắt mẫu' })); expect(ok(await step(x.id, { id: S1, done: true })).steps).toEqual([{ id: S1, title: 'Lọc mẫu', done: true }, { id: S2, title: 'Tắt mẫu', done: false }])
      await as('lead'); expect(ok(await step(x.id, { id: S1, title: 'Lọc mẫu cũ' })).steps[0]).toEqual({ id: S1, title: 'Lọc mẫu cũ', done: true })
      expect((await step(x.id, { id: S2, done: true })).status, 'only the worker ticks').toBe(403)
      ok(await step(x.id, { id: S1, remove: true })); expect(titles((await list('anna')).open[0].steps)).toEqual(['Tắt mẫu'])
      expect((await step(x.id, { id: S1, done: false })).status).toBe(403); await as('anna'); expect((await step(x.id, { id: S1, done: true })).status, 'taken out meanwhile').toBe(400)
      ok(await step(x.id, { id: S1, remove: true }))
      for (const b of [{ id: 'x', title: 'a' }, { id: S2, title: ' ' }, { id: S2, title: 'x'.repeat(301) }, { id: S2, done: 'yes' }, { title: 'a' }, null, 'a']) expect((await put(x.id, { step: b })).status, JSON.stringify(b)).toBe(400)
    })

    it('at most 50 steps', async () => {
      await as('anna'); const x = await add('anna', 'A'); await t.db.query('UPDATE taskboard_domain_task SET steps = $2 WHERE uuid = $1', [x.id, JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, title: 'a', done: false })))])
      expect((await step(x.id, { id: S1, title: 'a' })).status).toBe(400)
    })

    it('starred and reminded by the worker, noted by both, all of it read only by who leads them', async () => {
      await as('lead'); const x = await add('anna', 'Gửi ảnh'); ok(await put(x.id, { note: ' Nền trắng ' }))
      for (const b of [{ important: true }, { remind_at: `${FRI}T16:00:00+07:00` }]) expect((await put(x.id, b)).status).toBe(403)
      await as('anna'); expect(ok(await put(x.id, { important: true, remind_at: `${FRI}T16:00:00+07:00` }))).toMatchObject({ important: true, remind_at: '2026-12-18T16:00:00+07:00', note: 'Nền trắng' })
      expect(ok(await put(x.id, { important: false, remind_at: null, note: '' }))).toMatchObject({ important: false, remind_at: null, note: '' })
      for (const b of [{ important: 1 }, { note: 5 }, { note: 'x'.repeat(5001) }, { remind_at: 'mai' }, { remind_at: `${FRI}T16:00` }, { remind_at: `${FRI}T09:00:00+07:00` }, { remind_at: '2300-01-01T09:00:00+07:00' }]) expect((await put(x.id, b)).status, JSON.stringify(b).slice(0, 60)).toBe(400)
      const own = await add('anna', 'Riêng'); ok(await put(own.id, { note: 'a' })); ok(await step(own.id, { id: S1, title: 'a' }))
      await as('lead'); expect((await list('anna')).open.find((o: any) => o.id === own.id)).toMatchObject({ note: 'a', steps: [{ title: 'a' }] })
      for (const b of [{ note: 'b' }, { step: { id: S1, title: 'b' } }, { step: { id: S2, title: 'b' } }, { step: { id: S1, remove: true } }, { important: true }]) expect((await put(own.id, b)).status, JSON.stringify(b)).toBe(403)
    })

    it('finished work keeps its steps and note open', async () => {
      await as('anna'); const x = await add('anna', 'A'); ok(await put(x.id, { done: true })); ok(await step(x.id, { id: S1, title: 'a' })); expect(ok(await put(x.id, { note: 'xong' }))).toMatchObject({ done: true, note: 'xong' })
    })

    it('reminds the worker once, at the minute; not when finished, moved or long past', async () => {
      await as('lead'); const x = await add('anna', 'Gửi ảnh'); await as('anna'); await t.db.query('DELETE FROM dashboard_domain_notification'); ok(await put(x.id, { remind_at: `${FRI}T16:00:00+07:00` }))
      expect(await remind(`${FRI}T15:59:00+07:00`)).toBe(0); expect(await remind(`${FRI}T16:00:20+07:00`)).toBe(1); expect(await remind(`${FRI}T16:01:20+07:00`)).toBe(0)
      expect(await inbox('anna')).toEqual([{ title: 'Nhắc việc', body: 'Gửi ảnh', target_type: 'taskboard_todo', target_uuid: x.id }]); expect(await inbox('lead')).toEqual([])
      ok(await put(x.id, { remind_at: `${SAT}T08:30:00+07:00` })); expect(await remind(`${SAT}T08:30:00+07:00`), 'a new time reminds again').toBe(1)
      const y = await add('anna', 'B'); ok(await put(y.id, { remind_at: `${FRI}T17:00:00+07:00` })); ok(await put(y.id, { done: true })); expect(await remind(`${FRI}T17:00:00+07:00`)).toBe(0)
      await tickClock(FRI, '18:00'); ok(await put(y.id, { done: false })); expect(await remind(`${FRI}T18:00:00+07:00`), 'reopened after its time').toBe(0)
      const z = await add('anna', 'C'); ok(await put(z.id, { remind_at: `${FRI}T19:00:00+07:00` })); expect(await remind(`${SAT}T20:00:00+07:00`), 'over a day late').toBe(0)
    })

    it('the next turn of a repeating one starts with its steps open and its reminder moved along', async () => {
      await as('anna'); const x = await add('anna', 'Kiểm đơn', FRI); ok(await step(x.id, { id: S1, title: 'a' })); ok(await step(x.id, { id: S1, done: true })); ok(await put(x.id, { note: 'n', important: true, remind_at: `${FRI}T16:00:00+07:00` }))
      ok(await t.client.put(`${T}${x.id}/repeat/`, { repeat: { freq: 'daily', since: FRI } })); ok(await put(x.id, { done: true }))
      const l = await list('anna'); expect(l.open).toEqual([expect.objectContaining({ due_date: SAT, note: 'n', important: true, remind_at: '2026-12-19T16:00:00+07:00', steps: [{ id: S1, title: 'a', done: false }] })]); expect(l.done[0].steps[0].done).toBe(true)
      expect(await remind(`${SAT}T16:00:00+07:00`)).toBe(1)
    })

    it('files: kept by the worker and who wrote it, opened by who reads the list, nobody else', async () => {
      const send = (id: string) => { const m = upload_body('anh.png', Buffer.from('abc')); return t.client.request('POST', `${T}${id}/attachments/`, m.body, m.headers) }
      await as('anna'); const x = await add('anna', 'A'), f = ok(await send(x.id)); const [seen] = (await list('anna')).open[0].files; expect(seen).toEqual({ id: f.id, original_name: 'anh.png', file_size: 3, url: f.url })
      await as('lead'); expect((await t.client.get(f.url)).status).toBe(200); expect((await list('anna')).open[0].files).toHaveLength(1)
      expect((await send(x.id)).status).toBe(403); expect((await t.client.delete(`${T}${x.id}/attachments/${f.id}/`)).status).toBe(403)
      for (const who of ['binh', 'tlead', 'hr']) { await as(who); expect((await t.client.get(f.url)).status, who).toBe(403); expect((await send(x.id)).status, who).toBe(403) }
      await as('ceo'); expect((await send(x.id)).status, 'a board admin reads, does not add').toBe(403)
      await as('anna'); ok(await t.client.delete(`${T}${x.id}/attachments/${f.id}/`)); expect((await list('anna')).open[0].files).toEqual([])
      await as('lead'); const g = await add('anna', 'Giao'); ok(await send(g.id)); await as('anna'); ok(await send(g.id)); expect((await list('anna')).open.find((o: any) => o.id === g.id).files).toHaveLength(2)
    })
  })
})
