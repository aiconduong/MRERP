// Port of preferences_domain/tests.py plus the platform behaviour every ERP endpoint relies on.
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeUser } from '../platform/testing.js'
import { register } from './views.js'
import { actor_payload } from '../mock_identity/views.js'
import { authUser } from '@mrerp/core'

describe('preferences_domain', () => {
  let t: TestApp
  let staff: number
  beforeEach(async () => {
    t = await erpTestApp([register])
    staff = await makeUser(t.db, { username: 'staff.demo', groups: ['People Staff'] })
    await makeEmployee(t.db, { code: 'MRE900', userId: staff })
  })

  it('employee can read and update own preferences', async () => {
    await t.client.login(staff)
    let r = await t.client.get('/api/v1/settings/me/')
    expect(r.status).toBe(200)
    expect(r.json.social_notifications_enabled).toBe(true)
    expect(r.json.employment_status_label).toBe('Chính thức')
    expect(r.json.updated_at).toMatch(/\+07:00$/)
    r = await t.client.patch('/api/v1/settings/me/', { social_notifications_enabled: false })
    expect(r.status).toBe(200)
    expect(r.json.social_notifications_enabled).toBe(false)
    expect(r.json.mandatory_notifications).toContain('account')
  })

  // User 22/12/2026 (ADR-0181): choose the screen the app opens on.
  it('stores the start screen for this person only and puts it in the session', async () => {
    const session = async (id: number) => t.run(async () => actor_payload(await authUser(t.db, (await t.db.query('SELECT * FROM auth_user WHERE id = $1', [id])).rows[0] as any)))
    const other = await makeUser(t.db, { username: 'other.demo', groups: ['People Staff'] })
    await makeEmployee(t.db, { code: 'MRE903', userId: other })
    expect((await session(staff)).start_screen).toBe('feed')
    await t.client.login(staff)
    const url = '/api/v1/settings/me/start-screen/'
    const r = await t.client.put(url, { start_screen: 'clock' })
    expect([r.status, r.json]).toEqual([200, { start_screen: 'clock' }])
    expect((await session(staff)).start_screen).toBe('clock')
    expect((await session(other)).start_screen).toBe('feed')
    for (const start_screen of ['admin', '', null]) expect((await t.client.put(url, { start_screen })).status).toBe(400)
    // The social switch does not touch it.
    await t.client.patch('/api/v1/settings/me/', { social_notifications_enabled: false })
    expect((await session(staff)).start_screen).toBe('clock')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [staff])
    expect((await t.client.put(url, { start_screen: 'feed' })).status).toBe(403)
  })

  it('locked account is denied', async () => {
    await t.client.login(staff)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [staff])
    expect((await t.client.get('/api/v1/settings/me/')).status).toBe(403)
  })

  it('anonymous gets DRF not_authenticated as 403', async () => {
    const r = await t.client.get('/api/v1/settings/me/')
    expect(r.status).toBe(403)
    expect(r.json).toMatchObject({ code: 'not_authenticated', detail: 'Authentication credentials were not provided.' })
    expect(r.json.correlation_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('missing capability and invalid employment are refused', async () => {
    const other = await makeUser(t.db, { username: 'nogroup' })
    await makeEmployee(t.db, { code: 'MRE901', userId: other })
    await t.client.login(other)
    expect((await t.client.get('/api/v1/settings/me/')).json).toMatchObject({ code: 'permission_denied', detail: 'Bạn không có quyền quản lý cài đặt cá nhân.' })
    const left = await makeUser(t.db, { username: 'left', groups: ['People Staff'] })
    await makeEmployee(t.db, { code: 'MRE902', userId: left, status: 'terminated' })
    await t.client.login(left)
    expect((await t.client.get('/api/v1/settings/me/')).json.detail).toBe('Trạng thái công việc không hợp lệ.')
  })

  it('validation errors use the DRF shape', async () => {
    await t.client.login(staff)
    const r = await t.client.patch('/api/v1/settings/me/', {})
    expect(r.status).toBe(400)
    expect(r.json).toMatchObject({ code: 'validation_error', detail: 'Dữ liệu gửi lên không hợp lệ.', errors: { social_notifications_enabled: ['Trường này là bắt buộc.'] } })
  })

  it('unsafe requests need the CSRF token; unknown methods are 405', async () => {
    await t.client.login(staff)
    const r = await t.client.patch('/api/v1/settings/me/', { social_notifications_enabled: true }, { 'x-csrftoken': 'x'.repeat(64) })
    expect(r.status).toBe(403)
    expect(r.json.detail).toBe("CSRF Failed: CSRF token from the 'X-Csrftoken' HTTP header incorrect.")
    const m = await t.client.post('/api/v1/settings/me/', {})
    expect(m.status).toBe(405)
    expect(m.json.code).toBe('method_not_allowed')
  })

  it('native identity: idle sessions expire and must-change-password blocks the API', async () => {
    const n = await erpTestApp([register], { db: t.db, config: { identityMode: 'native' } })
    await n.client.login(staff, { native_seen: Date.now() / 1000 - 8 * 86400 })
    let r = await n.client.get('/api/v1/settings/me/')
    expect(r.status).toBe(401)
    expect(r.json).toEqual({ detail: 'Phiên đăng nhập đã hết hiệu lực.', code: 'not_authenticated' })
    const u = await makeUser(t.db, { username: 'mustchange', groups: ['People Staff'] })
    await makeEmployee(t.db, { code: 'MRE903', userId: u, mustChangePassword: true })
    await n.client.login(u)
    r = await n.client.get('/api/v1/settings/me/')
    expect(r.status).toBe(403)
    expect(r.json.code).toBe('password_change_required')
  })

  it('a session whose password changed is anonymous', async () => {
    await t.client.login(staff)
    await t.db.query("UPDATE auth_user SET password = 'pbkdf2_sha256$1000$x$y' WHERE id = $1", [staff])
    expect((await t.client.get('/api/v1/settings/me/')).json.code).toBe('not_authenticated')
  })

  it('missing trailing slash redirects like APPEND_SLASH', async () => {
    const r = await t.client.get('/api/v1/settings/me')
    expect(r.status).toBe(301)
    expect(r.headers.location).toBe('/api/v1/settings/me/')
  })
})
