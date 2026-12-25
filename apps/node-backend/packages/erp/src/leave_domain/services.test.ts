// Service-level checks of leave_domain/services.py, routing.py and access.py, mirroring the flows of tests.py,
// test_half_days.py and test_approver_routing.py (whose HTTP halves are ported with views.ts). dashboard_domain
// notifications are stubbed here so the leave rules can be checked on their own.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type AuthUser, authUser, userById } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'

const sent: any[] = []
vi.mock('../dashboard_domain/services.js', () => ({
  notify: async (o: any) => { sent.push({ to: o.recipient.uuid, key: o.deduplication_key, title: o.title }) },
  notify_many: async (o: any) => { for (const r of o.recipients) sent.push({ to: r.uuid, key: o.key_prefix ? `${o.key_prefix}:${r.uuid}` : null, title: o.title }) },
}))

const { create_leave_request, review_leave_request, update_leave_request, attendance_projection, adjust_attendance, month_bounds } = await import('./services.js')
const { approval_options } = await import('./routing.js')
const { visible_leave_queryset, leave_requests, can_review_request } = await import('./access.js')
const { AttendanceRowSerializer, LeaveRequestSerializer, LeaveRequestCreateSerializer, LeaveReviewSerializer } = await import('./serializers.js')

const STAFF = ['leave_domain.submit_leave_request', 'leave_domain.view_own_leave_request']
const LEADER = [...STAFF, 'leave_domain.review_team_leave_request']
const CEO = [...STAFF, 'leave_domain.review_leader_leave_request']
const HR = [...STAFF, 'leave_domain.view_company_attendance', 'leave_domain.adjust_company_attendance']

