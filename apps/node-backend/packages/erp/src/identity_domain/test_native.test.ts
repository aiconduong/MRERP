// Port of identity_domain/test_native.py (NativeIdentityTests).
import { existsSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { App } from '@mrerp/core'
import type { TestApp } from '../platform/testing.js'
import { identityTestApp, newClient, seedDemo, sessionKeyOf, setSessionKey, updateClientSession } from '../config/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'

const has = (rel: string) => existsSync(new URL(rel, import.meta.url))
const PASSWORD = 'Native-test-Only123!'
const NATIVE = { identityMode: 'native' as const, extra: { MRERP_MOCK_IDENTITY: 'false' } }

async function extraModules(): Promise<((app: App) => void)[]> {
  const out: ((app: App) => void)[] = []
  if (has('../people_domain/urls.ts')) out.push((await import('../people_domain/urls.js' as string)).register)
  if (has('../people_domain/crm_bridge.ts')) {
    const { CRMContextView } = await import('../people_domain/crm_bridge.js' as string)
    if (CRMContextView) out.push(app => app.mount('/api/v1/integrations/crm/context/', CRMContextView))
  }
  return out
}

describe('NativeIdentityTests', () => {
  let t: TestApp
  let employee: string

  beforeEach(async () => {
    t = await identityTestApp([app => registerAuth(app), ...await extraModules()], { config: NATIVE })
    const seeded = await seedDemo(t.db, PASSWORD)
    employee = seeded.employees['staff.demo']
    await t.db.query(`INSERT INTO people_domain_employeeaccountstate (must_change_password, revoked_group_names, previous_active_status, updated_at, employee_id)
      VALUES (false, '[]', NULL, now(), $1) ON CONFLICT (employee_id) DO UPDATE SET must_change_password = false`, [employee])
  })

  const login = (client = t.client) => client.post('/api/v1/auth/login/', { username: 'staff.demo', password: PASSWORD })

  it('test_login_logout_and_no_debug', async () => {
    expect((await login()).status).toBe(200)
    const r = await t.client.get('/api/v1/auth/session/')
    expect(r.json.authenticated).toBe(true)
    expect(r.json.debug_available).toBe(false)
    expect(r.json.auth_method).toBe('native')
    expect((await t.client.post('/api/v1/auth/debug/switch/', { username: 'ceo.demo' })).status).toBe(404)
    expect((await t.client.post('/api/v1/auth/logout/')).status).toBe(204)
    expect((await t.client.get('/api/v1/auth/session/')).json.authenticated).toBe(false)
  })

  describe('computer sessions (ADR-0187)', () => {
    const DAY = 86400
    const signedIn = async () => (await t.client.get('/api/v1/auth/session/')).json.authenticated
    const age = (started: number, seen: number) => updateClientSession(t, { native_started: Date.now() / 1000 - started, native_seen: Date.now() / 1000 - seen })
    const secondsLeft = async () => (await t.db.query<{ s: number }>('SELECT extract(epoch FROM expire_date - now())::float AS s FROM django_session WHERE session_key = $1', [sessionKeyOf(t.client)])).rows[0].s

    it('stays signed in up to 7 days without use, then ends', async () => {
      expect((await login()).status).toBe(200)
      expect(await secondsLeft()).toBeGreaterThan(7 * DAY - 60)
      await age(7 * DAY - 60, 7 * DAY - 60)
      expect(await signedIn()).toBe(true)
      await age(7 * DAY + 1, 7 * DAY + 1)
      expect(await signedIn()).toBe(false)
    })

    it('has no limit counted from the login while in use', async () => {
      await login()
      await age(60 * DAY, 3600)
      expect(await signedIn()).toBe(true)
    })

    it.skipIf(!has('../people_domain/urls.ts'))('using the ERP starts the 7 days again, also for a session opened under the 8 hour rule', async () => {
      await login()
      await updateClientSession(t, { native_started: Date.now() / 1000 - 7 * 3600, native_seen: Date.now() / 1000 - 3600, _session_expiry: 3600 })
      expect((await t.client.get('/api/v1/people/employees/me/')).status).toBe(200)
      expect(await secondsLeft()).toBeGreaterThan(7 * DAY - 60)
    })

    it('still ends at once when the password changes or the person leaves', async () => {
      await login()
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee])
      expect(await signedIn()).toBe(false)
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [employee])
      expect((await login()).status).toBe(200)
      await t.db.query("UPDATE auth_user SET password = 'other' WHERE username = 'staff.demo'")
      expect(await signedIn()).toBe(false)
    })
  })

  describe('phone sessions (ADR-0165)', () => {
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'
    const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'
    const DAY = 86400
    const phoneLogin = (ua: string) => t.client.post('/api/v1/auth/login/', { username: 'staff.demo', password: PASSWORD }, { 'user-agent': ua })
    const signedIn = async () => (await t.client.get('/api/v1/auth/session/')).json.authenticated
    const age = (seconds: number) => updateClientSession(t, { native_started: Date.now() / 1000 - seconds, native_seen: Date.now() / 1000 - seconds })

    it('stays signed in for months without use, until log out', async () => {
      for (const ua of [IPHONE, ANDROID]) {
        expect((await phoneLogin(ua)).status).toBe(200)
        await age(90 * DAY)
        expect(await signedIn()).toBe(true)
        expect((await t.client.post('/api/v1/auth/logout/')).status).toBe(204)
        expect(await signedIn()).toBe(false)
      }
    })

    it.skipIf(!has('../people_domain/urls.ts'))('using the app renews the cookie to the longest a browser keeps', async () => {
      await phoneLogin(IPHONE)
      await age(90 * DAY)
      expect((await t.client.get('/api/v1/people/employees/me/')).status).toBe(200)
      const left = (await t.db.query<{ s: number }>('SELECT extract(epoch FROM expire_date - now())::float AS s FROM django_session WHERE session_key = $1', [sessionKeyOf(t.client)])).rows[0].s
      expect(left).toBeGreaterThan(399 * DAY)
    })

    it('still ends at once when the person leaves or the password changes', async () => {
      await phoneLogin(IPHONE)
      await t.db.query("UPDATE auth_user SET password = 'other' WHERE username = 'staff.demo'")
      expect(await signedIn()).toBe(false)
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee])
      expect((await phoneLogin(IPHONE)).status).toBe(401)
    })

    it('ends when the employee is terminated', async () => {
      await phoneLogin(IPHONE)
      await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee])
      expect(await signedIn()).toBe(false)
    })

    it('a computer does not get the phone rule', async () => {
      expect((await phoneLogin('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')).status).toBe(200)
      await age(8 * DAY)
      expect(await signedIn()).toBe(false)
    })
  })

  it('test_account_and_employment_rechecked', async () => {
    await login()
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [employee])
    expect((await t.client.get('/api/v1/auth/session/')).json.authenticated).toBe(false)
    expect((await login()).status).toBe(401)
  })

  it.skipIf(!has('../people_domain/urls.ts'))('test_temporary_password_blocks_business_but_can_change', async () => {
    const userId = (await t.db.query('SELECT identity_user_id FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0].identity_user_id
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [userId])
    await t.db.query('DELETE FROM auth_user_user_permissions WHERE user_id = $1', [userId])
    await t.db.query('UPDATE people_domain_employeeaccountstate SET must_change_password = true WHERE employee_id = $1', [employee])
    await login()
    expect((await t.client.get('/api/v1/people/employees/')).json.code).toBe('password_change_required')
    const r = await t.client.post('/api/v1/people/employees/me/change-password/', { current_password: PASSWORD, new_password: 'New-Private-Test-456!' })
    expect(r.status).toBe(204)
    expect((await t.client.get('/api/v1/auth/session/')).json.must_change_password).toBe(false)
  })

  it('test_throttle_and_cache_failure_fail_closed', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await t.client.post('/api/v1/auth/login/', { username: 'absent', password: 'wrong' })).status).toBe(401)
    }
    expect((await t.client.post('/api/v1/auth/login/', { username: 'absent', password: 'wrong' })).status).toBe(429)
    t.config.cache.add = async () => { throw new Error('ConnectionError') }
    expect((await login()).status).toBe(503)
  })

  it('test_login_requires_csrf', async () => {
    const r = await t.client.post('/api/v1/auth/login/', { username: 'staff.demo', password: PASSWORD }, { 'x-csrftoken': 'x'.repeat(64) })
    expect(r.status).toBe(403)
  })

  it.skipIf(!has('../people_domain/identity_adapter.ts'))('test_lock_then_unlock_does_not_revive_old_session', async () => {
    const { set_account_active } = await import('../people_domain/identity_adapter.js' as string)
    await login()
    const row = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0]
    await t.run(() => set_account_active({ employee: row, active: false }))
    await t.run(() => set_account_active({ employee: row, active: true }))
    expect((await t.client.get('/api/v1/auth/session/')).json.authenticated).toBe(false)
  })

  it('test_logged_out_cookie_cannot_be_replayed', async () => {
    expect((await login()).status).toBe(200)
    const old_cookie = sessionKeyOf(t.client)
    expect((await t.client.post('/api/v1/auth/logout/')).status).toBe(204)
    const replay = newClient(t)
    setSessionKey(replay, old_cookie)
    expect((await replay.get('/api/v1/auth/session/')).json.authenticated).toBe(false)
  })

  it.skipIf(!has('../people_domain/urls.ts'))('test_authenticated_session_still_requires_csrf_for_profile_write', async () => {
    expect((await login()).status).toBe(200)
    const before = (await t.db.query('SELECT display_name, version FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0]
    const browser = newClient(t)
    setSessionKey(browser, sessionKeyOf(t.client))
    const response = await browser.patch('/api/v1/people/employees/me/', { display_name: 'QA forged request', expected_version: before.version }, { 'x-csrftoken': 'x'.repeat(64) })
    expect(response.status).toBe(403)
    expect((await t.db.query('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [employee])).rows[0].display_name).toBe(before.display_name)
  })

  it.skipIf(!has('../people_domain/crm_bridge.ts'))('test_native_staff_cannot_switch_role_using_headers', async () => {
    expect((await login()).status).toBe(200)
    const response = await t.client.get('/api/v1/integrations/crm/context/', { 'x-role': 'ceo', 'x-employee-uuid': 'ceo.demo' })
    expect(response.status).toBe(403)
  })
})
