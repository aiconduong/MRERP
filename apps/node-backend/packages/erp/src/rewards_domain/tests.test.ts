// Port of rewards_domain/tests.py (RewardsApiTests).
import { localDate, makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import * as services from './services.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

async function notifyFallback() {
  try { await import('../dashboard_domain/services.js' as string) } catch { services._deps.notify_many = async () => undefined }
}

describe('RewardsApiTests', () => {
  let t: TestApp
  const emp: Record<string, { uuid: string; team_id: string | null }> = {}
  const uid: Record<string, number> = {}

  beforeEach(async () => {
    t = await erpTestApp([register])
    await notifyFallback()
    await t.run(() => seed_demo({ password: 'Local-Demo-1234!', stdout: { write: () => true } }))
    for (const [name, code] of [['staff', 'STF01'], ['other', 'OTH01'], ['leader', 'LDR01']]) {
      emp[name] = (await t.db.query('SELECT uuid, team_id FROM people_domain_employee WHERE employee_code = $1', [code])).rows[0]
    }
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    await t.db.query('INSERT INTO rewards_domain_teamstarallowance (month, "limit", team_id) VALUES ($1, 100, $2)', [localDate().slice(0, 8) + '01', emp.staff.team_id])
  })

  const login = (username: string) => t.client.login(uid[username])

  it('test_leader_recognition_is_team_scoped_and_does_not_add_stars', async () => {
    await login('leader.demo')
    const response = await t.client.post('/api/v1/rewards/recognitions/', { recipient_uuids: [emp.staff.uuid], category: 'Hợp tác', message: 'Hỗ trợ Team rất tốt' })
    expect(response.status).toBe(201)
    expect((await t.db.query('SELECT count(*)::int AS n FROM rewards_domain_starledgerentry')).rows[0].n).toBe(0)
    const outside = await t.client.post('/api/v1/rewards/recognitions/', { recipient_uuids: [emp.other.uuid], category: 'Hợp tác', message: 'Ngoài Team' })
    expect(outside.status).toBe(403)
    const self_grant = await t.client.post('/api/v1/rewards/recognitions/', { recipient_uuids: [emp.leader.uuid], category: 'Tự ghi', message: 'Không hợp lệ' })
    expect(self_grant.status).toBe(403)
  })

  it('test_star_ledger_balance_leaderboard_and_negative_guard', async () => {
    await login('leader.demo')
    const granted = await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.staff.uuid, amount: 12, reason: 'Hoàn thành mục tiêu' })
    expect(granted.status).toBe(201)
    const denied = await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.other.uuid, amount: 1, reason: 'Ngoài scope' })
    expect(denied.status).toBe(403)
    const negative = await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.staff.uuid, amount: -13, reason: 'Điều chỉnh' })
    expect(negative.status).toBe(403)

    t.client.logout()
    await login('staff.demo')
    const balance = await t.client.get('/api/v1/rewards/stars/me/')
    expect(balance.status).toBe(200)
    expect(balance.json.balance).toBe(12)
    const leaderboard = await t.client.get('/api/v1/rewards/leaderboard/?period=month')
    expect(leaderboard.status).toBe(200)
    expect(leaderboard.json[0].stars).toBe(12)
    expect(leaderboard.json[0]).not.toHaveProperty('ledger')
    expect((await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.other.uuid, amount: 1, reason: 'Không quyền' })).status).toBe(403)
  })

  it('test_star_grant_idempotency_prevents_duplicate_credit', async () => {
    await login('leader.demo')
    const payload = { employee_uuid: emp.staff.uuid, amount: 5, reason: 'Idempotent grant', idempotency_key: 'reward-test-once' }
    const first = await t.client.post('/api/v1/rewards/stars/grant/', payload)
    const second = await t.client.post('/api/v1/rewards/stars/grant/', payload)
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(first.json.uuid).toBe(second.json.uuid)
    expect((await t.db.query("SELECT count(*)::int AS n FROM rewards_domain_starledgerentry WHERE idempotency_key = 'reward-test-once'")).rows[0].n).toBe(1)
    const changed = await t.client.post('/api/v1/rewards/stars/grant/', { ...payload, amount: 6 })
    expect(changed.status).toBe(400)
  })

  it('serializes star entries, recognitions and the router root like DRF', async () => {
    await login('leader.demo')
    const granted = await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.staff.uuid, amount: 3, reason: '  Tốt  ' })
    expect(Object.keys(granted.json)).toEqual(['uuid', 'employee', 'employee_name', 'amount', 'entry_type', 'entry_type_label', 'reason', 'actor_name', 'created_at'])
    expect(granted.json).toMatchObject({ employee: emp.staff.uuid, amount: 3, entry_type: 'grant', entry_type_label: 'Cấp sao', reason: 'Tốt' })
    expect(granted.json.created_at).toMatch(/\+07:00$/)
    const made = await t.client.post('/api/v1/rewards/recognitions/', { recipient_uuids: [emp.staff.uuid], category: 'Hợp tác', message: 'Tốt' })
    expect(Object.keys(made.json)).toEqual(['uuid', 'sender', 'sender_name', 'sender_code', 'recipients', 'recipient_names', 'category', 'message', 'created_at'])
    expect(made.json.recipients).toEqual([emp.staff.uuid])
    const list = await t.client.get(`/api/v1/rewards/recognitions/?employee_uuid=${emp.staff.uuid}&month=${localDate().slice(0, 7)}`)
    expect(list.status).toBe(200)
    expect(list.json.count).toBe(1)
    expect((await t.client.get('/api/v1/rewards/recognitions/?month=2026-13')).json.detail).toBe('Tháng không hợp lệ.')
    expect((await t.client.get('/api/v1/rewards/recognitions/?employee_uuid=x')).json.detail).toBe('Must be a valid UUID.')
    const bad = await t.client.post('/api/v1/rewards/stars/grant/', { employee_uuid: emp.staff.uuid, amount: 0, reason: '' })
    expect(bad.json.errors).toEqual({ amount: ['Số sao phải khác 0.'], reason: ['Trường này không được bỏ trống.'] })
    expect((await t.client.get('/api/v1/rewards/leaderboard/?period=week')).json.errors).toEqual({ period: ['Chọn month, quarter hoặc year.'] })
    expect((await t.client.get('/api/v1/rewards/')).json).toEqual({ recognitions: 'http://testserver/api/v1/rewards/recognitions/' })
  })
})
