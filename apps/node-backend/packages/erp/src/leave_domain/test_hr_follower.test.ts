// 14/12/2026: leave requests carry an HR follower ("People HR" group) who is notified and can read the request, never review it.
import { beforeEach, describe, expect, it } from 'vitest'
import { makeEmployee, makeUser } from '../platform/testing.js'
import { type Seeded, rows, seeded } from './test_support_b.js'

type Name = 'staff' | 'leader' | 'hr' | 'ceo' | 'other'

describe('LeaveHrFollowerTests', () => {
  let s: Seeded
  beforeEach(async () => { s = await seeded() })
  const actor = (name: Name) => s.as(s.users[name])
  const create = async (name: Name = 'staff', extra: Record<string, unknown> = {}) => {
    await actor(name)
    return s.t.client.post('/api/v1/leave/requests/', { start_date: '2026-11-02', end_date: '2026-11-02', reason: 'Nghỉ riêng', ...extra })
  }

  it('options list only HR staff and default to the first', async () => {
    await actor('staff')
    const r = await s.t.client.get('/api/v1/leave/requests/approver-options/')
    expect(r.status, r.text).toBe(200)
    expect(r.json.hr_followers.map((x: any) => x.uuid)).toEqual([s.employees.hr])
    expect(r.json.default_hr_follower_uuid).toBe(s.employees.hr)
  })

  it('HR follower is stored, notified, reads the request but cannot review it', async () => {
    const created = await create('staff', { hr_follower_uuid: s.employees.hr })
    expect(created.status, created.text).toBe(201)
    expect(created.json.hr_follower_uuid).toBe(s.employees.hr)
    expect(created.json.hr_follower_name).toBeTruthy()
    const recipients = (await rows(s.t, 'SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1 ORDER BY recipient_id', [created.json.uuid])).map(r => r.recipient_id)
    expect(recipients.sort()).toEqual([s.employees.leader, s.employees.hr].sort())
    await actor('hr')
    const seen = await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)
    expect(seen.status, seen.text).toBe(200)
    expect(seen.json.can_review).toBe(false)
    expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(403)
    await actor('other')
    expect((await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)).status).toBe(404)
  })

  it('rejects a follower outside HR', async () => {
    for (const name of ['leader', 'ceo', 'other', 'staff'] as const) {
      const r = await create('staff', { hr_follower_uuid: s.employees[name] })
      expect(r.status, r.text).toBe(400)
      expect(r.json.errors.hr_follower_uuid).toBeTruthy()
    }
  })

  it('omitted follower defaults to the first HR; nobody else in HR gives none', async () => {
    const created = await create('staff')
    expect(created.json.hr_follower_uuid).toBe(s.employees.hr)
    await s.t.db.query("UPDATE people_domain_employee SET employment_status = 'ended' WHERE uuid = $1", [s.employees.hr])
    const none = await create('leader', { start_date: '2026-11-09', end_date: '2026-11-09' })
    expect(none.status, none.text).toBe(201)
    expect(none.json.hr_follower_uuid).toBeNull()
  })

  it('editing keeps the stored HR follower', async () => {
    const created = await create('staff')
    await actor('staff')
    const edit = await s.t.client.patch(`/api/v1/leave/requests/${created.json.uuid}/`, { start_date: '2026-11-03', end_date: '2026-11-03', reason: 'Đổi ngày', expected_version: created.json.version })
    expect(edit.status, edit.text).toBe(200)
    expect(edit.json.hr_follower_uuid).toBe(s.employees.hr)
  })

  // 22/12/2026: leave_domain_hrfollower picks who is offered and in which order
  const secondHr = async () => {
    await s.t.db.query(`INSERT INTO auth_user_groups (user_id, group_id) SELECT $1, group_id FROM auth_user_groups WHERE user_id = $2 ON CONFLICT DO NOTHING`, [s.users.other, s.users.hr])
    await s.t.db.query(`INSERT INTO auth_user_user_permissions (user_id, permission_id) SELECT $1, permission_id FROM auth_user_user_permissions WHERE user_id = $2 ON CONFLICT DO NOTHING`, [s.users.other, s.users.hr])
  }
  const list = (...names: Name[]) => Promise.all(names.map((n, i) => s.t.db.query('INSERT INTO leave_domain_hrfollower (employee_id, position) VALUES ($1, $2)', [s.employees[n], i + 1])))
  const offered = async () => { await actor('staff'); return (await s.t.client.get('/api/v1/leave/requests/approver-options/')).json }

  it('the list sets who is offered and the default', async () => {
    await secondHr()
    expect((await offered()).hr_followers).toHaveLength(2)
    await list('other', 'hr')
    let r = await offered()
    expect(r.hr_followers.map((x: any) => x.uuid)).toEqual([s.employees.other, s.employees.hr])
    expect(r.default_hr_follower_uuid).toBe(s.employees.other)
    await s.t.db.query('DELETE FROM leave_domain_hrfollower WHERE employee_id = $1', [s.employees.hr])
    r = await offered()
    expect(r.hr_followers.map((x: any) => x.uuid)).toEqual([s.employees.other])
    expect((await create('staff', { hr_follower_uuid: s.employees.hr })).status).toBe(400)
  })

  it('being listed gives nobody HR work, and an unavailable list falls back to every HR person', async () => {
    await list('leader')
    expect((await offered()).hr_followers.map((x: any) => x.uuid)).toEqual([s.employees.hr])
  })

  it('editing a request whose follower left the list moves it to the default', async () => {
    const created = await create('staff', { hr_follower_uuid: s.employees.hr })
    await secondHr(); await list('other')
    await actor('staff')
    const edit = await s.t.client.patch(`/api/v1/leave/requests/${created.json.uuid}/`, { start_date: '2026-11-03', end_date: '2026-11-03', reason: 'Đổi ngày', expected_version: created.json.version })
    expect(edit.status, edit.text).toBe(200)
    expect(edit.json.hr_follower_uuid).toBe(s.employees.other)
  })

  it('all listed HR followers see, get notified once, and can cancel approved requests without reviewing; outsider cannot see; follower requester notifies only the other', async () => {
    await secondHr()
    await list('hr', 'other')
    // Extra HR person not in leave_domain_hrfollower (add hr_extra by giving leader? No, leader has team; use a fresh employee with HR_OPERATIONS?
    // Here we have 'staff', 'leader', 'ceo' who are not in HR, and 'hr' + 'other' in the list.
    const created = await create('staff', { start_date: '2026-12-28', end_date: '2026-12-28' })
    expect(created.status, created.text).toBe(201)
    expect(created.json.hr_follower_uuids).toEqual([s.employees.hr, s.employees.other])
    expect(created.json.hr_follower_name).toContain(',')

    // Both HR followers and the leader receive the creation notification (once each).
    const createdNotes = (await rows(s.t, "SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1 AND title LIKE '%(theo dõi)' ORDER BY recipient_id", [created.json.uuid])).map(r => r.recipient_id)
    expect(createdNotes.sort()).toEqual([s.employees.hr, s.employees.other].sort())

    // Both HR followers see the request (even 'other' who was not default hr_follower_uuid) and neither can review it.
    for (const who of ['hr', 'other'] as const) {
      await actor(who)
      const seen = await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)
      expect(seen.status, seen.text).toBe(200)
      expect(seen.json.can_review).toBe(false)
      expect((await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })).status).toBe(403)
    }
    // Outsider cannot see it.
    await actor('ceo')
    expect((await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)).status).toBe(404)

    // Leader approves -> non-default follower ('other') can cancel an approved request with a reason.
    await actor('leader')
    const approved = await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/review/`, { decision: 'approved' })
    expect(approved.status, approved.text).toBe(200)
    await actor('other')
    const otherDetail = await s.t.client.get(`/api/v1/leave/requests/${created.json.uuid}/`)
    expect(otherDetail.json.can_cancel).toBe(true)
    const cancelledByOther = await s.t.client.post(`/api/v1/leave/requests/${created.json.uuid}/cancel/`, { note: 'HR hủy giúp', expected_version: approved.json.version })
    expect(cancelledByOther.status, cancelledByOther.text).toBe(200)
    expect(cancelledByOther.json.status).toBe('cancelled')

    // Staff creates and leader approves, then staff cancels -> both HR followers receive the cancel notification once each.
    const c2 = await create('staff', { start_date: '2026-12-29', end_date: '2026-12-29' })
    await actor('leader')
    const app2 = await s.t.client.post(`/api/v1/leave/requests/${c2.json.uuid}/review/`, { decision: 'approved' })
    await actor('staff')
    const canc2 = await s.t.client.post(`/api/v1/leave/requests/${c2.json.uuid}/cancel/`, { note: 'Không nghỉ nữa', expected_version: app2.json.version })
    expect(canc2.status, canc2.text).toBe(200)
    const cancelNotes = (await rows(s.t, "SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1 AND title LIKE '%đã hủy'", [c2.json.uuid])).map(r => r.recipient_id)
    expect(cancelNotes.sort()).toEqual([s.employees.hr, s.employees.leader, s.employees.other].sort())

    // Follower submits a request -> only the OTHER follower receives the notification, never the sender.
    await s.t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [s.alpha, s.employees.hr])
    const byHr = await create('hr', { start_date: '2026-12-30', end_date: '2026-12-30' })
    expect(byHr.status, byHr.text).toBe(201)
    expect(byHr.json.hr_follower_uuids).toEqual([s.employees.other])
    const byHrNotes = (await rows(s.t, "SELECT recipient_id FROM dashboard_domain_notification WHERE target_uuid = $1 AND title LIKE '%(theo dõi)'", [byHr.json.uuid])).map(r => r.recipient_id)
    expect(byHrNotes).toEqual([s.employees.other])
  })

  it('sole listed follower submitting a request lets all fallback HR people view it while keeping other requests hidden', async () => {
    await secondHr()
    const u3 = await makeUser(s.t.db, { username: 'hr3.demo', groups: ['People HR'] })
    const hr3 = await makeEmployee(s.t.db, { code: 'MRE099', userId: u3, name: 'HR Ba' })
    await list('hr')
    await s.t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [s.alpha, s.employees.hr])

    const bySole = await create('hr', { start_date: '2026-12-30', end_date: '2026-12-30' })
    expect(bySole.status, bySole.text).toBe(201)
    expect(bySole.json.hr_follower_uuids.sort()).toEqual([s.employees.other, hr3].sort())

    // Both fallback HR people (even the one not in hr_follower_uuid) can open the sole follower's request.
    for (const u of [s.users.other, u3]) {
      await s.as(u)
      expect((await s.t.client.get(`/api/v1/leave/requests/${bySole.json.uuid}/`)).status).toBe(200)
    }

    // Fallback HR still cannot see a regular staff request (whose follower is only the sole listed person).
    const byStaff = await create('staff', { start_date: '2026-12-31', end_date: '2026-12-31' })
    expect(byStaff.status, byStaff.text).toBe(201)
    await s.as(u3)
    expect((await s.t.client.get(`/api/v1/leave/requests/${byStaff.json.uuid}/`)).status).toBe(404)
  })
})
