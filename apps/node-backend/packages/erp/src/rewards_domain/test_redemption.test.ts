// Port of rewards_domain/test_redemption.py (RedemptionTests, RedemptionConcurrencyTests).
import { randomUUID } from 'node:crypto'
import { localDate, makePassword } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, TestClient, erpTestApp, testSettings } from '../platform/testing.js'
import { TEST_PG_URL, type RealPgDb, realPgDb } from '../platform/testing_pg.js'
import { star_balance } from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('RedemptionTests', () => {
  let t: TestApp
  const uid: Record<string, number> = {}
  const emp: Record<string, { uuid: string; team_id: string | null }> = {}
  let gift: string

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    for (const [name, code] of [['staff', 'STF01'], ['other', 'OTH01']]) {
      emp[name] = (await t.db.query('SELECT uuid, team_id FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    }
    gift = await makeGift('Sách', 'Học tập', 40, 2, true)
    await t.db.query(`INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
      VALUES (gen_random_uuid(), 100, 'grant', 'test', NULL, clock_timestamp(), $1, $2, NULL)`, [uid['hr.demo'], emp.staff.uuid])
    await login('staff.demo')
  })

  async function makeGift(title: string, category: string, cost: number, stock: number, active = false): Promise<string> {
    return (await t.db.query(`INSERT INTO rewards_domain_rewardgift (created_at, updated_at, uuid, title, description, category, cost, stock, active)
      VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), $1, '', $2, $3, $4, $5) RETURNING uuid`, [title, category, cost, stock, active])).rows[0].uuid
  }
  const login = (name: string) => t.client.login(uid[name])
  const redeem = (key?: string) => t.client.post('/api/v1/rewards/redemptions/', { gift_uuid: gift, expected_cost: 40, request_key: key ?? randomUUID() })
  const decide = (pk: string, action: string) => t.client.post(`/api/v1/rewards/redemptions/${pk}/decision/`, { action, note: 'Kiểm thử' })
  const balance = () => t.run(() => star_balance({ uuid: emp.staff.uuid }))
  const stock = async () => (await t.db.query('SELECT stock FROM rewards_domain_rewardgift WHERE uuid = $1', [gift])).rows[0].stock

  it('test_hold_cancel_refund_once_and_ranking_unchanged', async () => {
    const key = randomUUID(); const r = await redeem(key); expect(r.status, r.text).toBe(201)
    expect((await redeem(key)).status).toBe(200)
    expect(await balance()).toBe(60)
    expect((await t.client.get('/api/v1/rewards/stars/me/')).json.held).toBe(40)
    expect((await t.client.get('/api/v1/rewards/leaderboard/')).json[0].stars).toBe(100)
    expect((await decide(r.json.uuid, 'cancel')).status).toBe(200)
    expect((await decide(r.json.uuid, 'cancel')).status).toBe(200)
    expect(await balance()).toBe(100)
    expect(await stock()).toBe(2)
    expect((await t.db.query("SELECT count(*)::int AS n FROM rewards_domain_starledgerentry WHERE entry_type = 'refund'")).rows[0].n).toBe(1)
  })

  it('test_approval_fulfillment_cannot_cancel_or_self_approve', async () => {
    const r = await redeem(); const pk = r.json.uuid
    expect((await decide(pk, 'approve')).status).toBe(403)
    await login('hr.demo'); expect((await decide(pk, 'fulfill')).status).toBe(400)
    expect((await decide(pk, 'approve')).status).toBe(200)
    expect((await decide(pk, 'fulfill')).status).toBe(200)
    expect((await decide(pk, 'cancel')).status).toBe(400)
    expect(await balance()).toBe(60)
  })

  it('test_scope_and_field_redaction', async () => {
    const r = await redeem(); await login('other.demo')
    expect((await t.client.get('/api/v1/rewards/redemptions/')).json.results).toEqual([])
    expect((await decide(r.json.uuid, 'cancel')).status).toBe(404)
    expect((await t.client.post('/api/v1/rewards/gifts/', {})).status).toBe(403)
    expect((await t.client.get('/api/v1/rewards/allowances/')).json.allowances).toEqual([])
    const hidden = await makeGift('Ẩn', 'test', 1, 1)
    expect((await t.client.get('/api/v1/rewards/gifts/')).text).not.toContain(hidden)
    expect(r.json).not.toHaveProperty('request_key')
  })

  it('test_insufficient_stock_cost_and_invalid_account', async () => {
    expect((await redeem()).status).toBe(201)
    expect((await redeem()).status).toBe(201)
    expect((await redeem()).status).toBe(400)
    await t.db.query('UPDATE rewards_domain_rewardgift SET cost = 45, updated_at = clock_timestamp() WHERE uuid = $1', [gift])
    expect((await redeem()).status).toBe(400)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.staff.uuid])
    await login('staff.demo'); expect((await t.client.get('/api/v1/rewards/gifts/')).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [emp.staff.uuid])
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid['staff.demo']]); await login('staff.demo')
    expect((await t.client.get('/api/v1/rewards/gifts/')).status).toBe(403)
  })

  it('test_team_quota_and_negative_guard', async () => {
    await login('leader.demo'); const payload = { employee_uuid: emp.staff.uuid, amount: 4, reason: 'test' }
    const url = '/api/v1/rewards/stars/grant/'
    expect((await t.client.post(url, payload)).status).toBe(400)
    const a = (await t.db.query('INSERT INTO rewards_domain_teamstarallowance (month, "limit", team_id) VALUES ($1, 5, $2) RETURNING *',
      [localDate().slice(0, 8) + '01', emp.staff.team_id])).rows[0]
    expect((await t.client.post(url, payload)).status).toBe(201)
    expect((await t.client.post(url, payload)).status).toBe(400)
    expect((await t.client.post(url, { ...payload, amount: -1 })).status).toBe(403)
    await login('hr.demo'); const r = await t.client.post('/api/v1/rewards/allowances/', { team_uuid: a.team_id, month: a.month, limit: 3 })
    expect(r.status).toBe(400)
  })

  it('test_gift_update_rejects_stale_inventory_and_recognition_filter', async () => {
    await login('hr.demo')
    const snapshot = (await t.client.get('/api/v1/rewards/gifts/')).json[0]
    await login('staff.demo'); await redeem()
    await login('hr.demo')
    const result = await t.client.patch(`/api/v1/rewards/gifts/${gift}/`, { stock: 10, updated_at: snapshot.updated_at })
    expect(result.status).toBe(400)
    await login('leader.demo')
    expect((await t.client.get(`/api/v1/rewards/recognitions/?employee_uuid=${emp.other.uuid}`)).status).toBe(403)
  })

  it('test_manager_reject_refunds_and_catalog_patch', async () => {
    const r = await redeem(); await login('hr.demo')
    expect((await decide(r.json.uuid, 'reject')).status).toBe(200)
    expect(await balance()).toBe(100)
    const snapshot = (await t.client.get('/api/v1/rewards/gifts/')).json[0]
    const result = await t.client.patch(`/api/v1/rewards/gifts/${gift}/`, { description: 'Updated', updated_at: snapshot.updated_at })
    expect(result.status, result.text).toBe(200)
    expect(result.json.description).toBe('Updated')
    // GiftPatchSerializer renders updated_at through a CharField: str(datetime) in UTC.
    expect(result.json.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{6})?\+00:00$/)
  })

  it('redemption and allowance payloads keep the DRF shape', async () => {
    const r = await redeem()
    expect(Object.keys(r.json)).toEqual(['uuid', 'employee', 'employee_name', 'gift', 'gift_title', 'cost', 'status', 'status_label', 'note', 'created_at', 'updated_at'])
    expect(r.json).toMatchObject({ gift, gift_title: 'Sách', cost: 40, status: 'pending', status_label: 'Chờ duyệt', note: '' })
    const bad = await t.client.post('/api/v1/rewards/redemptions/', { gift_uuid: 'x', expected_cost: 0 })
    expect(bad.json.errors).toEqual({ gift_uuid: ['Must be a valid UUID.'], request_key: ['Trường này là bắt buộc.'], expected_cost: ['Ensure this value is greater than or equal to 1.'] })
    await login('hr.demo')
    const month = await t.client.post('/api/v1/rewards/allowances/', { team_uuid: emp.staff.team_id, month: '2026-12-02', limit: 3 })
    expect(month.json.errors).toEqual({ month: ['Tháng phải là ngày đầu tháng.'] })
    const ok = await t.client.post('/api/v1/rewards/allowances/', { team_uuid: emp.staff.team_id, month: '2026-12-01', limit: 3 })
    expect(ok.json).toEqual({ limit: 3, used: 0 })
    const listed = await t.client.get('/api/v1/rewards/allowances/')
    expect(listed.json.allowances).toEqual([{ team_uuid: emp.staff.team_id, team_name: 'Alpha', month: '2026-12-01', limit: 3, used: 0 }])
  })
})

