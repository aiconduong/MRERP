// Port of feed_domain/test_pin_edit.py (FeedPinEditTests).
// User 03/12/2026 (ADR-0132): the "⋯" menu of a Bảng tin post can pin (HR/CEO, at most 3) and edit (author, content only).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

function multipart(fields: Record<string, unknown>) {
  const boundary = 'BoUnDaRyerpfeedpinedit'
  const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`)
  return { body: Buffer.from(parts.join('') + `--${boundary}--\r\n`), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('FeedPinEditTests', () => {
  let t: TestApp
  let media: string
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string; team_id: string | null }>(
    'SELECT e.uuid, e.team_id FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0]
  const login_as = async (username: string) => { const id = await uid(username); await t.client.login(id); return id }
  const create_post = async (content = 'Bài thử', overrides: Record<string, unknown> = {}) => {
    const m = multipart({ content, company_scope: 'true', employee_uuids: '[]', team_uuids: '[]', is_official: 'false', ...overrides })
    const response = await t.client.post('/api/v1/feed/posts/', m.body, m.headers)
    expect(response.status).toBe(201)
    return response.json.uuid as string
  }
  const pin = (uuid: string, method: 'put' | 'delete' = 'put') =>
    method === 'put' ? t.client.put(`/api/v1/feed/posts/${uuid}/pin/`) : t.client.delete(`/api/v1/feed/posts/${uuid}/pin/`)
  const postRow = async (uuid: string) => (await t.db.query('SELECT * FROM feed_domain_post WHERE uuid = $1', [uuid])).rows[0]
  // Python sleeps nothing between posts; created_at comes from now() per request, so give each post its own instant.
  let clock = Date.parse('2026-12-03T03:00:00Z')

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'feed-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    t.rt.now = () => new Date((clock += 1000))
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  // User 22/12/2026: "phải xem được những ai react".
  it('lists who reacted to a post and a comment, only for people who can see the post', async () => {
    await login_as('staff.demo')
    const mine = await employee('staff.demo')
    const post = await create_post('Chỉ cho HR', { company_scope: 'false', employee_uuids: JSON.stringify([(await employee('hr.demo')).uuid]) })
    const url = `/api/v1/feed/posts/${post}/reaction/`
    expect((await t.client.get(url)).json).toEqual({ results: [] })
    await t.client.put(url, { kind: 'love' })
    const comment = (await t.client.post(`/api/v1/feed/posts/${post}/comments/`, { content: 'Chào' })).json.uuid
    const commentUrl = `/api/v1/feed/comments/${comment}/reaction/`
    await login_as('hr.demo')
    await t.client.put(url, { kind: 'like' })
    await t.client.put(commentUrl, { kind: 'celebrate' })
    const seen = await t.client.get(url)
    expect(seen.status).toBe(200)
    expect(seen.json.results.map((r: { kind: string }) => r.kind)).toEqual(['like', 'love'])
    const row = (await t.db.query<{ employee_code: string; display_name: string; name: string | null }>('SELECT e.employee_code, e.display_name, t.name FROM people_domain_employee e LEFT JOIN people_domain_team t ON t.uuid = e.team_id WHERE e.uuid = $1', [mine.uuid])).rows[0]
    expect(seen.json.results[1]).toEqual({ kind: 'love', employee_code: row.employee_code, display_name: row.display_name, team_name: row.name })
    expect((await t.client.get(commentUrl)).json.results.map((r: { kind: string }) => r.kind)).toEqual(['celebrate'])
    await login_as('other.demo')
    expect((await t.client.get(url)).status).toBe(404)
    expect((await t.client.get(commentUrl)).status).toBe(404)
    await login_as('staff.demo')
    await t.client.delete(`/api/v1/feed/comments/${comment}/`)
    expect((await t.client.get(commentUrl)).status).toBe(404)
  })

  it('test_hr_pins_post_and_it_comes_first_for_everyone', async () => {
    await login_as('staff.demo')
    const older = await create_post('Bài cũ')
    await create_post('Bài mới')
    await login_as('hr.demo')
    const response = await pin(older)
    expect(response.status).toBe(200)
    expect(response.json.pinned).toBe(true)
    await login_as('other.demo')
    const first = (await t.client.get('/api/v1/feed/posts/')).json.results[0]
    expect(String(first.uuid)).toBe(String(older))
    expect(first.pinned).toBe(true)
    expect(first.can_pin).toBe(false)
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'feed.post.pinned'")).rows.length).toBeGreaterThan(0)
  })

  it('test_unpin_restores_time_order', async () => {
    await login_as('hr.demo')
    const older = await create_post('Bài cũ')
    const newer = await create_post('Bài mới')
    expect((await pin(older)).status).toBe(200)
    expect((await pin(older, 'delete')).status).toBe(200)
    const first = (await t.client.get('/api/v1/feed/posts/')).json.results[0]
    expect(String(first.uuid)).toBe(String(newer))
    expect(first.pinned).toBe(false)
  })

  it('test_staff_and_leader_cannot_pin', async () => {
    await login_as('staff.demo')
    const uuid = await create_post()
    expect((await pin(uuid)).status).toBe(403)
    await login_as('leader.demo')
    expect((await pin(uuid)).status).toBe(403)
    expect((await postRow(uuid)).pinned_at).toBeNull()
  })

  it('test_at_most_three_pins', async () => {
    await login_as('hr.demo')
    const uuids: string[] = []
    for (let index = 0; index < 4; index++) uuids.push(await create_post(`Bài ${index}`))
    for (const uuid of uuids.slice(0, 3)) expect((await pin(uuid)).status).toBe(200)
    expect((await pin(uuids[3])).status).toBe(400)
    expect((await t.db.query('SELECT count(*)::int AS n FROM feed_domain_post WHERE pinned_at IS NOT NULL')).rows[0].n).toBe(3)
  })

  it('test_cannot_pin_post_outside_own_view', async () => {
    await login_as('staff.demo')
    const uuid = await create_post('Bài thử', { company_scope: 'false', team_uuids: JSON.stringify([(await employee('staff.demo')).team_id]) })
    await login_as('hr.demo')
    expect((await pin(uuid)).status).toBe(404)
  })

  it('test_author_edits_content_and_post_is_marked_edited', async () => {
    await login_as('staff.demo')
    const uuid = await create_post('Nội dung đầu')
    const response = await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: '  Nội dung đã sửa  ' })
    expect(response.status).toBe(200)
    expect(response.json.content).toBe('Nội dung đã sửa')
    expect(response.json.edited_at).not.toBeNull()
    expect(response.json.can_edit).toBe(true)
    const event = (await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'feed.post.edited' ORDER BY created_at DESC LIMIT 1")).rows[0]
    expect(JSON.stringify(event.changes)).not.toContain('Nội dung')
  })

  it('test_edit_only_changes_content', async () => {
    await login_as('staff.demo')
    const uuid = await create_post('Nội dung đầu')
    await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: 'Mới', company_scope: false, is_official: true, team_uuids: [(await employee('staff.demo')).team_id] })
    const post = await postRow(uuid)
    expect(post.company_scope).toBe(true)
    expect(post.is_official).toBe(false)
    expect((await t.db.query('SELECT count(*)::int AS n FROM feed_domain_post_audience_teams WHERE post_id = $1', [uuid])).rows[0].n).toBe(0)
  })

  it('test_others_cannot_edit_even_moderators', async () => {
    await login_as('staff.demo')
    const uuid = await create_post('Nội dung đầu')
    for (const username of ['other.demo', 'hr.demo']) {
      await login_as(username)
      expect((await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: 'x' })).status).toBe(403)
      expect((await t.client.get('/api/v1/feed/posts/')).json.results[0].can_edit).toBe(false)
    }
    expect((await postRow(uuid)).content).toBe('Nội dung đầu')
  })

  it('test_empty_content_rejected_and_deleted_post_not_editable', async () => {
    await login_as('staff.demo')
    const uuid = await create_post('Nội dung đầu')
    expect((await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: '   ' })).status).toBe(400)
    expect((await t.client.delete(`/api/v1/feed/posts/${uuid}/`)).status).toBe(204)
    expect((await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: 'Sau xóa' })).status).toBe(404)
  })

  it('test_inactive_employee_blocked', async () => {
    await login_as('hr.demo')
    const uuid = await create_post()
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [(await employee('hr.demo')).uuid])
    expect((await pin(uuid)).status).toBe(403)
    expect((await t.client.patch(`/api/v1/feed/posts/${uuid}/`, { content: 'x' })).status).toBe(403)
  })
})
