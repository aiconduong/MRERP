// Port of performance_domain/tests.py (PerformanceTests, PerformanceConcurrencyTests) on the seed_demo accounts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, TestClient, erpTestApp, testSettings } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

describe('PerformanceTests', () => {
  let t: TestApp
  let staff: string, other: string
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string }>(
    'SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0].uuid
  const login = async (name: string) => t.client.login(await uid(name))
  const create = (emp?: string) => t.client.post('/api/v1/performance/reviews/', { employee_uuid: emp ?? staff, month: '2026-10' })
  const prepare = async () => {
    let r = await create()
    expect(r.status, JSON.stringify(r.json)).toBe(201)
    const url = `/api/v1/performance/reviews/${r.json.uuid}/`
    r = await t.client.patch(url, { version: 1, leader_comment: 'Hoàn thành tốt', kpis: [
      { title: 'Chất lượng', weight: '33.33', completion: '90.12' },
      { title: 'Sản lượng', weight: '66.67', completion: '80.55' },
    ] })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    return url
  }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Local-Demo-1234!', stdout: { write: () => true } }))
    staff = await employee('staff.demo')
    other = await employee('other.demo')
    await login('leader.demo')
  })

  it('test_complete_review_reopen_preserves_snapshot_and_feedback', async () => {
    const url = await prepare()
    let r = await t.client.post(url + 'finalize/', { version: 2 })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.total_score).toBe('83.74')
    expect(r.json.revisions.length).toBe(1)
    expect((await t.client.patch(url, { version: 3, leader_comment: 'sửa' })).status).toBe(400)
    await login('staff.demo')
    r = await t.client.post(url + 'acknowledge/', { version: 3, employee_feedback: 'Đã đọc' })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.status).toBe('acknowledged')
    await login('hr.demo')
    expect((await t.client.post(url + 'reopen/', { version: 4 })).status).toBe(400)
    r = await t.client.post(url + 'reopen/', { version: 4, reason: 'Cần sửa chỉ tiêu' })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.revisions.at(-1).snapshot.employee_feedback).toBe('Đã đọc')
    expect(r.json.status).toBe('draft')
    await login('staff.demo')
    expect((await t.client.get(url)).status).toBe(404)
    await login('leader.demo')
    r = await t.client.post(url + 'finalize/', { version: 5 })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.revisions.length).toBe(3)
  })

  it('test_scope_capability_and_draft_redaction', async () => {
    expect((await create(other)).status).toBe(403)
    const own = await employee('leader.demo')
    expect((await create(own)).status).toBe(403)
    const url = await prepare()
    for (const name of ['staff.demo', 'other.demo']) {
      await login(name)
      expect((await t.client.get(url)).status).toBe(404)
      expect((await t.client.get('/api/v1/performance/reviews/')).json.count).toBe(0)
      expect((await create()).status).toBe(403)
    }
    for (const name of ['hr.demo', 'ceo.demo']) {
      await login(name)
      expect((await t.client.get(url)).status).toBe(200)
      expect((await t.client.patch(url, { version: 2, leader_comment: 'x' })).status).toBe(403)
      expect((await create(other)).status).toBe(403)
    }
  })

  it('test_missing_capability_invalid_account_and_employment', async () => {
    const url = await prepare()
    const leader = await uid('leader.demo')
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [leader])
    await t.client.login(leader)
    expect((await t.client.get(url)).status).toBe(403)
    const hr = await uid('hr.demo')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [hr])
    await t.client.login(hr)
    expect((await t.client.get(url)).status).toBe(403)
    const ceo = await uid('ceo.demo')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE identity_user_id = $1", [ceo])
    await t.client.login(ceo)
    expect((await t.client.get(url)).status).toBe(403)
  })

  it('test_invalid_kpis_unique_and_stale_version', async () => {
    const r = await create()
    const url = `/api/v1/performance/reviews/${r.json.uuid}/`
    expect((await create()).status).toBe(409)
    expect((await t.client.post(url + 'finalize/', { version: 1 })).status).toBe(400)
    for (const kpis of [[{ title: 'x', weight: 101, completion: 10 }], [{ title: 'x', weight: 100, completion: -1 }]]) {
      expect((await t.client.patch(url, { version: 1, kpis })).status).toBe(400)
    }
    const payload = { version: 1, leader_comment: 'note', kpis: [{ title: 'x', weight: 90, completion: 50 }] }
    expect((await t.client.patch(url, payload)).status).toBe(200)
    expect((await t.client.patch(url, payload)).status).toBe(409)
    expect((await t.client.post(url + 'finalize/', { version: 2 })).status).toBe(400)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [staff])
    expect((await t.client.patch(url, { version: 2 })).status).toBe(403)
  })

  it('test_month_validation_and_task_context_scope', async () => {
    expect((await t.client.get('/api/v1/performance/reviews/?month=2026-99')).status).toBe(400)
    expect((await t.client.get(`/api/v1/performance/context/?employee_uuid=${other}&month=2026-10`)).status).toBe(403)
    expect((await t.client.get(`/api/v1/performance/context/?employee_uuid=${staff}&month=2026-10`)).status).toBe(200)
  })

  // Node-side checks of messages and shapes the Python tests read only by status.
  it('error bodies and review payload keep the DRF shape', async () => {
    let r = await t.client.get('/api/v1/performance/reviews/?month=2026-99')
    expect(r.json).toMatchObject({ code: 'validation_error', detail: 'Tháng phải có dạng YYYY-MM.' })
    r = await create()
    expect(Object.keys(r.json)).toEqual(['uuid', 'employee', 'employee_name', 'employee_code', 'team', 'team_name', 'leader_name', 'month', 'status',
      'status_label', 'total_score', 'leader_comment', 'employee_feedback', 'finalized_at', 'acknowledged_at', 'version', 'kpis', 'revisions', 'can_edit',
      'can_reopen', 'can_acknowledge'])
    expect(r.json).toMatchObject({ month: '2026-10', status: 'draft', status_label: 'Bản nháp', total_score: null, version: 1, can_edit: true })
    const dup = await create()
    expect(dup.json).toMatchObject({ code: 'conflict', detail: 'Nhân sự đã có phiếu đánh giá trong tháng này.' })
    const bad = await t.client.patch(`/api/v1/performance/reviews/${r.json.uuid}/`, { version: 1, kpis: [{ title: 'x', weight: 101, completion: 10 }, { title: 'y', weight: 1 }] })
    expect(bad.json.errors).toEqual({ kpis: [{ weight: ['Ensure this value is less than or equal to 100.'] }, {}] })
    const options = await t.client.get('/api/v1/performance/options/')
    expect(options.json.map((e: any) => e.employee_code)).toEqual(['STF01', 'TRY-ALPHA-01'])
  })
})

