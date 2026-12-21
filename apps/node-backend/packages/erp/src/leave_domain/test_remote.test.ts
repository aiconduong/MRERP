// ADR-0164: Làm remote. The Leader (or HR / CEO) opens a day for one person first; only then can that person confirm
// a remote day in "Xin phép". The confirmation is approved at once, by the one who opened it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'

const sent: { to: string; title: string; body: string }[] = []
vi.mock('../dashboard_domain/services.js', () => ({
  notify: async (o: any) => { sent.push({ to: o.recipient.uuid, title: o.title, body: o.body }) },
  notify_many: async (o: any) => { for (const r of await o.recipients) sent.push({ to: r.uuid, title: o.title, body: o.body }) },
}))
const { register } = await import('./urls.js')

const G = '/api/v1/leave/remote-grants/', R = '/api/v1/leave/requests/'

describe('Làm remote', () => {
  let t: TestApp
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as = (k: string) => t.client.login(uid[k])
  const open = (code: string, date: string, period?: string) => t.client.post(G, { employee_code: code, date, ...(period ? { period } : {}) })
  const confirm = (date: string, part?: string) => t.client.post(R, { kind: 'remote', start_date: date, end_date: date, reason: 'Việc gia đình', ...(part ? { start_period: part, end_period: part } : {}) })

  beforeEach(async () => {
    sent.length = 0
    t = await erpTestApp([register])
    t.rt.now = () => new Date('2027-03-17T03:00:00Z') // Wednesday 17/03/2027, 10:00 in Vietnam
    const a = await makeTeam(t.db, { code: 'TA' }), b = await makeTeam(t.db, { code: 'TB' })
    const make = async (k: string, code: string, o: { groups: string[]; team?: string; rank?: string }) => {
      uid[k] = await makeUser(t.db, { username: k, groups: o.groups })
      emp[k] = await makeEmployee(t.db, { code, userId: uid[k], name: k, teamId: o.team ?? null, rank: o.rank })
    }
    await make('ceo', 'MRE001', { groups: ['People CEO'], rank: 'ceo' })
    await make('hr', 'MRE054', { groups: ['People HR'] })
    await make('lead', 'MRE010', { groups: ['People Leader'], team: a })
    await make('anna', 'MRE020', { groups: ['People Staff'], team: a })
    await make('binh', 'MRE030', { groups: ['People Staff'], team: b })
    await makeLeader(t.db, a, emp.lead)
  })

  it('the Leader opens a day; the person then confirms it and it is approved at once', async () => {
    await as('anna')
    expect((await t.client.get(G)).json).toEqual({ can_grant: false, mine: [], given: [], people: [] })
    expect((await confirm('2027-03-19')).status).toBe(400) // nothing opened yet

    await as('lead')
    const lead = (await t.client.get(G)).json
    expect(lead.can_grant).toBe(true)
    expect(lead.people).toEqual([{ code: 'MRE020', name: 'anna' }]) // own Team, not oneself
    expect((await open('MRE020', '2027-03-19')).status).toBe(201)
    expect(sent).toEqual([{ to: emp.anna, title: 'Bạn được mở làm remote', body: '19/03 · vào Xin phép để xác nhận' }])

    await as('anna')
    const mine = (await t.client.get(G)).json.mine
    expect(mine).toMatchObject([{ employee_code: 'MRE020', date: '2027-03-19', by_name: 'lead', used: false }])
    sent.length = 0
    const done = await confirm('2027-03-19')
    expect(done.status).toBe(201)
    expect(done.json).toMatchObject({ kind: 'remote', status: 'approved', start_date: '2027-03-19', end_date: '2027-03-19', start_period: 'am', end_period: 'pm',
      late_minutes: null, approver_name: 'lead', reviewer_name: 'lead', hr_follower_name: 'hr', can_edit: false })
    expect(sent).toEqual([{ to: emp.hr, title: 'Đơn làm remote mới (theo dõi)', body: 'anna: 19/03' }])
    expect((await t.client.get(G)).json.mine).toMatchObject([{ date: '2027-03-19', used: true }])
    expect((await confirm('2027-03-19')).status).toBe(400) // once only
  })

  it('a day opened for someone else, or another day, does not count', async () => {
    await as('hr')
    expect((await open('MRE030', '2027-03-19')).status).toBe(201)
    await as('anna')
    expect((await confirm('2027-03-19')).status).toBe(400)
    await as('binh')
    expect((await confirm('2027-03-20')).status).toBe(400)
    expect((await t.client.post(R, { kind: 'remote', start_date: '2027-03-19', end_date: '2027-03-20', reason: 'x' })).status).toBe(400)
    expect((await confirm('2027-03-19')).status).toBe(201)
  })

  it('who may open: the Leader for their Team, HR and CEO for anyone; never for oneself, never without the role', async () => {
    await as('anna')
    expect((await open('MRE020', '2027-03-19')).status).toBe(403)
    expect((await open('MRE010', '2027-03-19')).status).toBe(403)
    await as('lead')
    expect((await open('MRE030', '2027-03-19')).status).toBe(403) // another Team
    expect((await open('MRE010', '2027-03-19')).status).toBe(403) // oneself
    await as('hr')
    expect((await open('MRE054', '2027-03-19')).status).toBe(403)
    expect((await open('MRE010', '2027-03-19')).status).toBe(201)
    expect((await t.client.get(G)).json.people.map((p: any) => p.code)).toEqual(['MRE010', 'MRE020', 'MRE030'])
    await as('ceo')
    expect((await open('MRE054', '2027-03-19')).status).toBe(201)
    expect((await t.db.query('SELECT 1 FROM leave_domain_remotegrant')).rows).toHaveLength(2)
  })

  it('only today or later, not a Sunday, at most 60 days ahead, one opening per person and day', async () => {
    await as('lead')
    expect((await open('MRE020', '2027-03-16')).status).toBe(400)
    expect((await open('MRE020', '2027-03-21')).status).toBe(400) // Sunday
    expect((await open('MRE020', '2027-06-01')).status).toBe(400)
    expect((await open('MRE020', 'abc')).status).toBe(400)
    expect((await open('MRE999', '2027-03-19')).status).toBe(403)
    expect((await open('MRE020', '2027-03-17')).status).toBe(201)
    expect((await open('MRE020', '2027-03-17')).status).toBe(409)
  })

  it('an opening can be taken back until the person has confirmed it', async () => {
    await as('lead')
    await open('MRE020', '2027-03-19'); await open('MRE020', '2027-03-22')
    const [first, second] = (await t.client.get(G)).json.given
    expect([first.date, second.date]).toEqual(['2027-03-19', '2027-03-22'])
    await as('anna')
    expect((await t.client.delete(`${G}${second.uuid}/`)).status).toBe(403)
    expect((await confirm('2027-03-19')).status).toBe(201)
    await as('lead')
    sent.length = 0
    expect((await t.client.delete(`${G}${second.uuid}/`)).status).toBe(200)
    expect(sent).toEqual([{ to: emp.anna, title: 'Ngày làm remote đã thu hồi', body: '22/03' }])
    expect((await t.client.delete(`${G}${first.uuid}/`)).status).toBe(400) // already confirmed
    expect((await t.client.get(G)).json.given).toMatchObject([{ date: '2027-03-19', used: true }])
    await as('anna')
    expect((await confirm('2027-03-22')).status).toBe(400)
  })

  it('someone who no longer works here cannot open, be opened for, or confirm a day', async () => {
    await as('lead')
    await open('MRE020', '2027-03-19')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.anna])
    expect((await open('MRE020', '2027-03-22')).status).toBe(403)
    expect((await t.client.get(G)).json.people.map((p: any) => p.code)).toEqual([])
    await as('anna')
    expect((await t.client.get(G)).status).toBe(403)
    expect((await confirm('2027-03-19')).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.lead])
    await as('lead')
    expect((await t.client.get(G)).status).toBe(403)
    expect((await open('MRE020', '2027-03-23')).status).toBe(403)
  })
  it('half a day (user, 18/12/2026): a whole day opened may be used for one half', async () => {
    await as('lead')
    await open('MRE020', '2027-03-19')
    expect((await t.client.get(G)).json.given).toMatchObject([{ date: '2027-03-19', period: 'all', part: null }])
    await as('anna')
    sent.length = 0
    const done = await confirm('2027-03-19', 'pm')
    expect(done.status).toBe(201)
    expect(done.json).toMatchObject({ kind: 'remote', status: 'approved', start_period: 'pm', end_period: 'pm' })
    expect(sent).toEqual([{ to: emp.hr, title: 'Đơn làm remote mới (theo dõi)', body: 'anna: 19/03 · buổi chiều' }])
    expect((await confirm('2027-03-19', 'am')).status).toBe(400) // once only
    await as('lead') // the Leader sees the half that was confirmed
    expect((await t.client.get(G)).json.given).toMatchObject([{ period: 'all', part: 'pm', used: true }])
  })

  it('half a day: an opened half is confirmed as that half only; an unknown half is refused', async () => {
    await as('lead')
    expect((await open('MRE020', '2027-03-19', 'evening')).status).toBe(400)
    expect((await open('MRE020', '2027-03-19', 'am')).status).toBe(201)
    expect(sent.at(-1)).toMatchObject({ body: '19/03 · buổi sáng · vào Xin phép để xác nhận' })
    expect((await open('MRE020', '2027-03-19', 'pm')).status).toBe(409)
    await as('anna')
    expect((await t.client.get(G)).json.mine).toMatchObject([{ date: '2027-03-19', period: 'am', used: false }])
    for (const part of [undefined, 'pm']) {
      const no = await confirm('2027-03-19', part)
      expect(no.status).toBe(400)
      expect(JSON.stringify(no.json)).toContain('Ngày này chỉ mở buổi sáng')
    }
    expect((await t.client.post(R, { kind: 'remote', start_date: '2027-03-19', end_date: '2027-03-19', start_period: 'pm', end_period: 'am', reason: 'x' })).status).toBe(400)
    expect((await confirm('2027-03-19', 'am')).status).toBe(201)
  })
})
