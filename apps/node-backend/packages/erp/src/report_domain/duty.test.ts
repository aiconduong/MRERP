// ADR 20261225: who must send what, the headings of a report, Check-in, and recipients chosen by the writer.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { register } from './urls.js'

const B = '/api/v1/reports/', THU = '2026-12-17', FRI = '2026-12-18', SUN = '2026-12-20'
const clock = (date: string, hhmm = '10:00') => vi.setSystemTime(new Date(`${date}T${hhmm}:00+07:00`))

describe('report duties, Check-in and recipients', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; team?: string; job?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'] })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, name: key, teamId: o.team ? team[o.team] : null })
    await t.db.query('UPDATE people_domain_employee SET job_title = $2 WHERE uuid = $1', [emp[key], o.job ?? ''])
  }
  const as = (key: string) => t.client.login(uid[key])
  const ok = (r: any) => { expect([200, 201], JSON.stringify(r.json)).toContain(r.status); return r.json }
  const get = async (p: string) => ok(await t.client.get(B + p)), due = () => get('due/')
  const put = (p: string, body: object) => t.client.put(B + p, body), post = (p: string, body: object = {}) => t.client.post(B + p, body)
  const duty = (who: string[], d: string, on: boolean) => put('settings/duty/', { ids: who.map(k => emp[k]), duty: d, on })
  const W = `?kind=week&date=${FRI}`, LINK = 'https://docs.google.com/spreadsheets/d/x/edit'
  const row = async (who: string, p = `team/${W}`) => (await get(p)).rows.find((r: any) => r.person.id === emp[who])
  const inbox = async (key: string) => (await t.db.query<any>('SELECT title, target_type FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at', [emp[key]])).rows

  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); clock(FRI) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(async () => {
    clock(FRI)
    t = await erpTestApp([register])
    await t.db.query("UPDATE report_domain_setting SET start_on = '2026-11-01', owed = false")
    team.edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' }); team.thai = await makeTeam(t.db, { code: 'THAI', name: 'Thái' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('lead', 'LD01', { rank: 'leader', team: 'edu' }); await make('tlead', 'LD02', { rank: 'leader', team: 'thai' })
    await make('anna', 'STF01', { team: 'edu', job: 'Thiết kế' }); await make('binh', 'STF02', { team: 'edu', job: 'Kho' })
    await make('gg', 'STF03', { team: 'edu', job: 'Ads Google' }); await make('chi', 'STF04', { team: 'thai', job: 'Kho' })
    await make('hr', 'STF05', { team: 'thai', job: 'HCNS', groups: ['People HR'] })
    await makeLeader(t.db, team.edu, emp.lead); await makeLeader(t.db, team.thai, emp.tlead)
    await t.db.query("UPDATE people_domain_employee SET created_at = '2026-10-01'")
  })

  describe('who must send', () => {
    it('until a Leader chooses, everything stays as it was: Ads / Test owed, the rest optional, no Check-in', async () => {
      await as('anna'); expect(await due()).toMatchObject({ count: 0, duties: ['day', 'week', 'month'], checkin: { writes: false, due: false }, settings: false })
      await as('gg'); expect(await due()).toMatchObject({ count: 1, kinds: ['ads'] })
      await as('lead'); expect(await due()).toMatchObject({ settings: true })
      expect((await get('settings/')).rows.map((r: any) => [r.person.username, r.role, r.on])).toEqual([
        ['STF01', null, { checkin: false, day: false, week: false, month: false, role: false }], ['STF02', null, { checkin: false, day: false, week: false, month: false, role: false }],
        ['STF03', 'Ads', { checkin: false, day: false, week: false, month: false, role: true }]])
    })
    it('ticking one person makes that report theirs alone; other kinds and other Teams do not change', async () => {
      await as('lead'); expect(await row('binh')).toMatchObject({ asked: true, owed: false }); ok(await duty(['anna'], 'week', true))
      expect(await row('anna')).toMatchObject({ asked: true, owed: true, state: 'due' }); expect(await row('binh')).toMatchObject({ asked: false, owed: false, state: 'none' })
      await as('anna'); expect((await due()).duties).toEqual(['day', 'week', 'month']); expect(await get(`mine/${W}`)).toMatchObject({ period: { state: 'due' }, must: ['week'] })
      await as('binh'); expect((await due()).duties).toEqual(['day', 'month'])
      await as('chi'); expect((await due()).duties).toEqual(['day', 'week', 'month'])
    })
    it('nothing is missing from before the day it was asked for', async () => {
      await as('lead'); ok(await duty(['anna'], 'day', true)); await as('anna')
      expect((await get(`mine/?kind=day&date=${THU}`)).period.state).toBe('none'); expect((await get(`mine/?kind=day&date=${FRI}`)).period.state).toBe('due')
      clock('2026-12-19'); await as('anna'); expect((await get(`mine/?kind=day&date=${FRI}`)).period.state).toBe('missing')
    })
    it('Ads / Test can be switched off for a person, who then no longer owes it', async () => {
      await as('lead'); ok(await duty(['gg'], 'role', false)); await as('gg'); expect(await due()).toMatchObject({ count: 0, kinds: [] })
      await as('lead'); expect((await duty(['anna'], 'role', true)).status).toBe(400)
    })
    it('a Leader sets only their own people, the CEO the Leaders; staff and HR nobody', async () => {
      await as('lead'); expect((await duty(['anna', 'chi'], 'week', true)).status).toBe(403); expect((await duty(['anna'], 'nope', true)).status).toBe(400)
      for (const who of ['anna', 'hr']) { await as(who); expect((await t.client.get(`${B}settings/`)).status, who).toBe(403); expect((await duty(['anna'], 'week', true)).status).toBe(403); expect((await put('settings/sections/', { kind: 'week', sections: ['A'] })).status).toBe(403) }
      await as('ceo'); ok(await duty(['lead'], 'week', true)); await as('lead'); expect(await due()).toMatchObject({ settings: true }); expect(await get(`mine/${W}`)).toMatchObject({ must: ['week'] })
      expect((await t.db.query('SELECT 1 FROM report_domain_duty')).rows).toHaveLength(1)
    })
  })

  describe('headings', () => {
    const parts = (o: Record<string, string>) => ({ parts: Object.entries(o).map(([title, text]) => ({ title, text })) })
    beforeEach(async () => { await as('lead'); ok(await put('settings/sections/', { kind: 'week', sections: [' Kết quả ', 'Khó khăn'] })) })
    it('make the form of the Team; the Leader reads the answers under them', async () => {
      await as('chi'); expect((await get(`mine/${W}`)).parts).toBeUndefined()
      await as('anna'); expect(await get(`mine/${W}`)).toMatchObject({ mode: 'text', parts: [{ title: 'Kết quả', text: '' }, { title: 'Khó khăn', text: '' }] }); expect((await get(`mine/?kind=day&date=${FRI}`)).parts).toBeUndefined()
      expect((await post(`mine/send/${W}`)).status).toBe(400)
      ok(await put(`mine/${W}`, parts({ 'Kết quả': ' 5 ảnh ', 'Mục lạ': 'x' }))); ok(await post(`mine/send/${W}`))
      await as('lead'); expect((await row('anna')).report).toMatchObject({ parts: [{ title: 'Kết quả', text: '5 ảnh' }, { title: 'Khó khăn', text: '' }], tasks: [], text: '' })
    })
    it('a report already sent keeps its headings when the Leader changes them', async () => {
      await as('anna'); ok(await put(`mine/${W}`, parts({ 'Kết quả': 'A' }))); ok(await post(`mine/send/${W}`))
      await as('lead'); ok(await put('settings/sections/', { kind: 'week', sections: ['Số liệu'] }))
      await as('anna'); expect((await get(`mine/${W}`)).parts.map((x: any) => x.title)).toEqual(['Kết quả', 'Khó khăn'])
      await as('binh'); expect((await get(`mine/${W}`)).parts.map((x: any) => x.title)).toEqual(['Số liệu'])
    })
    it('refuses empty, repeated or too many headings', async () => {
      for (const sections of [[''], ['A', 'a'], Array.from({ length: 9 }, (_, i) => `M${i}`), 'A', [1]]) expect((await put('settings/sections/', { kind: 'week', sections })).status, JSON.stringify(sections)).toBe(400)
    })
  })

  describe('Check-in', () => {
    const C = `checkin/?date=${FRI}`, T = `checkin/team/?date=${FRI}`
    beforeEach(async () => { await as('lead'); ok(await duty(['anna', 'binh'], 'checkin', true)) })
    it('is a link and a text; the Leader reads it, nobody else does, and no report changes', async () => {
      await as('anna'); expect(await due()).toMatchObject({ count: 1, checkin: { writes: true, due: true } })
      expect(await get(C)).toMatchObject({ state: 'due', link: '', text: '', sent: null, leader: { id: emp.lead } })
      expect(ok(await post(C, { link: LINK, text: ' Xong 5 ảnh ' }))).toMatchObject({ state: 'sent', sent: { link: LINK, text: 'Xong 5 ảnh' } }); expect(await due()).toMatchObject({ count: 0, checkin: { due: false } })
      await as('lead'); expect((await get(T)).rows).toMatchObject([{ person: { id: emp.anna }, sent: { link: LINK } }, { person: { id: emp.binh }, sent: null, state: 'due' }])
      expect((await t.db.query('SELECT 1 FROM report_domain_paper')).rows).toHaveLength(0)
      await as('tlead'); expect((await get(T)).rows).toEqual([]); for (const who of ['hr', 'binh']) { await as(who); expect((await t.client.get(B + T)).status, who).toBe(403) }
    })
    it('takes only web links and needs a text', async () => {
      await as('anna')
      for (const [link, text] of [['javascript:alert(1)', 'a'], ['docs.google.com/x', 'a'], ['https://x', 'a'], ['https://a b.com', 'a'], [LINK, '  '], [LINK, 'x'.repeat(5001)], [5, 'a']]) expect((await post(C, { link, text })).status, String(link)).toBe(400)
    })
    it('may be changed the same day; a missed day can be made up once; days to come are refused', async () => {
      await as('anna'); ok(await post(C, { link: LINK, text: 'A' })); expect(ok(await post(C, { link: LINK, text: 'B' })).sent.text).toBe('B')
      clock('2026-12-19'); await as('anna'); expect((await post(C, { link: LINK, text: 'C' })).status).toBe(409); expect(await get('checkin/?date=2026-12-19')).toMatchObject({ link: LINK, text: '' })
      await as('binh'); expect(await get(C)).toMatchObject({ state: 'missing' }); expect(ok(await post(C, { link: LINK, text: 'bù' })).state).toBe('late'); expect((await post(C, { link: LINK, text: 'nữa' })).status).toBe(409)
      expect((await t.client.get(`${B}checkin/?date=${SUN}`)).status).toBe(400)
    })
    it('is refused to who was not asked, and forgotten once unticked', async () => {
      await as('gg'); expect((await t.client.get(B + C)).status).toBe(403); expect((await post(C, { link: LINK, text: 'a' })).status).toBe(403)
      await as('lead'); ok(await duty(['binh'], 'checkin', false)); expect((await get(T)).rows.map((r: any) => r.person.id)).toEqual([emp.anna]); await as('binh'); expect(await due()).toMatchObject({ count: 0, checkin: { writes: false } })
    })
    it('is not owed on Sunday', async () => {
      clock(SUN); await as('anna'); expect(await due()).toMatchObject({ checkin: { writes: true, due: false } }); expect((await get(`checkin/?date=${SUN}`)).state).toBe('off')
    })
    it('a reminder goes to who has not sent, once an hour', async () => {
      await as('anna'); ok(await post(C, { link: LINK, text: 'A' })); await as('lead')
      for (let i = 0; i < 2; i++) ok(await post(`checkin/team/remind/?date=${FRI}`, { ids: [emp.anna, emp.binh, emp.gg] }))
      expect(await inbox('binh')).toEqual([{ title: '⏰ Nhắc gửi Check-in', target_type: 'checkin' }]); expect(await inbox('anna')).toEqual([]); expect(await inbox('gg')).toEqual([])
    })
  })

  describe('the writer chooses who receives it', () => {
    const write = (body: object, at = W) => put(`mine/${at}`, { mode: 'text', text: 'Xong', ...body })
    it('without the Leader: they see that it was sent, not what it says', async () => {
      await as('anna'); ok(await write({ also: [emp.chi], to_leader: false })); ok(await post(`mine/send/${W}`)); expect(await get(`mine/${W}`)).toMatchObject({ to_leader: false, also: [{ id: emp.chi }] })
      const id = (await t.db.query<any>('SELECT uuid FROM report_domain_paper')).rows[0].uuid
      await as('lead'); expect(await row('anna')).toMatchObject({ state: 'sent', withheld: true, report: null }); expect((await row('anna')).sent_at).toBeTruthy(); expect((await t.client.get(`${B}open/${id}/`)).status).toBe(404)
      await as('chi'); expect((await row('anna')).report.text).toBe('Xong')
      await as('anna'); ok(await write({ to_leader: true })); await as('lead'); expect((await row('anna')).report.text).toBe('Xong')
    })
    it('needs at least one person, before and after it is sent', async () => {
      await as('anna'); ok(await write({ to_leader: false })); expect((await post(`mine/send/${W}`)).status).toBe(400)
      ok(await write({ to_leader: true })); ok(await post(`mine/send/${W}`)); expect((await write({ to_leader: false })).status).toBe(400); expect((await write({ to_leader: 'no' })).status).toBe(400)
    })
    it('starts with the people of last time; what they were sent before does not change', async () => {
      const last = '?kind=week&date=2026-12-07'
      await as('anna'); ok(await write({ also: [emp.chi], to_leader: false }, last)); ok(await post(`mine/send/${last}`))
      expect(await get(`mine/${W}`)).toMatchObject({ to_leader: false, also: [{ id: emp.chi }] }); ok(await write({})); ok(await post(`mine/send/${W}`))
      await as('chi'); expect((await row('anna')).report.text).toBe('Xong'); expect(await inbox('chi')).toHaveLength(2)
      await as('anna'); ok(await write({ also: [], to_leader: true })); await as('chi'); expect(await row('anna')).toBeUndefined(); expect(await row('anna', `team/${last}`)).toBeTruthy()
    })
    it('Ads / Test: the same, and the choice stays for the following days', async () => {
      const R = `?kind=ads&date=${FRI}`, seen = async () => (await get(`role/team/${R}`)).rows.find((r: any) => r.person.id === emp.gg)
      await as('gg'); expect((await get(`role/${R}`)).recipients).toMatchObject([{ id: emp.lead, fixed: false }]); ok(await put('role/also/?kind=ads', { ids: [], to_leader: false }))
      expect((await post(`role/send/${R}`, { text: 'A', pictures: [] })).status).toBe(400)
      ok(await put('role/also/?kind=ads', { ids: [emp.anna], to_leader: false })); expect(ok(await post(`role/send/${R}`, { text: 'A', pictures: [] })).recipients.map((x: any) => x.id)).toEqual([emp.anna])
      await as('lead'); expect(await seen()).toMatchObject({ state: 'sent', report: null, withheld: true }); await as('anna'); expect((await seen()).report.text).toBe('A')
      await as('gg'); expect((await put('role/also/?kind=ads', { ids: [], to_leader: false })).status).toBe(400)
      ok(await put('role/also/?kind=ads', { ids: [], to_leader: true })); await as('lead'); expect((await seen()).report.text).toBe('A')
    })
  })
})
