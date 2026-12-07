// Port of dashboard_domain/tests.py (DashboardApiTests) on the seed_demo accounts.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register as feed } from '../feed_domain/urls.js'
import { register } from './urls.js'
import { purge_expired_data } from './tasks.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

describe('DashboardApiTests', () => {
  let t: TestApp
  let media: string
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const emp = async (username: string) => (await t.db.query<{ uuid: string }>(
    'SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0].uuid
  const login_as = async (username: string) => { const id = await uid(username); await t.client.login(id); return id }
  const notification = async (recipient: string, title: string) => (await t.db.query<{ uuid: string }>(
    `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
     VALUES (gen_random_uuid(), 'account', $1, '', 'profile', NULL, NULL, NULL, clock_timestamp(), $2) RETURNING uuid`, [title, recipient])).rows[0].uuid

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'dashboard-media-'))
    t = await erpTestApp([register, feed], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('test_general_and_private_are_separated_and_read_all_is_scoped', async () => {
    await login_as('staff.demo')
    const created = await t.client.post('/api/v1/feed/posts/', { content: 'Toàn công ty', company_scope: 'true', employee_uuids: '[]', team_uuids: '[]', is_official: 'false' })
    expect(created.status).toBe(201)
    await notification(await emp('staff.demo'), 'Riêng Staff')
    const other = await emp('other.demo')
    await notification(other, 'Riêng Beta')
    const dashboard = await t.client.get('/api/v1/dashboard/')
    expect(dashboard.status).toBe(200)
    expect(dashboard.json.general.company_posts.length).toBe(1)
    expect(dashboard.json.private.notifications.map((item: any) => item.title)).toEqual(['Riêng Staff'])
    expect((await t.client.post('/api/v1/dashboard/notifications/read-all/')).status).toBe(204)
    expect((await t.db.query('SELECT read_at FROM dashboard_domain_notification WHERE recipient_id = $1', [other])).rows[0].read_at).toBeNull()
  })

  it('test_inactive_employment_is_denied', async () => {
    await login_as('staff.demo')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [await emp('staff.demo')])
    expect((await t.client.get('/api/v1/dashboard/')).status).toBe(403)
  })

  it('test_locked_account_cannot_read_dashboard_or_mark_notifications', async () => {
    const user = await login_as('staff.demo')
    const item = await notification(await emp('staff.demo'), 'Kiểm thử')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user])
    expect((await t.client.get('/api/v1/dashboard/')).status).toBe(403)
    expect((await t.client.post(`/api/v1/dashboard/notifications/${item}/read/`)).status).toBe(403)
    expect((await t.client.post('/api/v1/dashboard/notifications/read-all/')).status).toBe(403)
    expect((await t.db.query('SELECT read_at FROM dashboard_domain_notification WHERE uuid = $1', [item])).rows[0].read_at).toBeNull()
  })

  it('test_notification_retention_removes_only_items_older_than_30_days', async () => {
    await login_as('staff.demo')
    const staff = await emp('staff.demo')
    const old = await notification(staff, 'Old')
    const recent = await notification(staff, 'Recent')
    await t.db.query("UPDATE dashboard_domain_notification SET created_at = now() - interval '31 days' WHERE uuid = $1", [old])
    await t.run(() => purge_expired_data())
    expect((await t.db.query('SELECT 1 FROM dashboard_domain_notification WHERE uuid = $1', [old])).rows.length).toBe(0)
    expect((await t.db.query('SELECT 1 FROM dashboard_domain_notification WHERE uuid = $1', [recent])).rows.length).toBe(1)
  })

  // Node-side checks of the payload shape the Python tests read through .data.
  it('notification read marks only own items and answers the scoped 404 body', async () => {
    await login_as('staff.demo')
    const mine = await notification(await emp('staff.demo'), 'Của tôi')
    const theirs = await notification(await emp('other.demo'), 'Của Beta')
    let r = await t.client.post(`/api/v1/dashboard/notifications/${theirs}/read/`)
    expect(r.status).toBe(404)
    expect(r.json).toEqual({ detail: 'Không tìm thấy thông báo trong scope.' })
    r = await t.client.post(`/api/v1/dashboard/notifications/${mine}/read/`)
    expect(r.status).toBe(204)
    const d = await t.client.get('/api/v1/dashboard/')
    expect(Object.keys(d.json.private.notifications[0])).toEqual(['uuid', 'kind', 'kind_label', 'title', 'body', 'target_type', 'target_uuid', 'is_read', 'read_at', 'created_at'])
    expect(d.json.private.notifications[0]).toMatchObject({ kind_label: 'Tài khoản', is_read: true })
    expect(d.json.private.unread_count).toBe(0)
    expect(d.json.general.guides.map((g: any) => g.id)).toEqual(['profile', 'security', 'scope'])
    expect(d.json.private.warnings).toEqual([])
  })
})
