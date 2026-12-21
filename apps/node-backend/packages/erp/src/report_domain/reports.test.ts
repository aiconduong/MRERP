// ADR-0172: everyone owes their Leader a report each day, week and month; its list is their own work in Quản lý Task.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { register as calendar } from '../calendar_domain/urls.js'
import { register as taskboard } from '../taskboard_domain/urls.js'
import { period_start } from './periods.js'
import { register } from './urls.js'

const B = '/api/v1/reports/', T = '/api/v1/taskboard/tasks/'
// 2026-12: 14 is a Monday, 18 a Friday, 19 a Saturday, 20 a Sunday.
const FRI = '2026-12-18', SAT = '2026-12-19', MON = '2026-12-14'
const clock = (date: string, hhmm = '10:00') => vi.setSystemTime(new Date(`${date}T${hhmm}:00+07:00`))
const PDF = Buffer.from('%PDF-1.4 demo')
function files(names: string[]) {
  const b = 'BoUnDaRyreport', parts: Buffer[] = []
  for (const n of names) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="${n}"\r\nContent-Type: application/pdf\r\n\r\n`), PDF, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('report_domain (ADR-0172)', () => {
  let t: TestApp, media: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; superuser?: boolean; team?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: key, teamId: o.team ? team[o.team] : null })
  }
  let last = ''
  const as = (key: string) => { last = key; return t.client.login(uid[key]) }
  /** Moves the clock; the session of the person signed in would have ended, so they sign in again. */
  const tick = async (date: string, hhmm?: string) => { clock(date, hhmm); if (last) await as(last) }
  const q = (kind: string, date: string) => `?kind=${kind}&date=${date}`
  const ok = (r: any) => { expect([200, 201], JSON.stringify(r.json)).toContain(r.status); return r.json }
  const mine = async (kind = 'day', date = FRI) => ok(await t.client.get(`${B}mine/${q(kind, date)}`))
  const save = async (body: object, kind = 'day', date = FRI) => ok(await t.client.put(`${B}mine/${q(kind, date)}`, body))
  const send = (kind = 'day', date = FRI) => t.client.post(`${B}mine/send/${q(kind, date)}`)
  const teamDesk = async (kind = 'day', date = FRI) => ok(await t.client.get(`${B}team/${q(kind, date)}`))
  const row = async (who: string, kind = 'day', date = FRI) => (await teamDesk(kind, date)).rows.find((r: any) => r.person.id === emp[who])
  const task = async (title: string, due: string | null = FRI, who: string[] = [], patch: object = {}) => ok(await t.client.post(T, { title, due_date: due, assignee_ids: who.map(k => emp[k]), ...patch }))
  const status = async (id: string, s: string) => ok(await t.client.put(`${T}${id}/`, { status: s }))
  const titles = (list: any[]) => list.map(x => x.title)
  const inbox = async (key: string) => (await t.db.query<any>('SELECT title, body, target_type, target_uuid, kind FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows
  const leave = (who: string, from: string, to: string, o: { status?: string; sp?: string; ep?: string } = {}) => t.db.query(
    `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, version, requester_id, start_period, end_period, kind)
     VALUES (now(), now(), $1, $2, $3, '', $4, '', 1, $5, $6, $7, 'leave')`, [randomUUID(), from, to, o.status ?? 'approved', emp[who], o.sp ?? 'am', o.ep ?? 'pm'])
  const stored = () => { try { return readdirSync(join(media, 'reports')).length } catch { return 0 } }

  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(FRI) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(async () => {
    clock(FRI); last = ''
    media = mkdtempSync(join(tmpdir(), 'report-media-'))
    t = await erpTestApp([register, calendar, taskboard], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-11-01'")
    team.edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' }); team.thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái' }); team.trend = await makeTeam(t.db, { code: 'TREND', name: 'Trend' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('hr', 'HR01', { groups: ['People HR'] })
    await make('lead', 'LD01', { rank: 'leader', team: 'edu' })
    await make('anna', 'STF01', { team: 'edu' })
    await make('binh', 'STF02', { team: 'edu' })
    await make('chi', 'STF03', { team: 'thai' })
    await make('tlead', 'LD02', { rank: 'leader', team: 'thai' })
    await make('dan', 'STF05', { team: 'trend' }) // a Team without a Leader
    await make('left', 'STF04', { status: 'terminated', team: 'edu' })
    await make('admin', 'MRE0', { superuser: true })
    await makeLeader(t.db, team.edu, emp.lead); await makeLeader(t.db, team.thai, emp.tlead)
    await t.db.query("UPDATE people_domain_employee SET created_at = '2026-10-01'")
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('periods: a week starts on Monday, a month on day 1', () => {
    expect(period_start('day', SAT)).toBe(SAT); expect(period_start('week', SAT)).toBe(MON); expect(period_start('week', '2026-12-20')).toBe(MON); expect(period_start('month', SAT)).toBe('2026-12-01')
  })

  describe('who reads it', () => {
    it('staff send to the Leader of their Team; Leaders and Teams without one send to the CEO', async () => {
      for (const [who, boss] of [['anna', 'lead'], ['chi', 'tlead'], ['lead', 'ceo'], ['dan', 'ceo'], ['hr', 'ceo']]) { await as(who); expect((await mine()).leader.id, who).toBe(emp[boss]) }
      const seen = async (who: string) => { await as(who); return (await teamDesk()).rows.map((r: any) => r.person.full_name) }
      expect(await seen('lead')).toEqual(['anna', 'binh']); expect(await seen('tlead')).toEqual(['chi']); expect(await seen('ceo')).toEqual(['hr', 'lead', 'tlead', 'dan'])
      expect(await seen('anna')).toEqual([]); expect(await seen('admin')).toEqual([])
    })
    it('the CEO and the system admin owe nothing', async () => {
      for (const who of ['ceo', 'admin']) { await as(who); const d = await mine(); expect(d.leader, who).toBeNull(); expect(d.period.state).toBe('none'); expect((await send()).status).toBe(400); expect((await t.client.get(`${B}due/`)).json).toMatchObject({ count: 0, owes: false, leads: who === 'ceo', reads: false }) }
      await as('lead'); expect((await t.client.get(`${B}due/`)).json).toMatchObject({ owes: true, leads: true }); await as('dan'); expect((await t.client.get(`${B}due/`)).json).toMatchObject({ owes: true, leads: false })
    })
    it('before it is sent the Leader sees only that it is not sent; after, exactly what was sent', async () => {
      await as('anna'); const a = await task('Lên mẫu'); await save({ issues: 'Thiếu ảnh' })
      await as('lead'); expect(await row('anna')).toMatchObject({ state: 'due', report: null })
      await as('anna'); await status(a.id, 'done'); const d = ok(await send()); expect(d.period).toMatchObject({ state: 'sent', done: 1, total: 1 })
      await as('lead'); expect(await row('anna')).toMatchObject({ state: 'sent', report: { mode: 'list', issues: 'Thiếu ảnh', tasks: [{ title: 'Lên mẫu', done: true, from: null }] } })
      // later changes stay with the writer until sent again
      await as('anna'); await task('Việc thêm'); await save({ issues: 'Xong rồi' }); expect((await mine()).report.issues).toBe('Thiếu ảnh')
      await as('lead'); expect((await row('anna')).report).toMatchObject({ issues: 'Thiếu ảnh', tasks: [{ title: 'Lên mẫu' }] })
      await as('anna'); ok(await send()); await as('lead'); const r = (await row('anna')).report; expect(r.issues).toBe('Xong rồi'); expect(titles(r.tasks).sort()).toEqual(['Lên mẫu', 'Việc thêm'])
    })
    it('other Leaders, HR and colleagues read nothing; someone added reads it once sent and is told once', async () => {
      await as('anna'); await task('Lên mẫu'); await save({ also: [emp.chi] }); const sentTo = ok(await send()); expect(sentTo.also).toMatchObject([{ id: emp.chi, full_name: 'chi' }])
      for (const who of ['tlead', 'hr', 'binh']) { await as(who); expect((await teamDesk()).rows.some((r: any) => r.person.id === emp.anna), who).toBe(false) }
      await as('chi'); expect(await row('anna')).toMatchObject({ guest: true, state: 'sent', report: { tasks: [{ title: 'Lên mẫu' }] } }); expect((await t.client.get(`${B}due/`)).json.reads).toBe(true)
      const [note, ...more] = await inbox('chi'); expect(more).toEqual([]); expect(note).toMatchObject({ target_type: 'report', kind: 'report', body: 'anna gửi bạn báo cáo ngày 18/12/2026' })
      expect(ok(await t.client.get(`${B}open/${note.target_uuid}/`))).toEqual({ mine: false, kind: 'day', start: FRI, person_id: emp.anna })
      await as('binh'); expect((await t.client.get(`${B}open/${note.target_uuid}/`)).status).toBe(404)
      await as('anna'); ok(await send()); expect(await inbox('chi')).toHaveLength(1)
      await save({ also: [] }); await as('chi'); expect(await row('anna')).toBeUndefined()
    })
    it('cannot be sent to oneself, the Leader twice, someone who left, the admin or an unknown person', async () => {
      await as('anna')
      for (const id of [emp.anna, emp.left, emp.admin, randomUUID(), 'x', 5]) expect((await t.client.put(`${B}mine/${q('day', FRI)}`, { also: [id] })).status, String(id)).toBe(400)
      expect((await save({ also: [emp.lead, emp.binh] })).also.map((x: any) => x.id)).toEqual([emp.binh])
    })
  })

  describe('the list comes from Quản lý Task', () => {
    it('holds what is due or finished in the period, not what was given away, cancelled or on hold', async () => {
      await as('lead'); await task('Leader giao', FRI, ['anna'])
      await as('anna')
      await task('Trễ hạn', '2026-12-16'); await task('Hôm nay'); await task('Không hạn', null); await task('Ngày mai', SAT); await task('Tuần sau', '2026-12-23')
      await task('Giao cho Bình', FRI, ['binh']); await status((await task('Hủy')).id, 'cancelled'); await status((await task('Ngừng')).id, 'on_hold')
      await status((await task('Xong hôm nay', '2026-12-30')).id, 'done')
      const day = await mine()
      expect(titles(day.work).sort()).toEqual(['Hôm nay', 'Không hạn', 'Leader giao', 'Trễ hạn', 'Xong hôm nay']); expect(titles(day.next)).toEqual(['Ngày mai']); expect(day).toMatchObject({ due_date: FRI, next_date: SAT })
      expect(day.work.find((x: any) => x.title === 'Leader giao')).toMatchObject({ creator_name: 'lead', created_by: emp.lead })
      const week = await mine('week'); expect(week).toMatchObject({ due_date: SAT, next_date: '2026-12-26' }); expect(titles(week.work)).toContain('Ngày mai'); expect(titles(week.next)).toEqual(['Tuần sau'])
      await as('binh'); expect(titles((await mine()).work)).toEqual(['Giao cho Bình'])
    })
    it('work waiting for approval counts as done by the writer, and says so', async () => {
      await as('lead'); const g = ok(await t.client.post('/api/v1/taskboard/groups/', { name: 'Nhóm' })); await t.client.post(`/api/v1/taskboard/groups/${g.id}/members/`, { user_id: emp.anna })
      const type = ok(await t.client.post(`/api/v1/taskboard/groups/${g.id}/types/`, { name: 'Cần duyệt', require_approval: true })); const x = await task('Chốt mẫu', FRI, ['anna'], { group_id: g.id, type_id: type.id })
      await as('anna'); expect((await status(x.id, 'done')).status).toBe('review')
      expect(ok(await send()).report.tasks).toMatchObject([{ title: 'Chốt mẫu', done: false, review: true, from: 'lead' }]); expect((await mine()).period).toMatchObject({ done: 1, total: 1 })
    })
    it('a list with nothing in it cannot be sent', async () => { await as('anna'); expect((await send()).status).toBe(400) })
    it('an unfinished task is marked late once its day has passed', async () => {
      await as('anna'); await task('Cũ', '2026-12-16'); await task('Mới'); expect(ok(await send()).report.tasks).toMatchObject([{ title: 'Cũ', late: true }, { title: 'Mới', late: false }])
    })
  })

  describe('written freely', () => {
    it('sends the text, keeps only work given by others as a list and remembers the choice', async () => {
      await as('lead'); await task('Leader giao', FRI, ['anna']); await as('anna'); await task('Việc tự ghi')
      await save({ mode: 'text' }); expect((await send()).status).toBe(400)
      await save({ text: '  Sáng dựng video.\nChiều chụp ảnh.  ' }); const d = ok(await send())
      expect(d.report).toMatchObject({ mode: 'text', text: 'Sáng dựng video.\nChiều chụp ảnh.', next: [] }); expect(titles(d.report.tasks)).toEqual(['Leader giao'])
      expect((await mine('week')).mode).toBe('text'); expect((await mine('month')).mode).toBe('text')
      await as('lead'); expect((await row('anna')).report.text).toMatch(/^Sáng/)
      await as('binh'); expect((await mine()).mode).toBe('list')
    })
    it('switching keeps the text, and a sent report keeps its own way', async () => {
      await as('anna'); await task('A'); await save({ mode: 'text', text: 'Nháp' }); await save({ mode: 'list' }); ok(await send())
      await save({ mode: 'text' }, 'week'); expect(await mine()).toMatchObject({ mode: 'list', text: 'Nháp' }); expect((await mine('week')).mode).toBe('text')
    })
    it('refuses another way, broken or too long text', async () => {
      await as('anna')
      for (const body of [{ mode: 'x' }, { text: 5 }, { text: 'a'.repeat(10_001) }, { issues: 'a\0' }]) expect((await t.client.put(`${B}mine/${q('day', FRI)}`, body)).status).toBe(400)
    })
  })

  describe('deadlines', () => {
    it('day at the end of the shift, week on its last working day, month on its last working day', async () => {
      await as('anna'); const { current } = await mine()
      expect(current.day).toMatchObject({ due_at: `${FRI}T17:30:00+07:00`, state: 'due' }); expect(current.week.due_at).toBe(`${SAT}T17:30:00+07:00`); expect(current.month.due_at).toBe('2026-12-31T17:30:00+07:00')
      await t.db.query("INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active) VALUES (now(), now(), $1, $2, 'Lễ', '', true)", [randomUUID(), SAT])
      expect((await mine()).current.week.due_at).toBe(`${FRI}T17:30:00+07:00`); expect((await mine()).next_date).toBe('2026-12-21')
    })
    it('follows the end of the shift set in Chấm công', async () => {
      await t.db.query("INSERT INTO clock_domain_office (id, work_end) VALUES (1, '18:00') ON CONFLICT (id) DO UPDATE SET work_end = '18:00'")
      await as('anna'); expect((await mine()).current.day.due_at).toBe(`${FRI}T18:00:00+07:00`)
    })
    it('unsent after the deadline is missing; sent later is late and stays late; sent again later stays on time', async () => {
      await as('anna'); await task('A'); await tick(FRI, '17:31'); expect((await mine()).period.state).toBe('missing'); ok(await send()); expect((await mine()).period.state).toBe('late')
      await tick(FRI); await as('binh'); await task('B'); ok(await send()); await tick(FRI, '20:00'); ok(await send()); expect((await mine()).period.state).toBe('sent')
    })
    it('a past period can still be sent, with the work ticked for it, but a sent one is closed', async () => {
      await as('anna'); const x = await task('A'); await tick(SAT, '09:00'); await status(x.id, 'done')
      const d = ok(await send('day', FRI)); expect(d.period.state).toBe('late'); expect(d.report.tasks).toMatchObject([{ title: 'A', done: true }])
      expect((await send('day', FRI)).status).toBe(409); expect((await t.client.put(`${B}mine/${q('day', FRI)}`, { issues: 'x' })).status).toBe(409); expect((await t.client.post(`${B}mine/files/${q('day', FRI)}`, ...files(['a.pdf']))).status).toBe(409)
    })
    it('nothing is owed on Sunday, holidays, company days and full days of approved leave', async () => {
      await leave('anna', '2026-12-16', '2026-12-16'); await leave('anna', '2026-12-17', '2026-12-17', { sp: 'pm' }); await leave('anna', '2026-12-15', '2026-12-15', { status: 'pending' })
      await t.db.query("INSERT INTO leave_domain_companyday (uuid, name, start_date, end_date, for_probation, for_official, mode, created_by_id) VALUES ($1, 'Teambuilding', '2026-12-11', '2026-12-11', true, true, '1', $2)", [randomUUID(), emp.ceo])
      await as('anna'); const past = (await mine()).history
      expect(past.map((p: any) => [p.start, p.state])).toEqual([['2026-12-17', 'missing'], ['2026-12-16', 'off'], ['2026-12-15', 'missing'], [MON, 'missing'], ['2026-12-12', 'missing'], ['2026-12-10', 'missing'], ['2026-12-09', 'missing'], ['2026-12-08', 'missing']])
      await tick('2026-12-20'); expect((await mine('day', '2026-12-20')).period.state).toBe('off')
      await leave('anna', '2026-12-21', '2026-12-26'); expect((await mine('week', '2026-12-20')).period.state).toBe('missing'); await tick('2026-12-26'); expect((await mine('week', '2026-12-26')).period.state).toBe('off')
    })
    it('on leave at the end of a week, the week is due on the last day worked', async () => { await leave('anna', SAT, SAT); await as('anna'); expect((await mine('week')).period.due_at).toBe(`${FRI}T17:30:00+07:00`) })
    it('nothing is missing from before reports began or before the person joined', async () => {
      await t.db.query("UPDATE report_domain_setting SET start_on = '2026-12-17'"); await as('anna'); expect((await mine('day', '2026-12-16')).period.state, 'a working day before reports began is not a day off').toBe('none')
      expect((await mine()).history.map((p: any) => p.start)).toEqual(['2026-12-17']); expect((await mine('month')).history).toEqual([])
      await t.db.query("UPDATE people_domain_employee SET joined_on = $2 WHERE uuid = $1", [emp.anna, FRI]); expect((await mine()).history).toEqual([])
      await as('lead'); expect((await row('anna')).history).toEqual([]); expect((await row('binh')).history).toEqual(['missing'])
    })
    it('refuses periods to come and broken dates', async () => {
      await as('anna'); for (const [k, d] of [['day', SAT], ['week', '2026-12-21'], ['day', '2026-02-30'], ['year', FRI], ['day', '']]) expect((await t.client.get(`${B}mine/${q(k, d)}`)).status, `${k} ${d}`).toBe(400)
      expect((await t.client.get(`${B}team/${q('day', SAT)}`)).status).toBe(400)
    })
    it('the menu counts what is still owed today until it is sent', async () => {
      const due = async () => (await t.client.get(`${B}due/`)).json.count
      await as('anna'); await task('A'); expect(await due()).toBe(1); await tick(FRI, '19:00'); expect(await due()).toBe(1); ok(await send()); expect(await due()).toBe(0)
      await tick(SAT); expect(await due()).toBe(2) // the day and the week
    })
  })

  describe('the Leader', () => {
    it('reminds those who have not sent, at most once an hour, and nobody else', async () => {
      await as('binh'); await task('B'); ok(await send()); await as('lead')
      const d = ok(await t.client.post(`${B}team/remind/${q('day', FRI)}`, { ids: [emp.anna, emp.binh, emp.chi] }))
      expect(d.rows.find((r: any) => r.person.id === emp.anna).reminded_at).toBeTruthy()
      expect(await inbox('anna')).toMatchObject([{ kind: 'report', target_type: 'report', title: '⏰ Nhắc gửi báo cáo ngày', body: 'lead nhắc bạn gửi báo cáo ngày 18/12/2026, hạn 17:30 18/12' }]); expect(await inbox('binh')).toEqual([]); expect(await inbox('chi')).toEqual([])
      await t.client.post(`${B}team/remind/${q('day', FRI)}`, { ids: [emp.anna] }); expect(await inbox('anna')).toHaveLength(1)
      await tick(FRI, '11:05'); await t.client.post(`${B}team/remind/${q('day', FRI)}`, { ids: [emp.anna] }); expect(await inbox('anna')).toHaveLength(2)
      await as('anna'); expect(ok(await t.client.get(`${B}open/${(await inbox('anna'))[0].target_uuid}/`))).toMatchObject({ mine: true, kind: 'day', start: FRI })
    })
    it('may ask for a report nobody owes, naming no deadline; not from someone away or not there yet (ADR-0175)', async () => {
      await t.db.query('UPDATE report_domain_setting SET owed = false'); await leave('binh', FRI, FRI); await as('lead')
      expect((await teamDesk()).rows.map((r: any) => [r.person.id, r.state, r.asked]).filter((r: any) => [emp.anna, emp.binh].includes(r[0]))).toEqual([[emp.anna, 'none', true], [emp.binh, 'off', false]])
      const d = ok(await t.client.post(`${B}team/remind/${q('day', FRI)}`, { ids: [emp.anna, emp.binh, emp.chi] }))
      expect(d.rows.find((r: any) => r.person.id === emp.anna)).toMatchObject({ state: 'none', report: null, reminded_at: expect.any(String) })
      expect((await inbox('anna')).map((n: any) => n.body)).toEqual(['lead nhắc bạn gửi báo cáo ngày 18/12/2026']); expect([await inbox('binh'), await inbox('chi')]).toEqual([[], []])
      ok(await t.client.post(`${B}team/remind/${q('week', FRI)}`, { ids: [emp.anna] })); expect(await inbox('anna')).toHaveLength(2)
      await t.db.query("UPDATE people_domain_employee SET created_at = '2026-12-19' WHERE uuid = $1", [emp.anna])
      expect([(await row('anna')).state, (await row('anna')).asked]).toEqual(['none', false])
      await as('anna'); expect((await t.client.get(`${B}due/`)).json.count).toBe(0)
    })
    it('may already ask for the running period before reports begin to count; earlier ones are not asked for', async () => {
      await t.db.query('UPDATE report_domain_setting SET owed = false, start_on = $1', ['2026-12-20']); await as('lead')
      for (const kind of ['day', 'week', 'month']) expect([(await row('anna', kind)).state, (await row('anna', kind)).asked], kind).toEqual(['none', true])
      expect((await row('anna', 'day', '2026-12-17')).asked).toBe(false)
      ok(await t.client.post(`${B}team/remind/${q('day', FRI)}`, { ids: [emp.anna] })); expect(await inbox('anna')).toHaveLength(1)
    })
    it('sees the past periods of each person, oldest first', async () => {
      await tick('2026-12-17'); await as('anna'); await task('A', '2026-12-17'); ok(await send('day', '2026-12-17')); await tick(FRI); await as('lead')
      expect((await row('anna')).history).toEqual(['missing', 'missing', 'missing', 'missing', 'missing', 'sent']); expect((await teamDesk()).due_at).toBe(`${FRI}T17:30:00+07:00`)
    })
  })

  describe('files', () => {
    it('stay behind the same wall: readers get the files of the sent report, the writer also the new ones', async () => {
      await as('anna'); await task('A'); const a = ok(await t.client.post(`${B}mine/files/${q('day', FRI)}`, ...files(['a.pdf']))).files[0]; ok(await send())
      const b = ok(await t.client.post(`${B}mine/files/${q('day', FRI)}`, ...files(['b.pdf']))).files[1]
      const get = async (f: any) => (await t.client.get(f.download_url)).status
      expect(await get(b)).toBe(200); await as('lead'); expect((await row('anna')).report.files.map((f: any) => f.original_name)).toEqual(['a.pdf']); expect(await get(a)).toBe(200); expect(await get(b)).toBe(404)
      await as('binh'); expect(await get(a)).toBe(404)
      // taken off the draft, the sent report keeps it until the next sending
      await as('anna'); expect((await t.client.delete(`${B}mine/files/${a.uuid}/${q('day', FRI)}`)).json.files.map((f: any) => f.original_name)).toEqual(['b.pdf']); expect(stored()).toBe(2)
      await as('lead'); expect(await get(a)).toBe(200); await as('anna'); ok(await send()); expect(stored()).toBe(1); await as('lead'); expect(await get(a)).toBe(404); expect(await get(b)).toBe(200)
    })
    it('at most five, and nobody removes the file of someone else', async () => {
      await as('anna'); const d = ok(await t.client.post(`${B}mine/files/${q('day', FRI)}`, ...files(['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf'])))
      expect((await t.client.post(`${B}mine/files/${q('day', FRI)}`, ...files(['6.pdf']))).status).toBe(400); expect(stored()).toBe(5)
      await as('binh'); expect((await t.client.delete(`${B}mine/files/${d.files[0].uuid}/${q('day', FRI)}`)).status).toBe(404); expect(stored()).toBe(5)
    })
  })

  describe('repeating work', () => {
    const repeat = (id: string, r: object | null) => t.client.put(`${T}${id}/repeat/`, { repeat: r })
    it('leaves the next one behind when finished, skipping Sundays and holidays', async () => {
      await tick(SAT); await as('anna'); const x = await task('Kiểm đơn', SAT); ok(await repeat(x.id, { freq: 'daily', since: SAT })); await status(x.id, 'done')
      expect((await mine('day', SAT)).next).toMatchObject([{ title: 'Kiểm đơn', due_date: '2026-12-21', status: 'todo', repeat: { freq: 'daily' } }])
      await status(x.id, 'in_progress'); await status(x.id, 'done'); expect((await t.client.get(T)).json).toHaveLength(2) // ticked twice, still one to come
    })
    it('catches up with today instead of piling up the days missed', async () => {
      await as('anna'); await tick(MON); const x = await task('Kiểm đơn', MON); await repeat(x.id, { freq: 'daily', since: MON }); await tick('2026-12-17'); await status(x.id, 'done')
      const d = await mine('day', '2026-12-17'); expect(d.work).toMatchObject([{ title: 'Kiểm đơn', status: 'done' }]); expect(d.next).toMatchObject([{ due_date: FRI }])
    })
    it('is one line in a week report, counting the days it was done', async () => {
      await as('anna'); await tick(MON); let x = await task('Kiểm đơn', MON); await repeat(x.id, { freq: 'daily', since: MON })
      for (const d of [MON, '2026-12-15', '2026-12-17']) { await tick(d); x = (await mine('day', d)).work.find((w: any) => w.status === 'todo'); await status(x.id, 'done') }
      await tick(FRI); const w = await mine('week'); expect(w.work).toMatchObject([{ title: 'Kiểm đơn', status: 'todo', times: { done: 3, total: 5 } }]); expect(w.next).toEqual([])
      await status(w.work[0].id, 'done'); expect((await mine('week')).work).toMatchObject([{ status: 'done', times: { done: 4, total: 5 } }])
      expect(ok(await send('week')).report.tasks).toMatchObject([{ title: 'Kiểm đơn', done: true, times: { done: 4, total: 5 } }])
    })
    it('stops when switched off, taking the one to come with it', async () => {
      await as('anna'); const x = await task('Kiểm đơn'); await repeat(x.id, { freq: 'daily', since: FRI }); await status(x.id, 'done'); expect((await mine()).next).toHaveLength(1)
      ok(await repeat(x.id, null)); expect((await mine()).next).toEqual([]); await status(x.id, 'todo'); await status(x.id, 'done'); expect((await mine()).next).toEqual([])
    })
    it('weekly, monthly and chosen weekdays', async () => {
      await as('anna')
      for (const [r, next] of [[{ freq: 'weekly', since: FRI }, '2026-12-25'], [{ freq: 'monthly', since: FRI }, '2027-01-18'], [{ freq: 'days', days: [2], since: FRI }, '2026-12-22']] as const) {
        const x = await task(r.freq); ok(await repeat(x.id, r)); await status(x.id, 'done')
        expect((await t.client.get(T)).json.filter((y: any) => y.title === r.freq && y.status === 'todo').map((y: any) => y.due_date), r.freq).toEqual([next])
      }
    })
    it('keeps the people it was given to; only its creator sets it', async () => {
      await as('lead'); const x = await task('Gọi khách', FRI, ['anna'])
      await as('anna'); expect((await repeat(x.id, { freq: 'daily', since: FRI })).status).toBe(403)
      await as('lead'); expect((await repeat(x.id, { freq: 'hourly', since: FRI })).status).toBe(400); expect((await repeat(x.id, { freq: 'daily', since: 'x' })).status).toBe(400); ok(await repeat(x.id, { freq: 'daily', since: FRI }))
      await as('anna'); await status(x.id, 'done'); expect((await mine()).next).toMatchObject([{ title: 'Gọi khách', created_by: emp.lead }])
    })
  })

  describe('check-ins of Lịch', () => {
    const START = '2026-11-30' // a Monday
    const checkin = async (by: string, freq: string, who: string[], patch: object = {}) => {
      await as(by)
      const type_id = (await t.client.get('/api/v1/calendar/types/')).json.find((x: any) => x.kind === 'checkin').id
      const r = await t.client.post('/api/v1/calendar/events/', { title: `Check-in ${freq}`, type_id, start_at: `${START}T09:00`, end_at: `${START}T09:30`, recurrence: { freq }, attendee_ids: who.map(k => emp[k]), ...patch })
      expect(r.status, JSON.stringify(r.json)).toBe(200)
      return r.json.id as string
    }
    const turns = async (kind: string, date: string) => ok(await t.client.get(`${B}${q(kind, date)}`)).checkins

    it('each repeat asks its attendees for the report of that period; the organiser reads what was sent', async () => {
      const id = await checkin('binh', 'weekly', ['anna', 'chi']); await as('anna')
      expect(await turns('week', FRI)).toEqual([{ event_id: id, title: 'Check-in weekly', color: '#0891B2', date: MON, time: '09:00', organiser_id: emp.binh, organiser_name: 'binh', organiser_code: 'STF02', is_organiser: false, sent: false, my_report_id: null }])
      expect(await turns('day', MON)).toEqual([]); expect(await turns('week', '2026-11-25')).toEqual([])
      expect((await mine('week')).also).toMatchObject([{ id: emp.binh, fixed: true }]) // the organiser always receives it
      await task('A'); await save({ issues: 'x' }, 'week'); await as('binh'); expect((await turns('week', FRI))[0].people).toEqual([{ id: emp.anna, full_name: 'anna', report_id: null }, { id: emp.chi, full_name: 'chi', report_id: null }])
      await as('anna'); ok(await send('week')); expect(await turns('week', FRI)).toMatchObject([{ sent: true }])
      await as('binh'); const pid = (await turns('week', FRI))[0].people[0].report_id; expect(ok(await t.client.get(`${B}open/${pid}/`))).toMatchObject({ mine: false, person_id: emp.anna })
      expect(await row('anna', 'week')).toMatchObject({ guest: true, report: { issues: 'x' } }); expect(await row('anna', 'day')).toBeUndefined()
      await as('chi'); expect((await t.client.get(`${B}open/${pid}/`)).status).toBe(404)
    })
    it('other people do not see it; someone who declined owes nothing', async () => {
      const id = await checkin('binh', 'monthly', ['anna', 'chi'], { start_at: '2026-12-01T10:00', end_at: '2026-12-01T11:00' })
      for (const who of ['hr', 'ceo', 'admin']) { await as(who); expect(await turns('month', FRI), who).toEqual([]) }
      await as('chi'); await t.client.post(`/api/v1/calendar/events/${id}/respond/`, { status: 'declined' }); expect(await turns('month', FRI)).toEqual([]); expect((await mine('month')).also).toEqual([])
      await as('binh'); expect((await turns('month', FRI))[0].people.map((p: any) => p.id)).toEqual([emp.anna])
    })
    it('stops at its last day, when deleted, and when the organiser or an attendee leaves', async () => {
      const ended = await checkin('binh', 'weekly', ['anna', 'chi'], { recurrence: { freq: 'weekly', until: '2026-12-07' } }); await as('anna')
      expect(await turns('week', '2026-12-07')).toHaveLength(1); expect(await turns('week', MON)).toEqual([])
      const state = (who: string, s: string) => t.db.query('UPDATE people_domain_employee SET employment_status = $2 WHERE uuid = $1', [emp[who], s])
      await state('chi', 'terminated'); await as('binh'); expect((await turns('week', '2026-12-07'))[0].people.map((p: any) => p.id)).toEqual([emp.anna])
      await state('binh', 'terminated'); await as('anna'); expect(await turns('week', '2026-12-07')).toEqual([])
      await state('binh', 'official'); await as('binh'); await t.client.delete(`/api/v1/calendar/events/${ended}/`); await as('anna'); expect(await turns('week', '2026-12-07')).toEqual([])
    })
  })

  it('a report written on the old screen becomes a draft of its writer, sent to nobody; running the file again adds nothing', async () => {
    await t.db.query(`INSERT INTO report_domain_report (uuid, owner_id, kind, period_start, tasks, plan, issues, visibility) VALUES ($1, $2, 'day', $3, $4::jsonb, $5::jsonb, 'Thiếu ảnh', 'shared')`,
      [randomUUID(), emp.anna, FRI, JSON.stringify([{ text: 'Xong mẫu', done: true }, { text: 'Gọi khách', done: false }]), JSON.stringify([{ text: 'Thử mẫu' }])])
    const sql = readFileSync(fileURLToPath(new URL('../../../../schema/erp-report-desk.sql', import.meta.url)), 'utf8')
    await t.db.query('DELETE FROM report_domain_paper'); for (let i = 0; i < 2; i++) await (t.db as any).pg.exec(sql)
    await as('anna'); expect(await mine()).toMatchObject({ mode: 'text', text: '[x] Xong mẫu\n[ ] Gọi khách\n\nKế hoạch:\n- Thử mẫu', issues: 'Thiếu ảnh', report: null })
    expect((await t.db.query('SELECT 1 FROM report_domain_paper')).rows).toHaveLength(1); await as('lead'); expect((await row('anna')).report).toBeNull()
  })

  it('is closed to visitors and to people who left', async () => {
    for (const p of ['mine/', 'team/', '']) expect([401, 403]).toContain((await t.client.get(`${B}${p}${q('day', FRI)}`)).status)
    await as('left'); for (const p of ['mine/', 'team/', '']) expect([401, 403]).toContain((await t.client.get(`${B}${p}${q('day', FRI)}`)).status)
  })
})
