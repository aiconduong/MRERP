// "Xin đi muộn" (17/12/2026): a second kind of request in the Xin nghỉ dialog. Same routing, HR follow-up and review as a
// leave, with how many minutes late; it is never leave: no công, no phép, no overlap with leave, whatever the answer.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type AuthUser, authUser, userById } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'

const sent: any[] = []
vi.mock('../dashboard_domain/services.js', () => ({
  notify: async (o: any) => { sent.push({ to: o.recipient.uuid, title: o.title, body: o.body }) },
  notify_many: async (o: any) => { for (const r of o.recipients) sent.push({ to: r.uuid, title: o.title, body: o.body }) },
}))

const { create_leave_request, review_leave_request, update_leave_request, attendance_projection } = await import('./services.js')
const { LeaveRequestSerializer, LeaveRequestCreateSerializer, LeaveRequestUpdateSerializer } = await import('./serializers.js')

const STAFF = ['leave_domain.submit_leave_request', 'leave_domain.view_own_leave_request']
const LEADER = [...STAFF, 'leave_domain.review_team_leave_request']

describe('late-arrival requests', () => {
  let t: TestApp
  let staff: AuthUser, leader: AuthUser, staffEmp: string, leaderEmp: string
  const user = async (id: number) => authUser(t.db, (await userById(t.db, id))!)

  beforeEach(async () => {
    sent.length = 0
    t = await erpTestApp([])
    t.rt.now = () => new Date('2026-12-17T03:00:00Z')
    const team = await makeTeam(t.db, { code: 'T1', name: 'Team 1' })
    const ids = { staff: await makeUser(t.db, { username: 'staff.demo', perms: STAFF }), leader: await makeUser(t.db, { username: 'leader.demo', perms: LEADER }) }
    staffEmp = await makeEmployee(t.db, { code: 'STF01', userId: ids.staff, teamId: team, name: 'Nhân sự A' })
    leaderEmp = await makeEmployee(t.db, { code: 'LDR01', userId: ids.leader, teamId: team })
    await makeLeader(t.db, team, leaderEmp)
    staff = await user(ids.staff); leader = await user(ids.leader)
  })

  const late = (data: Record<string, unknown> = {}) => t.run(() => create_leave_request({ actor: staff,
    ...LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'Con ốm', kind: 'late', late_minutes: 30, ...data }) }))
  const leave = (start = '2026-12-18', end = start) => t.run(() => create_leave_request({ actor: staff,
    ...LeaveRequestCreateSerializer({ start_date: start, end_date: end, reason: 'Việc gia đình' }) }))

  it('is stored and shown as a late request, routed to the Leader with its own title', async () => {
    const r = await late()
    expect(r).toMatchObject({ kind: 'late', late_minutes: 30, start_date: '2026-12-18', end_date: '2026-12-18', assigned_approver_id: leaderEmp })
    expect(await t.run(() => LeaveRequestSerializer(r, { user: staff }))).toMatchObject({ kind: 'late', late_minutes: 30, can_edit: true })
    expect(sent).toEqual([{ to: leaderEmp, title: 'Đơn xin đi muộn cần duyệt', body: '18/12 · muộn 30 phút' }])
    // a leave keeps kind "leave" and no minutes
    expect(await t.run(async () => LeaveRequestSerializer(await leave('2026-12-21'), { user: staff }))).toMatchObject({ kind: 'leave', late_minutes: null })
  })

  it('needs 1–480 whole minutes and one day; leave never takes minutes', () => {
    const bad = (data: Record<string, unknown>) => { try { LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'x', kind: 'late', ...data }); return null } catch (e: any) { return Object.keys(e.data) } }
    expect(bad({})).toEqual(['late_minutes'])
    expect(bad({ late_minutes: 0 })).toEqual(['late_minutes'])
    expect(bad({ late_minutes: 481 })).toEqual(['late_minutes'])
    expect(bad({ late_minutes: 30, end_date: '2026-12-19' })).toEqual(['end_date'])
    expect(bad({ late_minutes: 30, kind: 'sick' })).toEqual(['kind'])
    expect(LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'x', late_minutes: 30 })).toMatchObject({ kind: 'leave', late_minutes: null })
  })

  it('does not clash with a leave on the same day, but one late request a day', async () => {
    await leave('2026-12-18')
    await late()
    await expect(late({ late_minutes: 60 })).rejects.toMatchObject({ status: 400, data: { dates: ['Ngày này đã có đơn xin đi muộn đang chờ hoặc đã duyệt.'] } })
    await late({ start_date: '2026-12-19', end_date: '2026-12-19' })
  })

  it('approved or not, it is never leave in Bảng công', async () => {
    const r = await late()
    await t.run(() => review_leave_request({ actor: leader, leave_request: r, decision: 'approved' }))
    expect(sent.at(-1)).toMatchObject({ to: staffEmp, title: 'Đơn xin đi muộn đã được duyệt' })
    const row = (await t.run(() => attendance_projection('2026-12'))).find(x => x.employee_code === 'STF01')!
    expect(String(row.approved_leave_days)).toBe('0')
  })

  it('xin về sớm (17/12): the same with minutes early, its own title, one a day, never leave', async () => {
    const early = (data: Record<string, unknown> = {}) => t.run(() => create_leave_request({ actor: staff,
      ...LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'Việc gia đình', kind: 'early', late_minutes: 60, ...data }) }))
    const r = await early()
    expect(r).toMatchObject({ kind: 'early', late_minutes: 60, start_period: 'pm', end_period: 'pm' })
    expect(sent).toEqual([{ to: leaderEmp, title: 'Đơn xin về sớm cần duyệt', body: '18/12 · về sớm 60 phút' }])
    await late()                                   // a late request the same day is fine
    await expect(early({ late_minutes: 30 })).rejects.toMatchObject({ status: 400, data: { dates: ['Ngày này đã có đơn xin về sớm đang chờ hoặc đã duyệt.'] } })
    await t.run(() => review_leave_request({ actor: leader, leave_request: r, decision: 'rejected', note: 'Cuối tháng' }))
    expect(sent.at(-1)).toMatchObject({ to: staffEmp, title: 'Đơn xin về sớm bị từ chối' })
    const l2 = await late({ start_date: '2026-12-21', end_date: '2026-12-21' })
    await t.run(() => review_leave_request({ actor: leader, leave_request: l2, decision: 'approved' }))
    const row = (await t.run(() => attendance_projection('2026-12'))).find(x => x.employee_code === 'STF01')!
    expect(String(row.approved_leave_days)).toBe('0')
    expect(() => LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'x', kind: 'early' })).toThrow()
  })

  it('fewest minutes (22/12): về sớm 30, ra ngoài 15, đến muộn 1', () => {
    const ask = (kind: string, late_minutes: number) => () => LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'x', kind, late_minutes })
    for (const [kind, least] of [['early', 30], ['out', 15], ['late', 1]] as const) {
      expect(ask(kind, least)()).toMatchObject({ late_minutes: least })
      expect(ask(kind, least - 1)).toThrow()
    }
  })

  it('xin ra ngoài (18/12): minutes away, the whole day as its span, several a day, never leave', async () => {
    const out = (data: Record<string, unknown> = {}) => t.run(() => create_leave_request({ actor: staff,
      ...LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'Gặp khách, đối tác', kind: 'out', late_minutes: 90, start_period: 'pm', end_period: 'pm', ...data }) }))
    const r = await out()
    expect(r).toMatchObject({ kind: 'out', late_minutes: 90, start_period: 'am', end_period: 'pm' })
    expect(sent).toEqual([{ to: leaderEmp, title: 'Đơn xin ra ngoài cần duyệt', body: '18/12 · ra ngoài 90 phút' }])
    await out({ late_minutes: 30 })                  // a second one the same day is fine
    await leave('2026-12-18'); await late()           // and with a leave or a late request
    await t.run(() => review_leave_request({ actor: leader, leave_request: r, decision: 'approved' }))
    expect(sent.at(-1)).toMatchObject({ to: staffEmp, title: 'Đơn xin ra ngoài đã được duyệt' })
    expect(() => LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'x', kind: 'out' })).toThrow()
    expect(() => LeaveRequestCreateSerializer({ start_date: '2026-12-18', end_date: '2026-12-19', reason: 'x', kind: 'out', late_minutes: 30 })).toThrow()
    const row = (await t.run(() => attendance_projection('2026-12'))).find(x => x.employee_code === 'STF01')!
    expect(String(row.approved_leave_days)).toBe('0')
  })

  it('edit keeps the kind and changes the minutes', async () => {
    const r = await late()
    const u = await t.run(() => update_leave_request({ actor: staff, leave_request: r,
      ...LeaveRequestUpdateSerializer({ start_date: '2026-12-18', end_date: '2026-12-18', reason: 'Tắc đường', kind: 'late', late_minutes: 45, expected_version: 1 }) }))
    expect(u).toMatchObject({ kind: 'late', late_minutes: 45, reason: 'Tắc đường', version: 2 })
  })
})
