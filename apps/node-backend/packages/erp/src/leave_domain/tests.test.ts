// Port of leave_domain/tests.py (LeaveAttendanceApiTests): leave requests and attendance projection over HTTP.
import { beforeEach, describe, expect, it } from 'vitest'
import { type Seeded, rows, seeded } from './test_support_b.js'

describe('LeaveAttendanceApiTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const create_request = async (user?: number, start = '2026-09-07', end = '2026-09-08') => {
    await s.as(user ?? s.users.staff)
    return s.t.client.post('/api/v1/leave/requests/', { start_date: start, end_date: end, reason: 'Nghỉ việc cá nhân' })
  }
  const latest = async (action: string) =>
    (await rows(s.t, 'SELECT changes FROM people_domain_auditevent WHERE action = $1 ORDER BY created_at DESC LIMIT 1', [action]))[0]

  it('test_staff_can_submit_and_only_sees_own_requests', async () => {
    const response = await create_request()
    expect(response.status).toBe(201)
    expect(response.json.status).toBe('pending')
    expect(response.json).not.toHaveProperty('requester')
    await create_request(s.users.other, '2026-09-10', '2026-09-10')
    await s.as(s.users.staff)
    const listing = await s.t.client.get('/api/v1/leave/requests/')
    expect(listing.status).toBe(200)
    expect(listing.json.count).toBe(1)
    expect(listing.json.results[0].requester_code).toBe('STF01')
  })

  it('test_invalid_dates_and_overlap_are_rejected', async () => {
    expect((await create_request(undefined, '2026-09-09', '2026-09-08')).status).toBe(400)
    expect((await create_request()).status).toBe(201)
    expect((await create_request(undefined, '2026-09-08', '2026-09-09')).status).toBe(400)
  })

  it('test_staff_can_edit_only_own_pending_request', async () => {
    const created = await create_request(undefined, '2026-09-07', '2026-09-07')
    expect(created.json.can_edit).toBe(true)
    const response = await s.t.client.patch(`/api/v1/leave/requests/${created.json.uuid}/`, {
      start_date: '2026-09-08', end_date: '2026-09-09', reason: 'Lý do đã cập nhật', expected_version: created.json.version,
    })
    expect(response.status).toBe(200)
    expect(response.json.start_date).toBe('2026-09-08')
    expect(JSON.stringify((await latest('leave.request.updated')).changes)).not.toContain('Lý do đã cập nhật')
    await s.as(s.users.other)
    expect((await s.t.client.patch(`/api/v1/leave/requests/${created.json.uuid}/`, {
      start_date: '2026-09-10', end_date: '2026-09-10', reason: 'Không hợp lệ', expected_version: response.json.version,
    })).status).toBe(404)
  })

  it('test_processed_request_cannot_be_edited', async () => {
    const created = await create_request()
    await s.as(s.users.leader)
    await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })
    await s.as(s.users.staff)
    const response = await s.t.client.patch(`/api/v1/leave/requests/${created.json.uuid}/`, {
      start_date: '2026-09-09', end_date: '2026-09-09', reason: 'Muốn đổi', expected_version: 2,
    })
    expect(response.status).toBe(403)
  })

  it('test_edit_rejects_overlap_and_stale_version', async () => {
    const created = await create_request(undefined, '2026-09-07', '2026-09-07')
    await create_request(undefined, '2026-09-10', '2026-09-10')
    const endpoint = `/api/v1/leave/requests/${created.json.uuid}/`
    const payload: Record<string, unknown> = { start_date: '2026-09-10', end_date: '2026-09-10', reason: 'Bị trùng', expected_version: created.json.version }
    expect((await s.t.client.patch(endpoint, payload)).status).toBe(400)
    Object.assign(payload, { start_date: '2026-09-08', end_date: '2026-09-08', reason: 'Hợp lệ' })
    expect((await s.t.client.patch(endpoint, payload)).status).toBe(200)
    Object.assign(payload, { start_date: '2026-09-09', end_date: '2026-09-09', reason: 'Phiên bản cũ' })
    expect((await s.t.client.patch(endpoint, payload)).status).toBe(400)
  })

  it('test_leader_can_review_member_request_and_audit_is_minimal', async () => {
    const created = await create_request()
    await s.as(s.users.leader)
    const listing = await s.t.client.get('/api/v1/leave/requests/')
    expect(listing.json.count).toBe(1)
    expect(listing.json.results[0].can_review).toBe(true)
    const response = await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved', note: 'Đã bố trí công việc' })
    expect(response.status).toBe(200)
    expect(response.json.status).toBe('approved')
    const event = await latest('leave.request.reviewed')
    expect(event.changes.from).toBe('pending')
    expect(JSON.stringify(event.changes)).not.toContain('Nghỉ việc cá nhân')
  })

  it('test_leader_outside_team_cannot_see_or_review_request', async () => {
    const created = await create_request()
    await s.t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id)
      SELECT $1, id FROM auth_permission WHERE codename = 'review_team_leave_request'`, [s.users.other])
    await s.t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id)
      SELECT now(), now(), gen_random_uuid(), uuid, team_id FROM people_domain_employee WHERE uuid = $1`, [s.employees.other])
    await s.as(s.users.other)
    expect((await s.t.client.get('/api/v1/leave/requests/')).json.count).toBe(0)
    expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(404)
  })

  it('test_requester_cannot_review_own_request', async () => {
    const created = await create_request(s.users.leader)
    await s.as(s.users.leader)
    expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(403)
  })

  it('test_review_is_single_transition', async () => {
    const created = await create_request()
    await s.as(s.users.leader)
    const url = `/api/v1/leave/requests/${created.json.uuid}/review/`
    expect((await s.t.client.post(url, { decision: 'rejected' })).status).toBe(400)
    expect((await s.t.client.post(url, { decision: 'rejected', note: 'Không thể bố trí' })).status).toBe(200)
    expect((await s.t.client.post(url, { decision: 'approved' })).status).toBe(400)
  })

  it('test_hr_attendance_projection_reflects_approved_leave', async () => {
    const created = await create_request()
    await s.as(s.users.leader)
    await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })
    await s.as(s.users.hr)
    const response = await s.t.client.get('/api/v1/leave/attendance/?month=2026-09')
    expect(response.status).toBe(200)
    const staff_row = response.json.find((row: any) => row.employee_code === 'STF01')
    expect(staff_row.approved_leave_days).toBe(2)
    expect(staff_row.projected_workdays).toBe(staff_row.scheduled_workdays - 2)
    expect(new Set(Object.keys(staff_row))).toEqual(new Set([
      'employee_uuid', 'employee_code', 'display_name', 'team_name', 'month', 'scheduled_workdays',
      'public_holiday_days', 'approved_leave_days', 'adjustment_days', 'adjustment_reason', 'projected_workdays',
    ]))
  })

  it('test_vietnam_holidays_reduce_scheduled_workdays', async () => {
    await s.as(s.users.hr)
    const response = await s.t.client.get('/api/v1/leave/attendance/?month=2026-04')
    expect(response.status).toBe(200)
    const row = response.json.find((item: any) => item.employee_code === 'STF01')
    expect(row.public_holiday_days).toBe(2)
    expect(row.scheduled_workdays).toBe(24)
  })

  it('test_hr_can_adjust_attendance_and_staff_cannot', async () => {
    await s.as(s.users.hr)
    const response = await s.t.client.post('/api/v1/leave/attendance/adjust/', {
      employee_uuid: s.employees.staff, month: '2026-09', days: -1, reason: 'Điều chỉnh công thực tế',
    })
    expect(response.status).toBe(200)
    expect(response.json.adjustment_days).toBe(-1)
    const event = await latest('attendance.adjusted')
    expect(event.changes.to_days).toBe(-1)
    expect(JSON.stringify(event.changes)).not.toContain('Điều chỉnh công thực tế')
    await s.as(s.users.staff)
    expect((await s.t.client.post('/api/v1/leave/attendance/adjust/', {
      employee_uuid: s.employees.staff, month: '2026-09', days: 1, reason: 'Tự điều chỉnh',
    })).status).toBe(403)
  })

  // Permission audit 18/12/2026: the older route let HR add days to their own month.
  it('HR never adjusts their own month; the CEO may', async () => {
    const own = (employee_uuid: string) => s.t.client.post('/api/v1/leave/attendance/adjust/', { employee_uuid, month: '2026-09', days: 2, reason: 'Cộng công cho mình' })
    await s.as(s.users.hr)
    expect((await own(s.employees.hr)).status).toBe(403)
    expect((await s.t.db.query('SELECT 1 FROM leave_domain_attendanceadjustment')).rows.length).toBe(0)
    expect((await own(s.employees.ceo)).status).toBe(200)
    await s.as(s.users.ceo)
    expect((await own(s.employees.ceo)).status).toBe(200)
  })

  it('test_hr_monitors_but_does_not_review_team_leave', async () => {
    const created = await create_request()
    await s.as(s.users.hr)
    // 14/12/2026: HR is the request's follower, so HR reads it but still cannot review it.
    expect((await s.t.client.get('/api/v1/leave/requests/')).json.count).toBe(1)
    expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(403)
  })

  it('test_staff_cannot_view_company_attendance', async () => {
    await s.as(s.users.staff)
    expect((await s.t.client.get('/api/v1/leave/attendance/?month=2026-09')).status).toBe(403)
  })

  it('test_invalid_month_is_rejected', async () => {
    await s.as(s.users.hr)
    expect((await s.t.client.get('/api/v1/leave/attendance/?month=09-2026')).status).toBe(400)
  })

  it('test_account_and_employment_gate_fail_closed', async () => {
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
    await s.as(s.users.staff)
    expect((await s.t.client.get('/api/v1/leave/requests/')).status).toBe(403)
    await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.staff])
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'ended' WHERE uuid = $1", [s.employees.staff])
    expect((await s.t.client.get('/api/v1/leave/requests/')).status).toBe(403)
  })

  it('test_create_audit_does_not_store_reason', async () => {
    expect((await create_request()).status).toBe(201)
    const event = await latest('leave.request.created')
    expect(event.changes).not.toHaveProperty('reason')
    expect(JSON.stringify(event.changes)).not.toContain('Nghỉ việc cá nhân')
  })
})
