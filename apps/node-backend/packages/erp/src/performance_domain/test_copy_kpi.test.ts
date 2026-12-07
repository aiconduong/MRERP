// Port of performance_domain/test_copy_kpi.py (CopyKPITests).
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

describe('CopyKPITests', () => {
  let t: TestApp
  let staff: { uuid: string; team_id: string }
  let user: number
  const login = async (name: string) => {
    user = (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [name])).rows[0].id
    await t.client.login(user)
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    staff = (await t.db.query("SELECT uuid, team_id FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0]
    const leader = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'LDR01'")).rows[0].uuid
    const review = (await t.db.query(
      `INSERT INTO performance_domain_performancereview (created_at, updated_at, uuid, month, status, total_score, leader_comment, employee_feedback,
         finalized_at, acknowledged_at, version, employee_id, leader_id, team_id)
       VALUES (now(), now(), gen_random_uuid(), '2026-09-01', 'draft', NULL, 'Old comment', '', NULL, NULL, 1, $1, $2, $3) RETURNING uuid`,
      [staff.uuid, leader, staff.team_id])).rows[0].uuid
    await t.db.query(
      `INSERT INTO performance_domain_performancekpi (uuid, position, title, description, weight, completion, comment, review_id)
       VALUES (gen_random_uuid(), 0, 'Ads', 'Target', 100, 90, 'Private assessment', $1)`, [review])
  })

  it('test_copy_only_structure_and_history_scope', async () => {
    await login('leader.demo')
    const url = `/api/v1/performance/reviews/kpi-source/?employee_uuid=${staff.uuid}&month=2026-10`
    const r = await t.client.get(url)
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.kpis[0]).toEqual({ title: 'Ads', description: 'Target', weight: '100.00', completion: null, comment: '' })
    expect((await t.db.query('SELECT count(*)::int AS n FROM performance_domain_performancereview')).rows[0].n).toBe(1)
    await login('other.demo'); expect((await t.client.get(url)).status).toBe(403)
    await login('staff.demo'); expect((await t.client.get(url)).status).toBe(403)
    expect((await t.client.get(`/api/v1/performance/reviews/?employee_uuid=${staff.uuid}`)).json.count).toBe(0)
    await login('leader.demo'); await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user])
    expect((await t.client.get(url)).status).toBe(403)
  })

  it('test_empty_previous_month', async () => {
    await login('leader.demo')
    const r = await t.client.get(`/api/v1/performance/reviews/kpi-source/?employee_uuid=${staff.uuid}&month=2026-11`)
    expect(r.status).toBe(200); expect(r.json.kpis).toEqual([])
    expect(r.json.month).toBe('2026-10')
  })
})
