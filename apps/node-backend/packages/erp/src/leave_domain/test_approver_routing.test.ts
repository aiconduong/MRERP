// Port of leave_domain/test_approver_routing.py (LeaveApproverRoutingTests).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { type Seeded, count, rows, seeded } from './test_support_b.js'

type Name = 'staff' | 'leader' | 'hr' | 'ceo' | 'other'

describe('LeaveApproverRoutingTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })

  const actor = (name: Name) => s.as(s.users[name])
  const create = async (name: Name = 'staff', extra: Record<string, unknown> = {}) => {
    await actor(name)
    return s.t.client.post('/api/v1/leave/requests/', { start_date: '2026-11-02', end_date: '2026-11-02', reason: 'Nghỉ riêng', ...extra })
  }
  const options = async (name: Name) => { await actor(name); return s.t.client.get('/api/v1/leave/requests/approver-options/') }
  const grantReview = (name: Name) => s.t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id)
    SELECT $1, id FROM auth_permission WHERE codename = 'review_team_leave_request'`, [s.users[name]])
  const leadStaffTeam = (name: Name) => s.t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id)
    SELECT now(), now(), gen_random_uuid(), $1, team_id FROM people_domain_employee WHERE uuid = $2`, [s.employees[name], s.employees.staff])

  it('test_defaults_minimal_fields_and_selected_notification', async () => {
    for (const [name, expected, route] of [['staff', 'leader', 'team'], ['leader', 'ceo', 'ceo']] as const) {
      const result = await options(name)
      expect(result.status, result.text).toBe(200)
      expect(result.json.route).toBe(route)
      const approver = s.employees[expected]
      expect(result.json.default_approver_uuid).toBe(approver)
      expect(new Set(Object.keys(result.json.approvers[0]))).toEqual(new Set(['uuid', 'employee_code', 'display_name']))
      const created = await create(name)
      expect(created.status, created.text).toBe(201)
      expect(String(created.json.approver_uuid)).toBe(approver)
      const recipients = (await rows(s.t, 'SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1', [created.json.uuid])).map(r => r.recipient_id)
      // 14/12/2026: the default HR follower is notified too.
      expect(recipients.sort()).toEqual([approver, s.employees.hr].sort())
    }
  })

  it('test_ceo_reviews_leader_but_not_staff_and_hr_cannot_review', async () => {
    const staff = (await create()).json.uuid, leader = (await create('leader')).json.uuid
    await actor('ceo')
    expect((await s.t.client.get('/api/v1/leave/requests/')).json.results.map((r: any) => String(r.uuid))).toEqual([String(leader)])
    expect((await s.t.client.post(`/api/v1/leave/requests/${staff}/review/`, { decision: 'approved' })).status).toBe(404)
    expect((await s.t.client.post(`/api/v1/leave/requests/${leader}/review/`, { decision: 'approved' })).status).toBe(200)
    await actor('hr')
    // 14/12/2026: HR follows the request (reads it) but cannot review it.
    expect((await s.t.client.get(`/api/v1/leave/requests/${leader}/`)).status).toBe(200)
    expect((await s.t.client.post(`/api/v1/leave/requests/${leader}/review/`, { decision: 'approved' })).status).toBe(403)
    await actor('other')
    expect((await s.t.client.get(`/api/v1/leave/requests/${leader}/`)).status).toBe(404)
  })

  it('test_spoofed_self_or_outside_reviewer_rejected', async () => {
    for (const name of ['staff', 'other', 'hr', 'ceo'] as const) {
      const result = await create('staff', { approver_uuid: s.employees[name] })
      expect(result.status, result.text).toBe(400)
    }
    expect(await count(s.t, 'leave_domain_leaverequest')).toBe(0)
  })

  it('test_options_and_submit_account_employment_and_capability_gates', async () => {
    for (const state of ['missing', 'locked', 'ended']) {
      const groups = (await rows(s.t, 'SELECT group_id FROM auth_user_groups WHERE user_id = $1', [s.users.staff])).map(r => r.group_id)
      if (state === 'missing') await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
      else if (state === 'locked') await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.staff])
      else await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [s.employees.staff])
      await actor('staff')
      expect((await s.t.client.get('/api/v1/leave/requests/approver-options/')).status).toBe(403)
      expect((await s.t.client.post('/api/v1/leave/requests/', {})).status).toBe(403)
      await s.t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [s.users.staff])
      for (const g of groups) await s.t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [s.users.staff, g])
      await s.t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users.staff])
      await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [s.employees.staff])
    }
  })

  it('test_missing_or_locked_leader_blocks_new_requests', async () => {
    await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.leader])
    expect((await options('staff')).json.approvers).toEqual([])
    expect((await create()).status).toBe(400)
    expect(await count(s.t, 'leave_domain_leaverequest')).toBe(0)
  })

  it('test_multiple_leaders_selected_only_and_role_change_rechecks', async () => {
    await grantReview('other')
    await leadStaffTeam('other')
    const created = await create('staff', { approver_uuid: s.employees.other })
    expect(created.status, created.text).toBe(201)
    const uid = created.json.uuid
    await actor('leader')
    expect((await s.t.client.get(`/api/v1/leave/requests/${uid}/`)).status).toBe(404)
    await actor('other')
    expect((await s.t.client.get(`/api/v1/leave/requests/${uid}/`)).json.can_review).toBe(true)
    await s.t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [s.users.other])
    await actor('other')
    expect((await s.t.client.post(`/api/v1/leave/requests/${uid}/review/`, { decision: 'approved' })).status).toBe(404)
  })

  it('test_legacy_leader_request_and_team_move', async () => {
    // LeaveRequest.objects.create(...) with model defaults: pending, version 1, am→pm, no assigned approver.
    const legacy = randomUUID()
    await s.t.db.query(`INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note,
        reviewed_at, version, requester_id, requester_team_id, reviewer_id, start_period, end_period, assigned_approver_id)
      SELECT now(), now(), $1, '2026-11-05', '2026-11-05', 'Legacy', 'pending', '', NULL, 1, uuid, team_id, NULL, 'am', 'pm', NULL
      FROM people_domain_employee WHERE uuid = $2`, [legacy, s.employees.leader])
    await actor('ceo')
    expect((await s.t.client.get(`/api/v1/leave/requests/${legacy}/`)).json.can_review).toBe(true)
    const created = (await create()).json.uuid
    await s.t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [s.employees.staff])
    await actor('leader')
    expect((await s.t.client.get(`/api/v1/leave/requests/${created}/`)).status).toBe(404)
  })

  it('test_requester_can_change_selected_approver_only_to_eligible_and_audit', async () => {
    const created = (await create()).json
    await grantReview('other')
    await leadStaffTeam('other')
    await actor('staff')
    const changed = await s.t.client.patch(`/api/v1/leave/requests/${created.uuid}/`, {
      start_date: '2026-11-03', end_date: '2026-11-03', reason: 'Đổi ngày', expected_version: 1, approver_uuid: s.employees.other,
    })
    expect(changed.status, changed.text).toBe(200)
    expect(String(changed.json.approver_uuid)).toBe(s.employees.other)
    await actor('leader')
    expect((await s.t.client.get(`/api/v1/leave/requests/${created.uuid}/`)).status).toBe(404)
  })
  it('ADR-0162: admin is never an approver or HR follower; staff ask only their own Team Leader', async () => {
    await s.t.db.query('UPDATE auth_user SET is_superuser = true WHERE id IN ($1, $2)', [s.users.ceo, s.users.hr])
    const lead = await options('leader')
    expect(lead.json.approvers).toEqual([])
    expect(lead.json.hr_followers.map((x: any) => x.uuid)).not.toContain(s.employees.hr)
    expect((await create('leader', { approver_uuid: s.employees.ceo })).status).toBe(400)
    const noHr = await create('staff', { hr_follower_uuid: s.employees.hr, start_date: '2026-11-04', end_date: '2026-11-04' })
    expect(noHr.status, noHr.text).toBe(201)
    expect(noHr.json.hr_follower_uuid ?? null).toBeNull()
    await s.t.db.query('UPDATE auth_user SET is_superuser = false WHERE id IN ($1, $2)', [s.users.ceo, s.users.hr])
    // another Team's Leader and the CEO are NOT choices for staff
    await grantReview('other')
    await s.t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2)`, [s.employees.other, s.beta])
    expect((await options('staff')).json.approvers.map((x: any) => x.uuid)).toEqual([s.employees.leader])
    expect((await create('staff', { approver_uuid: s.employees.other })).status).toBe(400)
  })

  it('ADR-0162: a Leader asks the CEO only, even when another Leader exists', async () => {
    await grantReview('other')
    await s.t.db.query(`INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id)
      VALUES (now(), now(), gen_random_uuid(), $1, $2)`, [s.employees.other, s.beta])
    expect((await options('leader')).json.approvers.map((x: any) => x.uuid)).toEqual([s.employees.ceo])
    expect((await create('leader', { approver_uuid: s.employees.other })).status).toBe(400)
  })

  describe('ADR-0182: a Team with no Leader has a Trưởng nhóm', () => {
    let team: string
    const setTeam = (name: Name, id = team) => s.t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [id, s.employees[name]])
    beforeEach(async () => {
      team = (await rows(s.t, `INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
        VALUES (now(), now(), gen_random_uuid(), 'TREND_X', 'Trend X', true, NULL, false) RETURNING uuid`))[0].uuid
      await setTeam('staff'); await setTeam('other')
      await s.t.db.query("UPDATE people_domain_employee SET rank = 'captain' WHERE uuid = $1", [s.employees.other])
    })

    it('every kind of request goes to them and they decide it; the CEO is no longer a choice', async () => {
      const opt = await options('staff')
      expect([opt.json.route, opt.json.reviews_team]).toEqual(['captain', false])
      expect(opt.json.approvers.map((x: any) => x.uuid)).toEqual([s.employees.other])
      expect((await create('staff', { approver_uuid: s.employees.ceo })).status).toBe(400)
      const minutes = { late_minutes: 30 }
      for (const [day, extra] of [['02', {}], ['03', { kind: 'late', ...minutes }], ['04', { kind: 'early', ...minutes }], ['05', { kind: 'out', ...minutes }]] as const) {
        const made = await create('staff', { start_date: `2026-11-${day}`, end_date: `2026-11-${day}`, ...extra })
        expect(made.status, made.text).toBe(201)
        expect(String(made.json.approver_uuid)).toBe(s.employees.other)
        await actor('ceo')
        expect((await s.t.client.get(`/api/v1/leave/requests/${made.json.uuid}/`)).status).toBe(404)
        await actor('other')
        expect((await s.t.client.get(`/api/v1/leave/requests/${made.json.uuid}/`)).json.can_review).toBe(true)
        expect((await s.t.client.post(`/api/v1/leave/requests/${made.json.uuid}/review/`, { decision: 'approved' })).status).toBe(200)
      }
    })

    it('their own requests go to the CEO', async () => {
      const opt = await options('other')
      expect([opt.json.route, opt.json.reviews_team]).toEqual(['ceo', true])
      expect(opt.json.approvers.map((x: any) => x.uuid)).toEqual([s.employees.ceo])
    })

    it('a request sent to the CEO before stays with the CEO; the sender may move it by editing', async () => {
      await s.t.db.query("UPDATE people_domain_employee SET rank = 'staff' WHERE uuid = $1", [s.employees.other])
      const old = (await create('staff')).json
      expect(String(old.approver_uuid)).toBe(s.employees.ceo)
      await s.t.db.query("UPDATE people_domain_employee SET rank = 'captain' WHERE uuid = $1", [s.employees.other])
      await actor('other')
      expect((await s.t.client.get(`/api/v1/leave/requests/${old.uuid}/`)).status).toBe(404)
      await actor('ceo')
      expect((await s.t.client.get(`/api/v1/leave/requests/${old.uuid}/`)).json.can_review).toBe(true)
      await actor('staff')
      const moved = await s.t.client.patch(`/api/v1/leave/requests/${old.uuid}/`, { start_date: '2026-11-02', end_date: '2026-11-02', reason: 'Nghỉ riêng', expected_version: 1, approver_uuid: s.employees.other })
      expect(moved.status, moved.text).toBe(200)
      await actor('other')
      expect((await s.t.client.post(`/api/v1/leave/requests/${old.uuid}/review/`, { decision: 'approved' })).status).toBe(200)
    })

    it('a Trưởng nhóm of a Team that has a Leader decides nothing; a locked one leaves it to the CEO', async () => {
      const home = (await rows(s.t, 'SELECT team_id FROM people_domain_employee WHERE uuid = $1', [s.employees.leader]))[0].team_id
      await setTeam('staff', home); await setTeam('other', home)
      const led = await options('staff')
      expect([led.json.route, led.json.approvers.map((x: any) => x.uuid)]).toEqual(['team', [s.employees.leader]])
      expect((await options('other')).json.reviews_team).toBe(false)
      const made = (await create('staff')).json
      await actor('other')
      expect((await s.t.client.get(`/api/v1/leave/requests/${made.uuid}/`)).status).toBe(404)
      await setTeam('staff'); await setTeam('other')
      await s.t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users.other])
      const locked = await options('staff')
      expect([locked.json.route, locked.json.approvers.map((x: any) => x.uuid)]).toEqual(['ceo', [s.employees.ceo]])
    })

    it('loses the request when the sender leaves the Team or they are no longer Trưởng nhóm', async () => {
      const made = (await create('staff')).json
      const read = async () => { await actor('other'); return (await s.t.client.get(`/api/v1/leave/requests/${made.uuid}/`)).status }
      expect(await read()).toBe(200)
      await setTeam('staff', s.beta)
      expect(await read()).toBe(404)
      await setTeam('staff')
      await s.t.db.query("UPDATE people_domain_employee SET rank = 'staff' WHERE uuid = $1", [s.employees.other])
      expect(await read()).toBe(404)
    })

    it('opens remote days for their own Team only', async () => {
      await actor('other')
      const list = (await s.t.client.get('/api/v1/leave/remote-grants/')).json
      expect(list.can_grant).toBe(true)
      const code = (await rows(s.t, 'SELECT employee_code FROM people_domain_employee WHERE uuid = $1', [s.employees.staff]))[0].employee_code
      expect(list.people.map((p: any) => p.code)).toEqual([code])
    })
  })

  it('ADR-0162: a Team with no Leader nor Trưởng nhóm sends its requests straight to the CEO', async () => {
    const team = (await rows(s.t, `INSERT INTO people_domain_team (created_at, updated_at, uuid, code, name, is_active, department_id, ads_unit_split)
      VALUES (now(), now(), gen_random_uuid(), 'TREND_X', 'Trend X', true, NULL, false) RETURNING uuid`))[0].uuid
    await s.t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [team, s.employees.staff])
    const opt = await options('staff')
    expect(opt.json.route).toBe('ceo')
    expect(opt.json.approvers.map((x: any) => x.uuid)).toEqual([s.employees.ceo])
    const created = await create('staff')
    expect(created.status, created.text).toBe(201)
    expect(String(created.json.approver_uuid)).toBe(s.employees.ceo)
    await actor('ceo')
    const seen = await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)
    expect(seen.status).toBe(200)
    expect(seen.json.can_review).toBe(true)
    expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(200)
    await actor('leader')
    expect((await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)).status).toBe(404)
  })
})