describe('leave services', () => {
  let t: TestApp
  let staff: AuthUser, leader: AuthUser, ceo: AuthUser, hr: AuthUser, staffEmp: string, leaderEmp: string, ceoEmp: string
  const user = async (id: number) => authUser(t.db, (await userById(t.db, id))!)

  beforeEach(async () => {
    sent.length = 0
    t = await erpTestApp([])
    t.rt.now = () => new Date('2026-10-01T03:00:00Z')
    const team = await makeTeam(t.db, { code: 'T1', name: 'Team 1' })
    const ids = {
      staff: await makeUser(t.db, { username: 'staff.demo', perms: STAFF }), leader: await makeUser(t.db, { username: 'leader.demo', perms: LEADER }),
      ceo: await makeUser(t.db, { username: 'ceo.demo', perms: CEO }), hr: await makeUser(t.db, { username: 'hr.demo', perms: HR }),
    }
    staffEmp = await makeEmployee(t.db, { code: 'STF01', userId: ids.staff, teamId: team, name: 'Nhân sự A' })
    leaderEmp = await makeEmployee(t.db, { code: 'LDR01', userId: ids.leader, teamId: team })
    ceoEmp = await makeEmployee(t.db, { code: 'CEO01', userId: ids.ceo })
    await makeEmployee(t.db, { code: 'HR01', userId: ids.hr })
    await makeLeader(t.db, team, leaderEmp)
    staff = await user(ids.staff); leader = await user(ids.leader); ceo = await user(ids.ceo); hr = await user(ids.hr)
  })

  const submit = (actor: AuthUser, start = '2026-10-03', end = '2026-10-03', a = 'am', b = 'am') =>
    t.run(() => create_leave_request({ actor, ...LeaveRequestCreateSerializer({ start_date: start, end_date: end, start_period: a, end_period: b, reason: 'Private medical reason' }) }))

  it('routes staff to their Leader and Leaders to the CEO', async () => {
    const [route, approvers] = await t.run(() => approval_options(staff))
    expect([route, approvers.map(e => e.uuid)]).toEqual(['team', [leaderEmp]])
    const [lroute, lapprovers] = await t.run(() => approval_options(leader))
    expect([lroute, lapprovers.map(e => e.uuid)]).toEqual(['ceo', [ceoEmp]])
  })

  it('two distinct halves allowed, same half blocked, leader approves, saturday projection', async () => {
    const first = await submit(staff)
    expect(first.assigned_approver_id).toBe(leaderEmp)
    expect(sent).toEqual([{ to: leaderEmp, key: `leave-created:${first.uuid}:${leaderEmp}`, title: 'Đơn xin nghỉ cần duyệt' }])
    await expect(submit(staff)).rejects.toMatchObject({ status: 400, data: { dates: ['Khoảng nghỉ bị trùng với một đơn đang chờ hoặc đã duyệt.'] } })
    await submit(staff, '2026-10-03', '2026-10-03', 'pm', 'pm')
    expect(await t.run(() => can_review_request(ceo, first))).toBe(false)
    const reviewed = await t.run(() => review_leave_request({ actor: leader, leave_request: first, ...LeaveReviewSerializer({ decision: 'approved' }) }))
    expect([reviewed.status, reviewed.version, reviewed.reviewer_id]).toEqual(['approved', 2, leader.id])
    await expect(t.run(() => review_leave_request({ actor: leader, leave_request: reviewed, decision: 'approved' }))).rejects.toMatchObject({ status: 400, data: { status: ['Đơn này đã được xử lý.'] } })
    const rows = (await t.run(() => attendance_projection('2026-10'))).map(AttendanceRowSerializer)
    const row = rows.find(r => r.employee_code === 'STF01')!
    expect([row.scheduled_workdays, row.approved_leave_days, row.projected_workdays]).toEqual([27, 0.5, 26.5])
    const data = await t.run(() => LeaveRequestSerializer(reviewed, { user: staff }))
    expect(Object.keys(data)).toEqual(['uuid', 'requester_code', 'requester_name', 'team_name', 'start_date', 'end_date', 'start_period', 'end_period',
      'reason', 'status', 'status_label', 'reviewer_name', 'approver_uuid', 'approver_name', 'hr_follower_uuid', 'hr_follower_uuids', 'hr_follower_name', 'kind', 'late_minutes', 'review_note', 'reviewed_at', 'version', 'can_review',
      'can_edit', 'can_cancel', 'cancelled_by_name', 'cancelled_at', 'cancel_note', 'created_at', 'updated_at'])
    expect(data).toMatchObject({ requester_code: 'STF01', team_name: 'Team 1', status_label: 'Đã duyệt', reviewer_name: 'LDR01', can_review: false, can_edit: false })
    expect(data.reviewed_at).toBe('2026-10-01T10:00:00+07:00')
  })

  it('cross month periods count half a day in each month', async () => {
    const lr = await submit(staff, '2026-09-30', '2026-10-01', 'pm', 'am')
    await t.run(() => review_leave_request({ actor: leader, leave_request: lr, decision: 'approved' }))
    for (const month of ['2026-09', '2026-10']) {
      const row = (await t.run(() => attendance_projection(month))).map(AttendanceRowSerializer).find(r => r.employee_code === 'STF01')!
      expect(row.approved_leave_days).toBe(0.5)
    }
  })

  it('visibility: own requests, Leader sees the Team, CEO only Leaders', async () => {
    const own = await submit(staff)
    const lead = await submit(leader)
    const ids = async (u: AuthUser) => (await t.run(async () => leave_requests(await visible_leave_queryset(u)))).map(r => r.uuid).sort()
    expect(await ids(staff)).toEqual([own.uuid])
    expect(await ids(leader)).toEqual([own.uuid, lead.uuid].sort())
    expect(await ids(ceo)).toEqual([lead.uuid])
    expect(await ids(hr)).toEqual([])
  })

  it('edit keeps version checks and re-routes only when the approver changes', async () => {
    const lr = await submit(staff)
    await expect(t.run(() => update_leave_request({ actor: staff, leave_request: lr, start_date: '2026-10-05', end_date: '2026-10-05', reason: 'x', expected_version: 2 })))
      .rejects.toMatchObject({ status: 400, data: { expected_version: ['Đơn đã thay đổi. Hãy tải lại trước khi sửa.'] } })
    const updated = await t.run(() => update_leave_request({ actor: staff, leave_request: lr, start_date: '2026-10-05', end_date: '2026-10-05', reason: 'x', expected_version: 1 }))
    expect([updated.version, updated.start_date, updated.assigned_approver_id]).toEqual([2, '2026-10-05', leaderEmp])
    expect(sent.length).toBe(1)
    await expect(t.run(() => update_leave_request({ actor: leader, leave_request: updated, start_date: '2026-10-05', end_date: '2026-10-05', reason: 'x', expected_version: 2 })))
      .rejects.toMatchObject({ status: 403, data: 'Chỉ đơn của bạn đang Chờ duyệt mới có thể sửa.' })
  })

  it('HR adjustment, holidays and invalid month', async () => {
    await t.db.query(`INSERT INTO leave_domain_publicholiday (created_at, updated_at, uuid, date, name, source, is_active)
      VALUES (now(), now(), gen_random_uuid(), '2026-04-30', 'Giải phóng miền Nam', '', true), (now(), now(), gen_random_uuid(), '2026-05-01', 'Quốc tế lao động', '', true)`)
    const row = AttendanceRowSerializer(await t.run(() => adjust_attendance({ actor: hr, employee_uuid: staffEmp, month: '2026-09', days: -1, reason: 'Điều chỉnh công thực tế' })))
    expect([row.adjustment_days, row.adjustment_reason, row.projected_workdays]).toEqual([-1, 'Điều chỉnh công thực tế', 25])
    const april = (await t.run(() => attendance_projection('2026-04'))).map(AttendanceRowSerializer).find(r => r.employee_code === 'STF01')!
    expect([april.public_holiday_days, april.scheduled_workdays]).toEqual([1, 25])
    expect(() => month_bounds('2026-13')).toThrow()
    expect(() => month_bounds('bad')).toThrow()
    expect(month_bounds('2028-02')).toEqual(['2028-02-01', '2028-02-29'])
  })
})
