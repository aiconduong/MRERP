// 14/12/2026: leave requests carry an HR follower ("People HR" group) who is notified and can read the request, never review it.
import { beforeEach, describe, expect, it } from 'vitest'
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
})
