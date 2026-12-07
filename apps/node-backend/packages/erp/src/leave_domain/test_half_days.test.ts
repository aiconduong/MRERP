// Port of leave_domain/test_half_days.py (HalfDayTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { type Seeded, rows, seeded } from './test_support_b.js'

describe('HalfDayTests', () => {
  let s: Seeded
  let user: 'staff' | 'leader' | 'hr' | 'other'
  beforeEach(async () => { s = await seeded() })

  const login = async (name: 'staff' | 'leader' | 'hr' | 'other') => { user = name; await s.as(s.users[name]) }
  const submit = (start = '2026-10-03', end = '2026-10-03', a = 'am', b = 'am') =>
    s.t.client.post('/api/v1/leave/requests/', { start_date: start, end_date: end, start_period: a, end_period: b, reason: 'Private medical reason' })
  const row = async (month: string) =>
    (await s.t.client.get(`/api/v1/leave/attendance/?month=${month}`)).json.find((r: any) => r.employee_code === 'STF01')

  it('test_two_distinct_halves_allowed_same_half_blocked_and_saturday_projection', async () => {
    await login('staff')
    const first = await submit()
    expect(first.status).toBe(201)
    expect((await submit()).status).toBe(400)
    expect((await submit(undefined, undefined, 'pm', 'pm')).status).toBe(201)
    await login('leader')
    expect((await s.t.client.post(`/api/v1/leave/requests/${first.json.uuid}/review/`, { decision: 'approved' })).status).toBe(200)
    await login('hr')
    const r = await row('2026-10')
    expect(r.scheduled_workdays).toBe(27)
    expect(r.approved_leave_days).toBe(0.5)
    expect(r.projected_workdays).toBe(26.5)
  })

  it('test_cross_month_periods_and_invalid_order', async () => {
    await login('staff')
    expect((await submit(undefined, undefined, 'pm', 'am')).status).toBe(400)
    const response = await submit('2026-09-30', '2026-10-01', 'pm', 'am')
    expect(response.status).toBe(201)
    await login('leader')
    await s.t.client.post(`/api/v1/leave/requests/${response.json.uuid}/review/`, { decision: 'approved' })
    await login('hr')
    for (const month of ['2026-09', '2026-10']) expect((await row(month)).approved_leave_days).toBe(0.5)
  })

  it('test_legacy_defaults_and_calendar_acl_redaction_account_gate', async () => {
    await login('staff')
    const first = await s.t.client.post('/api/v1/leave/requests/', { start_date: '2026-10-05', end_date: '2026-10-05', reason: 'Private' })
    expect([first.json.start_period, first.json.end_period]).toEqual(['am', 'pm'])
    await login('leader')
    const calendar = '/api/v1/leave/requests/calendar/?month=2026-10'
    expect((await s.t.client.get(calendar)).json).toEqual([])
    await s.t.client.post(`/api/v1/leave/requests/${first.json.uuid}/review/`, { decision: 'approved' })
    const items = (await s.t.client.get(calendar)).json
    expect(items.length).toBe(1)
    expect(items[0]).not.toHaveProperty('reason'); expect(items[0]).not.toHaveProperty('review_note')
    await login('other')
    expect((await s.t.client.get(calendar)).json).toEqual([])
    await login('staff')
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
    expect((await s.t.client.get(calendar)).status).toBe(403)
    await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.staff])
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'ended' WHERE uuid = $1", [s.employees.staff])
    expect((await s.t.client.get(calendar)).status).toBe(403)
  })

  it('test_period_edit_cannot_overlap_and_missing_capability_denied', async () => {
    await login('staff')
    await submit(); const second = await submit(undefined, undefined, 'pm', 'pm')
    const response = await s.t.client.patch(`/api/v1/leave/requests/${second.json.uuid}/`, {
      start_date: '2026-10-03', end_date: '2026-10-03', start_period: 'am', end_period: 'pm', reason: 'Both', expected_version: 1,
    })
    expect(response.status).toBe(400)
    await s.t.db.query(`DELETE FROM auth_group_permissions WHERE group_id IN (SELECT group_id FROM auth_user_groups WHERE user_id = $1)
      AND permission_id IN (SELECT id FROM auth_permission WHERE codename = 'view_own_leave_request')`, [s.users[user]])
    await login('staff')
    expect((await s.t.client.get('/api/v1/leave/requests/calendar/?month=2026-10')).status).toBe(403)
    const notifications = await rows(s.t, "SELECT body FROM dashboard_domain_notification WHERE kind = 'leave' AND title = 'Đơn xin nghỉ cần duyệt'")
    expect(notifications.length).toBe(2)
    expect(notifications.some(n => n.body.includes('Private'))).toBe(false)
  })
})
