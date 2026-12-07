// Port of rewards_domain/test_compact_rewards.py (CompactRewardsTests).
import { makePassword } from '@mrerp/core'
import type { App } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { CRMContextView } from '../people_domain/crm_bridge.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { RewardsCRMContextView } from './crm_context.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

/** config/urls.py: the two CRM integration paths next to api/v1/rewards/. */
const integrations = (app: App) => {
  app.mount('/api/v1/integrations/crm/context/', CRMContextView)
  app.mount('/api/v1/integrations/crm/rewards-context/', RewardsCRMContextView)
}

describe('CompactRewardsTests', () => {
  let t: TestApp
  const uid: Record<string, number> = {}
  let staff: string

  beforeEach(async () => {
    t = await erpTestApp([register, integrations])
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const u of (await t.db.query<{ id: number; username: string }>('SELECT id, username FROM auth_user')).rows) uid[u.username] = u.id
    staff = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'STF01'")).rows[0].uuid
  })

  const login = (username: string) => t.client.login(uid[username])

  it('test_only_hr_manages_catalog_including_existing_gifts', async () => {
    const payload = { title: 'Quà kiểm thử', category: 'Sách', cost: 20, stock: 2, active: true }
    await login('hr.demo')
    const made = await t.client.post('/api/v1/rewards/gifts/', payload)
    expect(made.status, made.text).toBe(201)
    const url = `/api/v1/rewards/gifts/${made.json.uuid}/`
    for (const username of ['ceo.demo', 'leader.demo', 'staff.demo']) {
      await login(username)
      expect((await t.client.post('/api/v1/rewards/gifts/', payload)).status).toBe(403)
      expect((await t.client.patch(url, { active: false, updated_at: made.json.updated_at })).status).toBe(403)
    }
    await login('hr.demo')
    expect((await t.client.patch(url, { active: false, updated_at: made.json.updated_at })).status).toBe(200)
    await login('ceo.demo')
    expect((await t.client.get('/api/v1/rewards/gifts/')).json).toEqual([])
  })

  it('test_paginated_history_is_own_only_and_beyond_100', async () => {
    for (let i = 0; i < 110; i++) {
      await t.db.query(`INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
        VALUES (gen_random_uuid(), 1, 'grant', $1, NULL, clock_timestamp(), $2, $3, NULL)`, [`Grant ${i}`, uid['hr.demo'], staff])
    }
    const other = (await t.db.query("SELECT uuid FROM people_domain_employee WHERE employee_code = 'OTH01'")).rows[0].uuid
    await t.db.query(`INSERT INTO rewards_domain_starledgerentry (uuid, amount, entry_type, reason, idempotency_key, created_at, actor_id, employee_id, allowance_id)
      VALUES (gen_random_uuid(), 999, 'grant', 'Private other', NULL, clock_timestamp(), $1, $2, NULL)`, [uid['hr.demo'], other])
    await login('staff.demo')
    const rows: any[] = []
    for (let page = 1; page < 6; page++) {
      const response = await t.client.get(`/api/v1/rewards/stars/history/?page=${page}&employee_uuid=${other}`)
      expect(response.status).toBe(200)
      expect(response.json.count).toBe(110)
      rows.push(...response.json.results)
    }
    expect(new Set(rows.map(r => r.uuid)).size).toBe(110)
    expect(JSON.stringify(rows)).not.toContain('Private other')
    expect(rows[0]).not.toHaveProperty('idempotency_key')
  })

  it('test_rewards_context_without_crm_grant_and_redaction', async () => {
    await login('staff.demo')
    const response = await t.client.get('/api/v1/integrations/crm/rewards-context/')
    expect(response.status, response.text).toBe(200)
    expect(response.json.purpose).toBe('rewards_leaderboard')
    expect(response.json.role).toBe('rewards_reader')
    expect(response.json.teams.length).toBeGreaterThan(1)
    expect(new Set(Object.keys(response.json.employees[0]))).toEqual(new Set(['uuid', 'code', 'name', 'team_uuid', 'job_title', 'rank']))
    expect((await t.client.get('/api/v1/integrations/crm/context/')).status).toBe(403)
    expect((await t.client.post('/api/v1/integrations/crm/rewards-context/')).status).toBe(405)
  })

  it('test_missing_capability_inactive_and_terminated_are_denied', async () => {
    const urls = ['/api/v1/rewards/stars/history/', '/api/v1/integrations/crm/rewards-context/']
    const user = uid['staff.demo']
    for (const mode of ['no_capability', 'inactive', 'terminated']) {
      await t.db.query('UPDATE people_domain_employee SET employment_status = $1 WHERE uuid = $2', [mode === 'terminated' ? 'terminated' : 'official', staff])
      await t.db.query('UPDATE auth_user SET is_active = $1 WHERE id = $2', [mode !== 'inactive', user])
      let groups: number[] = []
      if (mode === 'no_capability') {
        groups = (await t.db.query<{ group_id: number }>('SELECT group_id FROM auth_user_groups WHERE user_id = $1', [user])).rows.map(r => r.group_id)
        await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
      }
      await login('staff.demo')
      for (const url of urls) expect((await t.client.get(url)).status, `${mode} ${url}`).toBe(403)
      if (mode === 'no_capability') for (const g of groups) await t.db.query('INSERT INTO auth_user_groups (user_id, group_id) VALUES ($1, $2)', [user, g])
    }
  })

  it('test_production_context_rejects_unsigned_request', async () => {
    const p = await erpTestApp([register, integrations], { db: t.db, config: { env: 'production' } })
    await p.client.login(uid['staff.demo'])
    expect((await p.client.get('/api/v1/integrations/crm/rewards-context/')).status).toBe(403)
  })
})
