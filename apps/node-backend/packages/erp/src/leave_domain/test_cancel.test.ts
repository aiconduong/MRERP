// Hủy đơn (user approved the mockup 18/12/2026): people cancel their own requests; the approver and the HR follower
// cancel an approved one with a reason. "Today" is Thursday 18/03/2027; Bảng công and Lịch sử follow at once.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'

const sent: { to: string; title: string; body: string }[] = []
vi.mock('../dashboard_domain/services.js', () => ({
  notify: async (o: any) => { sent.push({ to: o.recipient.uuid, title: o.title, body: o.body }) },
  notify_many: async (o: any) => { for (const r of await o.recipients) sent.push({ to: r.uuid, title: o.title, body: o.body }) },
}))
const { register } = await import('./urls.js')
const { register: clock } = await import('../clock_domain/urls.js')

const R = '/api/v1/leave/requests/', G = '/api/v1/leave/remote-grants/', B = '/api/v1/attendance-clock'
const PHONE = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' }

describe('Hủy đơn', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as = (k: string) => t.client.login(uid[k])
  const TODAY = '2027-03-18T10:00:00+07:00'
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(TODAY) }) })
  afterAll(() => { vi.useRealTimers() })

  /** A request of `who`, sent through the API; approved by the Leader unless told otherwise. Returns its uuid. */
  async function ask(who: string, date: string, o: { kind?: string; minutes?: number; half?: 'am' | 'pm'; decide?: boolean } = {}) {
    await as(who)
    const r = await t.client.post(R, { kind: o.kind ?? 'leave', start_date: date, end_date: date, reason: 'Việc gia đình', ...(o.half ? { start_period: o.half, end_period: o.half } : {}), ...(o.minutes ? { late_minutes: o.minutes } : {}) })
    expect(r.status).toBe(201)
    if (o.decide !== false) { await as('lead'); expect((await t.client.post(`${R}${r.json.uuid}/review/`, { decision: 'approved' })).status).toBe(200) }
    sent.length = 0
    return r.json.uuid as string
  }
  async function punch(who: string, date: string, from: string, to: string) {
    for (const [type, at] of [['in', from], ['out', to]]) { vi.setSystemTime(new Date(`${date}T${at}:00+07:00`)); await as(who); expect((await t.client.post(`${B}/punch/`, { type }, PHONE)).status).toBe(201) }
    vi.setSystemTime(new Date(TODAY))
  }
  const one = async (who: string, id: string) => { await as(who); return (await t.client.get(`${R}${id}/`)).json }
  const effect = async (who: string, id: string) => { await as(who); return (await t.client.get(`${R}${id}/cancel/`)).json }
  const cancel = async (who: string, id: string, note = '', version?: number) => { const l = await one(who, id); return t.client.post(`${R}${id}/cancel/`, { note, expected_version: version ?? l.version }) }
  const mark = async (who: string, date: string) => { await as('hr'); return (await t.client.get(`${B}/sheet/?month=${date.slice(0, 7)}`)).json.rows.find((r: any) => r.id === emp[who]).cells[date]?.mark ?? '' }
  const month = async (who: string) => { await as(who); return (await t.client.get(`${B}/my-month/?month=2027-03`)).json }

  beforeEach(async () => {
    sent.length = 0
    t = await erpTestApp([register, clock])
    t.rt.now = () => new Date()
    const a = await makeTeam(t.db, { code: 'TA' }), b = await makeTeam(t.db, { code: 'TB' })
    const make = async (k: string, code: string, o: { groups: string[]; team?: string; rank?: string; status?: string }) => {
      uid[k] = await makeUser(t.db, { username: k, groups: o.groups })
      emp[k] = await makeEmployee(t.db, { code, userId: uid[k], name: k, teamId: o.team ?? null, rank: o.rank, status: o.status })
    }
    await make('ceo', 'MRE001', { groups: ['People CEO'], rank: 'ceo' })
    await make('hr', 'MRE054', { groups: ['People HR'] })
    await make('hr2', 'MRE055', { groups: ['People HR'] })
    await make('lead', 'MRE010', { groups: ['People Leader'], team: a })
    await make('other', 'MRE011', { groups: ['People Leader'], team: b })
    await make('anna', 'MRE020', { groups: ['People Staff'], team: a })
    await make('mate', 'MRE021', { groups: ['People Staff'], team: a })
    await makeLeader(t.db, a, emp.lead); await makeLeader(t.db, b, emp.other)
    await as('hr'); expect((await t.client.put(`${B}/config/`, { ip_prefixes: '127.0.0.1' })).status).toBe(200)
  })

  it('a waiting request: the sender cancels it at once, nobody reviews it any more and the day is free again', async () => {
    const id = await ask('anna', '2027-03-25', { decide: false })
    expect(await one('lead', id)).toMatchObject({ can_review: true, can_cancel: false }) // the approver says yes or no instead
    expect(await one('anna', id)).toMatchObject({ can_edit: true, can_cancel: true })
    expect(await effect('anna', id)).toEqual({ effect: null })
    const r = await cancel('anna', id)
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ status: 'cancelled', status_label: 'Đã hủy', cancelled_by_name: 'anna', cancel_note: '', can_edit: false, can_cancel: false, can_review: false, version: 2 })
    expect(r.json.cancelled_at).toBeTruthy()
    expect(sent).toEqual([])
    await as('lead'); expect((await t.client.post(`${R}${id}/review/`, { decision: 'approved' })).status).toBe(400)
    await ask('anna', '2027-03-25', { decide: false })
    expect((await cancel('anna', id)).status).toBe(403) // once only
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'leave.request.cancelled'")).rows).toHaveLength(1)
  })

  it('an approved leave still to come gives its day back; the approver and HR are told', async () => {
    const id = await ask('anna', '2027-03-23')
    expect(await mark('anna', '2027-03-23')).toBe('P')
    const left = (await month('anna')).summary.leave_left
    expect(await effect('anna', id)).toEqual({ effect: { refund: 1 } })
    expect((await cancel('anna', id)).status).toBe(200)
    expect(sent).toHaveLength(3)
    expect(sent).toEqual(expect.arrayContaining([
      { to: emp.lead, title: 'Đơn nghỉ đã hủy', body: 'anna: 2027-03-23 – 2027-03-23' },
      { to: emp.hr, title: 'Đơn nghỉ đã hủy', body: 'anna: 2027-03-23 – 2027-03-23' },
      { to: emp.hr2, title: 'Đơn nghỉ đã hủy', body: 'anna: 2027-03-23 – 2027-03-23' }]))
    expect(await mark('anna', '2027-03-23')).toBe('')
    expect((await month('anna')).summary).toMatchObject({ leave: 0, leave_left: left + 1 })
  })

  it('a past leave: KP when the person was really off, nothing to change when they came to work', async () => {
    const off = await ask('anna', '2027-03-16'), worked = await ask('anna', '2027-03-17')
    await punch('anna', '2027-03-17', '07:55', '17:31')
    expect([await mark('anna', '2027-03-16'), await mark('anna', '2027-03-17')]).toEqual(['P', 'x'])
    expect(await effect('anna', off)).toEqual({ effect: { unpermitted: true } })
    expect(await effect('anna', worked)).toEqual({ effect: null })
    expect((await cancel('anna', off)).status).toBe(200); expect((await cancel('anna', worked)).status).toBe(200)
    expect([await mark('anna', '2027-03-16'), await mark('anna', '2027-03-17')]).toEqual(['KP', 'x'])
    expect((await month('anna')).days.find((d: any) => d.date === '2027-03-16')).toMatchObject({ leave: null, absent_np: true })
  })

  it('half a day: refunded when the whole day was worked, không phép when that half was really off', async () => {
    const off = await ask('anna', '2027-03-16', { half: 'am' }), worked = await ask('anna', '2027-03-17', { half: 'am' })
    await punch('anna', '2027-03-16', '13:28', '17:31'); await punch('anna', '2027-03-17', '07:55', '17:31')
    expect(await effect('anna', off)).toEqual({ effect: { unpermitted: true } })
    expect(await effect('anna', worked)).toEqual({ effect: { refund: 0.5 } })
    await cancel('anna', worked)
    expect(await mark('anna', '2027-03-17')).toBe('x')
  })

  it('a late or early day loses its permission; a request that changed nothing says nothing', async () => {
    const late = await ask('anna', '2027-03-16', { kind: 'late', minutes: 30 }), early = await ask('anna', '2027-03-17', { kind: 'early', minutes: 30 })
    const coming = await ask('anna', '2027-03-22', { kind: 'late', minutes: 30 })
    await punch('anna', '2027-03-16', '08:30', '17:31'); await punch('anna', '2027-03-17', '07:55', '17:00')
    expect([await mark('anna', '2027-03-16'), await mark('anna', '2027-03-17')]).toEqual(['m', 's'])
    for (const [id, want] of [[late, { unpermitted: true }], [early, { unpermitted: true }], [coming, null]] as const) { expect(await effect('anna', id)).toEqual({ effect: want }); expect((await cancel('anna', id)).status).toBe(200) }
    expect([await mark('anna', '2027-03-16'), await mark('anna', '2027-03-17')]).toEqual(['mk', 'sk'])
  })

  it('the approver and the HR follower cancel an approved one with a reason; nobody else can', async () => {
    const id = await ask('anna', '2027-03-23')
    for (const k of ['other', 'mate']) { await as(k); expect((await t.client.post(`${R}${id}/cancel/`, { note: 'xyz', expected_version: 2 })).status).toBe(404); expect((await t.client.get(`${R}${id}/cancel/`)).status).toBe(404) }
    expect((await one('lead', id)).can_cancel).toBe(true)
    expect((await cancel('lead', id, '  ')).status).toBe(400)
    expect((await cancel('lead', id, 'Đơn gửi nhầm ngày')).json).toMatchObject({ status: 'cancelled', cancelled_by_name: 'lead', cancel_note: 'Đơn gửi nhầm ngày' })
    expect(sent).toEqual([{ to: emp.anna, title: 'Đơn nghỉ đã hủy', body: 'lead: Đơn gửi nhầm ngày' }])
    const second = await ask('anna', '2027-03-24')
    expect((await one('hr', second)).can_cancel).toBe(true)
    expect((await cancel('hr', second, 'Hôm đó vẫn đi làm')).status).toBe(200)
    const waiting = await ask('anna', '2027-03-26', { decide: false })
    expect((await cancel('hr', waiting, 'abc')).status).toBe(403)
  })

  it('a request of an earlier month stays, for everyone; an old version is refused', async () => {
    const old = await ask('anna', '2027-02-26'), id = await ask('anna', '2027-03-23')
    for (const k of ['anna', 'lead', 'hr']) { expect((await one(k, old)).can_cancel).toBe(false); expect((await cancel(k, old, 'abc')).status).toBe(403) }
    expect((await cancel('anna', id, '', 1)).status).toBe(400)
    expect((await one('anna', id)).status).toBe('approved')
  })

  it('a remote day: cancelled only before it comes, and it can be confirmed again', async () => {
    const confirm = (d: string) => t.client.post(R, { kind: 'remote', start_date: d, end_date: d, reason: 'Việc gia đình' })
    for (const d of ['2027-03-18', '2027-03-19']) { await as('lead'); expect((await t.client.post(G, { employee_code: 'MRE020', date: d })).status).toBe(201) }
    await as('anna')
    const today = (await confirm('2027-03-18')).json, next = (await confirm('2027-03-19')).json
    expect([today.can_cancel, next.can_cancel]).toEqual([false, true])
    expect((await cancel('anna', today.uuid)).status).toBe(403)
    expect((await cancel('anna', next.uuid)).status).toBe(200)
    expect((await t.client.get(G)).json.mine).toMatchObject([{ date: '2027-03-18', used: true }, { date: '2027-03-19', used: false }])
    expect((await confirm('2027-03-19')).status).toBe(201)
  })
})
