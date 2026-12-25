// ADR-0174: Báo cáo Ads / Báo cáo Test — the daily report of an Ads or Test person: pictures and a few lines, read by the people at "Gửi cho" only (ADR-0215).
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/reports/', R = `${B}role/`
// 2026-12: 17 is a Thursday, 18 a Friday.
const THU = '2026-12-17', FRI = '2026-12-18'
const clock = (date: string, hhmm = '10:00') => vi.setSystemTime(new Date(`${date}T${hhmm}:00+07:00`))
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), Buffer.from('JFIF\0demo')])
function upload(names: string[], type = 'image/jpeg', body = JPG) {
  const b = 'BoUnDaRyrole', parts: Buffer[] = []
  for (const n of names) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="${n}"\r\nContent-Type: ${type}\r\n\r\n`), body, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${b}--\r\n`))
  return [Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('report_domain role reports (ADR-0174)', () => {
  let t: TestApp, media: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; team?: string; job?: string; second?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'] })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, name: key, teamId: o.team ? team[o.team] : null })
    await t.db.query('UPDATE people_domain_employee SET job_title = $2, second_job_title = $3 WHERE uuid = $1', [emp[key], o.job ?? '', o.second ?? ''])
  }
  let last = ''
  const as = (key: string) => { last = key; return t.client.login(uid[key]) }
  const tick = async (date: string, hhmm?: string) => { clock(date, hhmm); if (last) await as(last) }
  const q = (kind: string, date = FRI) => `?kind=${kind}&date=${date}`
  const ok = (r: any) => { expect([200, 201], JSON.stringify(r.json)).toContain(r.status); return r.json }
  const mine = async (kind = 'ads', date = FRI) => ok(await t.client.get(`${R}${q(kind, date)}`))
  const attach = async (names: string[], kind = 'ads', date = FRI) => ok(await t.client.post(`${R}pictures/${q(kind, date)}`, ...upload(names)))
  const send = (body: object, kind = 'ads', date = FRI) => t.client.post(`${R}send/${q(kind, date)}`, body)
  const feed = async (kind = 'ads', date = FRI) => ok(await t.client.get(`${R}team/${q(kind, date)}`))
  const row = async (who: string, kind = 'ads', date = FRI) => (await feed(kind, date)).rows.find((r: any) => r.person.id === emp[who])
  const due = async () => ok(await t.client.get(`${B}due/`))
  const inbox = async (key: string) => (await t.db.query<any>('SELECT title, kind, target_type FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows
  const leave = (who: string, date: string, sp = 'am', ep = 'pm') => t.db.query(
    `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, version, requester_id, start_period, end_period, kind)
     VALUES (now(), now(), $1, $2, $2, '', 'approved', '', 1, $3, $4, $5, 'leave')`, [randomUUID(), date, emp[who], sp, ep])
  const stored = () => { try { return readdirSync(join(media, 'reports')).length } catch { return 0 } }

  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(FRI) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(async () => {
    clock(FRI); last = ''
    media = mkdtempSync(join(tmpdir(), 'role-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-11-01', owed = false")
    team.edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' }); team.thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('lead', 'LD01', { rank: 'leader', team: 'edu', job: 'Ads Google' })
    await make('gg', 'STF01', { team: 'edu', job: 'Ads Google' })
    await make('fb', 'STF02', { team: 'edu', job: 'Ads Facebook' })
    await make('tester', 'STF03', { team: 'edu', job: 'Test' })
    await make('both', 'STF04', { team: 'edu', job: 'Ads Facebook', second: 'Test' })
    await make('hr', 'STF05', { team: 'edu', job: 'HCNS', groups: ['People HR'] })
    await make('chi', 'STF06', { team: 'thai', job: 'Ads Google' })
    await make('tlead', 'LD02', { rank: 'leader', team: 'thai' })
    await makeLeader(t.db, team.edu, emp.lead); await makeLeader(t.db, team.thai, emp.tlead)
    await t.db.query("UPDATE people_domain_employee SET created_at = '2026-10-01'")
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('the menu says which reports a person writes and which their people write; only Ads / Test reports are counted', async () => {
    const seen: Record<string, unknown> = {}
    for (const who of ['gg', 'tester', 'both', 'hr', 'lead', 'ceo']) { await as(who); const d = await due(); seen[who] = [d.kinds, d.team_kinds, d.count] }
    expect(seen).toEqual({ gg: [['ads'], [], 1], tester: [['test'], [], 1], both: [['ads', 'test'], [], 2], hr: [[], [], 0], lead: [[], ['ads', 'test'], 0], ceo: [[], [], 0] })
  })

  it('day / week / month reports are owed by nobody once the setting says so, and can still be sent', async () => {
    await as('hr')
    const d = ok(await t.client.get(`${B}mine/?kind=day&date=${FRI}`))
    expect([d.period.state, d.current.week.state, d.current.month.state, (await due()).optional]).toEqual(['none', 'none', 'none', true])
    await t.db.query('UPDATE report_domain_setting SET owed = true')
    expect([(await due()).optional, (await due()).count]).toEqual([false, 1])
    await t.db.query('UPDATE report_domain_setting SET owed = false')
    ok(await t.client.put(`${B}mine/?kind=day&date=${FRI}`, { mode: 'text', text: 'Chốt số liệu' }))
    expect(ok(await t.client.post(`${B}mine/send/?kind=day&date=${FRI}`)).period.state).toBe('sent')
  })

  it('pictures and text are sent to the Leader, who reads them only once sent; the rest of the Team never does (ADR-0215)', async () => {
    await as('gg')
    let d = await mine()
    expect([d.state, d.due_at.slice(0, 16), d.leader.id, d.text, d.pictures, d.report]).toEqual(['due', `${FRI}T17:30`, emp.lead, '', [], null])
    expect((await send({ text: '  ', pictures: [] })).status).toBe(400)
    ok(await t.client.put(`${R}${q('ads')}`, { text: 'nháp' }))
    d = await attach(['a.jpg', 'b.jpg'])
    expect([d.text, d.pictures.length]).toEqual(['nháp', 2])
    const [a, b] = d.pictures
    await as('lead')
    expect([(await row('gg')).state, (await row('gg')).report]).toEqual(['due', null])
    expect((await t.client.get(a.url)).status).toBe(404)

    await as('gg')
    d = ok(await send({ text: 'báo cáo camp 18/12\n- 2 camp ra số', pictures: [b.uuid, a.uuid] }))
    expect([d.state, d.report.text, d.report.pictures.map((p: any) => p.uuid)]).toEqual(['sent', 'báo cáo camp 18/12\n- 2 camp ra số', [b.uuid, a.uuid]])
    expect(d.recipients).toEqual([{ ...d.leader, fixed: false, seen_at: null }])
    // Same Team, same report: still not theirs to read. They see their own row only.
    for (const who of ['fb', 'both']) {
      await as(who)
      expect([who, (await feed()).rows.map((r: any) => r.person.id)]).toEqual([who, [emp[who]]])
      expect((await t.client.get(a.url)).status, who).toBe(404)
    }
    await as('lead')
    const r = await row('gg')
    expect([r.state, r.report.text.slice(0, 12), r.report.pictures.length]).toEqual(['sent', 'báo cáo camp', 2])
    expect((await t.client.get(a.url)).status).toBe(200)
    expect((await feed()).rows.map((r: any) => r.person.username).sort()).toEqual(['STF01', 'STF02', 'STF04'])
    // The writer sees that the Leader opened it, with the first time kept.
    await as('gg')
    const seen = (await mine()).recipients[0].seen_at
    expect(seen).toBeTruthy()
    await as('lead'); await tick(FRI, '11:00'); await feed()
    await as('gg'); expect((await mine()).recipients[0].seen_at).toBe(seen)
    // Reading one's own report is not "seen", and a report not sent has nobody who saw it.
    await as('fb'); await feed(); expect((await mine()).recipients).toEqual([expect.objectContaining({ id: emp.lead, fixed: false, seen_at: null })])
  })

  it('people outside the Team, of another kind or of no kind cannot read or write it', async () => {
    await as('gg')
    const a = (await attach(['a.jpg'])).pictures[0]
    ok(await send({ text: 'x', pictures: [a.uuid] }))
    for (const who of ['tester', 'hr', 'chi', 'tlead', 'ceo', 'fb', 'both']) {
      await as(who)
      expect((await t.client.get(a.url)).status, who).toBe(404)
      if (['tester', 'hr', 'ceo'].includes(who)) expect((await t.client.get(`${R}team/${q('ads')}`)).status, who).toBe(403)
    }
    for (const who of ['chi', 'tlead']) { await as(who); expect((await feed()).rows.map((r: any) => r.person.username), who).toEqual(['STF06']) }
    for (const who of ['hr', 'lead', 'tester']) { await as(who); expect((await t.client.get(`${R}${q('ads')}`)).status, who).toBe(403); expect((await send({ text: 'x', pictures: [] })).status, who).toBe(403) }
    await t.client.logout()
    expect((await t.client.get(`${R}${q('ads')}`)).status).toBe(403)
    expect((await t.client.get(`${R}${q('sale')}`)).status).toBe(403)
  })

  it('erp-role-seen.sql can be run again', async () => {
    const sql = readFileSync(new URL('../../../../schema/erp-role-seen.sql', import.meta.url), 'utf8')
    await t.db.query(sql); await t.db.query(sql)
  })

  it('refuses a kind, a day or a picture that is not valid', async () => {
    await as('gg')
    expect((await t.client.get(`${R}${q('sale')}`)).status).toBe(400)
    expect((await t.client.get(`${R}${q('ads', '2026-12-19')}`)).status).toBe(400) // tomorrow
    expect((await t.client.post(`${R}pictures/${q('ads')}`, ...upload(['a.pdf'], 'application/pdf', Buffer.from('%PDF-1.4')))).status).toBe(400)
    await attach(['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg'])
    expect((await t.client.post(`${R}pictures/${q('ads')}`, ...upload(['7.jpg']))).status).toBe(400)
    expect((await send({ text: 'x', pictures: [randomUUID()] })).status).toBe(400)
    expect((await send({ text: 'x'.repeat(4001), pictures: [] })).status).toBe(400)
  })

  it('after the shift it is missing and then late; a day on approved leave owes nothing, half a day still does', async () => {
    await leave('fb', FRI); await leave('both', FRI, 'pm', 'pm')
    await as('gg'); await tick(FRI, '17:31')
    expect((await mine()).state).toBe('missing')
    expect(ok(await send({ text: 'muộn', pictures: [] })).state).toBe('late')
    await as('fb'); expect([(await mine()).state, (await due()).count]).toEqual(['off', 0])
    await as('both'); expect([(await mine()).state, (await due()).count]).toEqual(['missing', 2])
    await as('lead'); expect(Object.fromEntries((await feed()).rows.map((r: any) => [r.person.username, r.state]))).toEqual({ STF01: 'late', STF02: 'off', STF04: 'missing' })
  })

  it('a sent report can be changed the same day; a day that is over keeps it', async () => {
    await as('gg'); await tick(THU)
    const [a, b] = (await attach(['a.jpg', 'b.jpg'], 'ads', THU)).pictures
    ok(await send({ text: 'bản 1', pictures: [a.uuid, b.uuid] }, 'ads', THU))
    expect(stored()).toBe(2)
    const c = (await attach(['c.jpg'], 'ads', THU)).pictures.find((p: any) => ![a.uuid, b.uuid].includes(p.uuid))
    const d = ok(await send({ text: 'bản 2', pictures: [a.uuid, c.uuid] }, 'ads', THU))
    expect([d.state, d.report.text, d.report.pictures.length, stored()]).toEqual(['sent', 'bản 2', 2, 2])
    expect((await t.client.get(b.url)).status).toBe(404)
    await tick(FRI)
    expect((await send({ text: 'bản 3', pictures: [] }, 'ads', THU)).status).toBe(409)
    expect((await mine('ads', FRI)).history[0]).toEqual({ date: THU, state: 'sent' })
  })

  it('the writer adds people who also read it: they stay for the next days, see only that writer, and are told when it is sent', async () => {
    await as('gg')
    const also = (ids: string[], kind = 'ads') => t.client.put(`${R}also/?kind=${kind}`, { ids })
    expect((await mine()).also).toEqual([])
    for (const bad of [[emp.gg], [emp.lead], [randomUUID()], 'x', Array.from({ length: 11 }, () => emp.hr)]) expect((await also(bad as string[])).status, JSON.stringify(bad)).toBe(400)
    expect(ok(await also([emp.hr, emp.tlead])).also.map((x: any) => x.username)).toEqual(['STF05', 'LD02'])
    for (const who of ['hr', 'tlead']) { await as(who); expect([(await due()).team_kinds, (await row('gg'))?.report ?? null], who).toEqual([['ads'], null]) }
    await as('gg'); const a = (await attach(['a.jpg'])).pictures[0]
    ok(await send({ text: 'có số', pictures: [a.uuid] })); ok(await send({ text: 'có số, bản 2', pictures: [a.uuid] }))
    expect([(await inbox('hr')).length, (await inbox('tlead')).length, (await inbox('lead')).length]).toEqual([1, 1, 0])
    expect((await inbox('hr'))[0]).toMatchObject({ kind: 'report', target_type: 'report' })
    await as('gg'); expect((await mine()).recipients.map((x: any) => [x.username, x.fixed, x.seen_at])).toEqual([['LD01', false, null], ['STF05', false, null], ['LD02', false, null]])
    await as('hr')
    expect((await feed()).rows.map((r: any) => [r.person.username, r.report?.text])).toEqual([['STF01', 'có số, bản 2']])
    await as('gg'); expect((await mine()).recipients.map((x: any) => [x.username, !!x.seen_at])).toEqual([['LD01', false], ['STF05', true], ['LD02', false]])
    await as('hr')
    expect((await t.client.get(a.url)).status).toBe(200)
    expect((await t.client.post(`${R}team/remind/${q('ads')}`, { ids: [emp.gg] })).status).toBe(403)
    await as('tlead'); expect((await feed()).rows.map((r: any) => r.person.username).sort()).toEqual(['STF01', 'STF06'])
    await as('ceo'); expect((await t.client.get(a.url)).status).toBe(404)
    await as('gg'); await tick('2026-12-21'); expect((await mine('ads', '2026-12-21')).also.length).toBe(2)
    expect(ok(await also([emp.tlead])).also.map((x: any) => x.username)).toEqual(['LD02'])
    await as('hr'); expect([(await t.client.get(a.url)).status, (await t.client.get(`${R}team/${q('ads')}`)).status, (await due()).team_kinds]).toEqual([404, 403, []])
    await as('tester'); expect((await also([emp.hr])).status).toBe(403)
  })

  it('the Leader may ask for today before reports begin to count, naming no deadline', async () => {
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-12-20'"); await leave('both', FRI); await as('lead')
    expect([(await row('fb')).state, (await row('fb')).asked, (await row('both')).asked, (await row('fb', 'ads', '2026-12-17')).asked]).toEqual(['none', true, false, false])
    const d = ok(await t.client.post(`${R}team/remind/${q('ads')}`, { ids: [emp.fb, emp.both] }))
    expect(d.rows.filter((r: any) => r.reminded_at).map((r: any) => r.person.username)).toEqual(['STF02'])
    expect((await t.db.query<any>('SELECT body FROM dashboard_domain_notification WHERE recipient_id = $1', [emp.fb])).rows[0].body).toBe('lead nhắc bạn gửi Báo cáo Ads ngày 18/12/2026')
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-11-01'"); expect((await row('fb')).asked).toBe(true)
  })
  it('the Leader reminds who has not sent, once an hour; nobody else can', async () => {
    await as('gg'); ok(await send({ text: 'x', pictures: [] }))
    const remind = (ids: string[]) => t.client.post(`${R}team/remind/${q('ads')}`, { ids })
    await as('fb'); expect((await remind([emp.both])).status).toBe(403)
    await as('lead')
    let d = ok(await remind([emp.gg, emp.fb, emp.both, emp.chi]))
    expect(d.rows.filter((r: any) => r.reminded_at).map((r: any) => r.person.username).sort()).toEqual(['STF02', 'STF04'])
    ok(await remind([emp.fb]))
    expect([(await inbox('fb')).length, (await inbox('gg')).length, (await inbox('chi')).length]).toEqual([1, 0, 0])
    expect((await inbox('fb'))[0]).toMatchObject({ kind: 'report', target_type: 'report' })
    await tick(FRI, '11:01'); d = ok(await remind([emp.fb]))
    expect((await inbox('fb')).length).toBe(2)
  })
})