// Needs two simultaneous PostgreSQL connections (row lock + barrier); PGlite has one connection, so this runs only
// with TEST_PG_URL (platform/testing_pg.ts), as Python skips it off PostgreSQL.
describe.skipIf(!TEST_PG_URL)('PerformanceConcurrencyTests', () => {
  let db: RealPgDb | null = null
  afterEach(async () => { await db?.drop(); db = null })

  it('test_two_writers_with_same_version_only_one_succeeds', async () => {
    db = await realPgDb()
    const t = await erpTestApp([register], { db })
    await t.run(() => seed_demo({ password: 'Local-Demo-1234!', stdout: { write: () => true } }))
    const emp = async (username: string) => (await t.db.query(`SELECT e.uuid, e.team_id, u.id AS user_id FROM people_domain_employee e
      JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1`, [username])).rows[0]
    const leader = await emp('leader.demo'), staff = await emp('staff.demo')
    const [review] = (await t.db.query(`INSERT INTO performance_domain_performancereview (created_at, updated_at, uuid, month, status, total_score,
      leader_comment, employee_feedback, version, employee_id, leader_id, team_id)
      VALUES (now(), now(), gen_random_uuid(), '2026-10-01', 'draft', NULL, '', '', 1, $1, $2, $3) RETURNING uuid`, [staff.uuid, leader.uuid, staff.team_id])).rows
    // One APIClient per thread, both logged in as the Leader; the two PATCHes start together.
    const notes = ['A', 'B']
    const clients = await Promise.all(notes.map(async () => {
      const client = new TestClient(t.app, t.db, testSettings())
      await client.login(leader.user_id)
      return client
    }))
    const results = await Promise.all(clients.map((c, i) => c.patch(`/api/v1/performance/reviews/${review.uuid}/`, { version: 1, leader_comment: notes[i] }).then(r => r.status)))
    expect(results.sort((a, b) => a - b)).toEqual([200, 409])
    expect((await t.db.query('SELECT version FROM performance_domain_performancereview WHERE uuid = $1', [review.uuid])).rows[0].version).toBe(2)
  })
})