// RedemptionConcurrencyTests (TransactionTestCase with two threads and row locks) need two real PostgreSQL
// connections; PGlite has one, so they run only with TEST_PG_URL (platform/testing_pg.ts).
describe.skipIf(!TEST_PG_URL)('RedemptionConcurrencyTests', () => {
  let db: RealPgDb | null = null
  let t: TestApp
  const uid: Record<string, number> = {}
  const emp: Record<string, { uuid: string; team_id: string | null }> = {}
  let gift: string

  beforeEach(async () => {
    db = await realPgDb()
    t = await erpTestApp([register], { db })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    for (const [name, code] of [['staff', 'STF01'], ['other', 'OTH01']]) {
      emp[name] = (await t.db.query('SELECT uuid, team_id FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    }
    gift = (await t.db.query(`INSERT INTO rewards_domain_rewardgift (created_at, updated_at, uuid, title, description, category, cost, stock, active)
      VALUES (clock_timestamp(), clock_timestamp(), gen_random_uuid(), 'Last item', '', 'test', 40, 1, true) RETURNING uuid`)).rows[0].uuid
    for (const person of [emp.staff, emp.other]) {
      await t.db.query(`INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
        VALUES (gen_random_uuid(), 100, 'grant', 'test', NULL, clock_timestamp(), $1, $2, NULL)`, [uid['hr.demo'], person.uuid])
    }
  })
  afterEach(async () => { await db?.drop(); db = null })

  /** One APIClient per thread, each request on its own pooled connection; both start together. */
  async function race(calls: [string, string, Record<string, unknown>][]): Promise<number[]> {
    const clients = await Promise.all(calls.map(async ([name]) => {
      const c = new TestClient(t.app, t.db, testSettings())
      await c.login(uid[name])
      return c
    }))
    const codes = await Promise.all(calls.map(([, url, data], i) => clients[i].post(url, data).then(r => r.status)))
    return codes.sort((a, b) => a - b)
  }
  const count = async (sql: string, p: unknown[] = []) => Number((await t.db.query<any>(sql, p)).rows[0].n)
  const stock = async () => (await t.db.query('SELECT stock FROM rewards_domain_rewardgift WHERE uuid = $1', [gift])).rows[0].stock

  it('test_last_gift_not_double_reserved', async () => {
    const results = await race(['staff.demo', 'other.demo'].map(name =>
      [name, '/api/v1/rewards/redemptions/', { gift_uuid: gift, expected_cost: 40, request_key: randomUUID() }]))
    expect(results).toEqual([201, 400])
    expect(await count('SELECT count(*) AS n FROM rewards_domain_rewardredemption')).toBe(1)
    expect(await stock()).toBe(0)
  })

  it('test_team_allowance_not_overspent', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [emp.staff.team_id, emp.other.uuid])
    await t.db.query('INSERT INTO rewards_domain_teamstarallowance (month, "limit", team_id) VALUES ($1, 5, $2)',
      [t.run(() => localDate()).slice(0, 8) + '01', emp.staff.team_id])
    const results = await race([emp.staff, emp.other].map(person =>
      ['leader.demo', '/api/v1/rewards/stars/grant/', { employee_uuid: person.uuid, amount: 4, reason: 'concurrent' }]))
    expect(results).toEqual([201, 400])
  })

  it('test_same_request_not_held_or_refunded_twice_under_retry', async () => {
    const url = '/api/v1/rewards/redemptions/'
    const payload = { gift_uuid: gift, expected_cost: 40, request_key: randomUUID() }
    expect(await race([['staff.demo', url, payload], ['staff.demo', url, payload]])).toEqual([200, 201])
    const [redemption] = (await t.db.query<any>('SELECT uuid FROM rewards_domain_rewardredemption')).rows
    expect(await t.run(() => star_balance({ uuid: emp.staff.uuid }))).toBe(60)
    expect(await count("SELECT count(*) AS n FROM rewards_domain_starledgerentry WHERE entry_type = 'hold'")).toBe(1)
    const cancel = { action: 'cancel', note: 'Kiểm thử retry' }
    expect(await race([['staff.demo', url + redemption.uuid + '/decision/', cancel], ['staff.demo', url + redemption.uuid + '/decision/', cancel]])).toEqual([200, 200])
    expect(await t.run(() => star_balance({ uuid: emp.staff.uuid }))).toBe(100)
    expect(await count("SELECT count(*) AS n FROM rewards_domain_starledgerentry WHERE entry_type = 'refund'")).toBe(1)
    expect(await stock()).toBe(1)
  })
})
