// Port of feed_domain/tests.py (FeedApiTests) on the seed_demo accounts, through the HTTP API like the Python suite.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

interface Upload { name: string; data: Buffer; type: string }

/** APIClient format="multipart" */
function multipart(fields: Record<string, unknown>, files: Upload[] = [], fileField = 'attachments') {
  const boundary = 'BoUnDaRyerpfeedtests'
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) continue
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`))
  }
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`))
    parts.push(f.data, Buffer.from('\r\n'))
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('FeedApiTests', () => {
  let t: TestApp
  let media: string
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string; team_id: string | null }>(
    'SELECT e.uuid, e.team_id FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0]
  const login_as = async (username: string) => { const id = await uid(username); await t.client.login(id); return id }
  const create_post = async (overrides: Record<string, unknown> = {}, files: Upload[] = []) => {
    const payload = { content: 'Thông tin vận hành hôm nay', company_scope: 'true', employee_uuids: JSON.stringify([]), team_uuids: JSON.stringify([]), is_official: 'false', ...overrides }
    const m = multipart(payload, files)
    return t.client.post('/api/v1/feed/posts/', m.body, m.headers)
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'feed-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('test_active_staff_can_publish_company_post_and_other_staff_can_read', async () => {
    await login_as('staff.demo')
    const response = await create_post()
    expect(response.status).toBe(201)
    await login_as('other.demo')
    const listed = await t.client.get('/api/v1/feed/posts/')
    expect(listed.status).toBe(200)
    expect(listed.json.count).toBe(1)
  })

  it('test_team_post_does_not_leak_and_share_cannot_expand', async () => {
    await login_as('staff.demo')
    const team_id = (await employee('staff.demo')).team_id
    const post = (await create_post({ company_scope: 'false', team_uuids: JSON.stringify([team_id]) })).json
    await login_as('other.demo')
    expect((await t.client.get('/api/v1/feed/posts/')).json.count).toBe(0)
    await login_as('staff.demo')
    const expanded = await t.client.post(`/api/v1/feed/posts/${post.uuid}/share/`, { content: 'share', company_scope: true, employee_uuids: [], team_uuids: [] })
    expect(expanded.status).toBe(400)
  })

  it('test_author_can_manage_direct_post_without_being_in_its_audience', async () => {
    await login_as('leader.demo')
    const other = await employee('other.demo')
    const post = await create_post({ company_scope: 'false', employee_uuids: JSON.stringify([other.uuid]) })
    expect(post.status).toBe(201)
    const listed = await t.client.get('/api/v1/feed/posts/')
    expect(listed.json.results.map((item: any) => String(item.uuid))).toContain(post.json.uuid)
  })

  it('test_comment_reply_depth_reaction_uniqueness_and_soft_delete', async () => {
    await login_as('staff.demo')
    const post = (await create_post()).json
    const root = (await t.client.post(`/api/v1/feed/posts/${post.uuid}/comments/`, { content: 'Bình luận' })).json
    const reply = (await t.client.post(`/api/v1/feed/posts/${post.uuid}/comments/`, { content: 'Trả lời', parent_uuid: root.uuid })).json
    const too_deep = await t.client.post(`/api/v1/feed/posts/${post.uuid}/comments/`, { content: 'Quá sâu', parent_uuid: reply.uuid })
    expect(too_deep.status).toBe(400)
    const endpoint = `/api/v1/feed/posts/${post.uuid}/reaction/`
    expect((await t.client.put(endpoint, { kind: 'like' })).status).toBe(200)
    expect((await t.client.put(endpoint, { kind: 'love' })).status).toBe(200)
    expect((await t.db.query('SELECT count(*)::int AS n FROM feed_domain_postreaction WHERE post_id = $1', [post.uuid])).rows[0].n).toBe(1)
    expect((await t.client.delete(`/api/v1/feed/comments/${root.uuid}/`)).status).toBe(204)
    expect((await t.db.query('SELECT deleted_at FROM feed_domain_comment WHERE uuid = $1', [root.uuid])).rows[0].deleted_at).not.toBeNull()
  })

  it('test_hr_can_publish_official_and_moderate_while_staff_cannot_mark_official', async () => {
    await login_as('staff.demo')
    const denied = await create_post({ is_official: 'true' })
    expect(denied.status).toBe(403)
    await login_as('hr.demo')
    const post = await create_post({ is_official: 'true' })
    expect(post.status).toBe(201)
    expect((await t.client.delete(`/api/v1/feed/posts/${post.json.uuid}/`)).status).toBe(204)
  })

  it('test_attachment_validation_and_protected_download', async () => {
    await login_as('staff.demo')
    const upload = { name: 'tiny.png', data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('valid')]), type: 'image/png' }
    const response = await create_post({ content: '' }, [upload])
    expect(response.status).toBe(201)
    const attachment = response.json.attachments[0]
    expect((await t.client.get(attachment.download_url)).status).toBe(200)
    const bad = { name: 'unsafe.svg', data: Buffer.from('<svg></svg>'), type: 'image/svg+xml' }
    expect((await create_post({}, [bad])).status).toBe(400)
  })

  it('test_inactive_employment_and_missing_capability_are_denied', async () => {
    const user = await login_as('staff.demo')
    const me = await employee('staff.demo')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'paused' WHERE uuid = $1", [me.uuid])
    expect((await t.client.get('/api/v1/feed/posts/')).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [me.uuid])
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    expect((await t.client.get('/api/v1/feed/posts/')).status).toBe(403)
  })

  it('test_attachment_count_audience_projection_and_create_audit', async () => {
    await login_as('staff.demo')
    const too_many = Array.from({ length: 6 }, (_, index) => ({ name: `note-${index}.txt`, data: Buffer.from('safe'), type: 'text/plain' }))
    expect((await create_post({}, too_many)).status).toBe(400)
    const options = await t.client.get('/api/v1/feed/audience-options/')
    expect(options.status).toBe(200)
    expect(new Set(Object.keys(options.json.employees[0]))).toEqual(new Set(['uuid', 'employee_code', 'display_name', 'team_uuid', 'team_name']))
    const created = await create_post()
    expect(created.status).toBe(201)
    const audit = (await t.db.query<{ changes: Record<string, unknown> }>(
      "SELECT changes FROM people_domain_auditevent WHERE action = 'feed.post.created' AND target_uuid = $1", [created.json.uuid])).rows
    expect(audit.length).toBe(1)
    expect(audit[0].changes).not.toHaveProperty('content')
  })

  it('test_team_attachment_download_is_hidden_outside_audience', async () => {
    await login_as('staff.demo')
    const upload = { name: 'note.txt', data: Buffer.from('internal'), type: 'text/plain' }
    const response = await create_post({ company_scope: 'false', team_uuids: JSON.stringify([(await employee('staff.demo')).team_id]) }, [upload])
    const download_url = response.json.attachments[0].download_url
    await login_as('other.demo')
    expect((await t.client.get(download_url)).status).toBe(404)
  })

  // Node-side check of the PostSerializer shape (field order of Meta.fields).
  it('post payload keeps the DRF field order', async () => {
    await login_as('staff.demo')
    const created = await create_post()
    expect(Object.keys(created.json)).toEqual(['uuid', 'author', 'author_name', 'author_code', 'content', 'company_scope', 'audience_employees',
      'audience_employee_names', 'audience_teams', 'audience_team_names', 'is_official', 'shared_post', 'attachments', 'comments', 'reaction_summary',
      'deleted_at', 'deletion_mode', 'can_delete', 'pinned', 'can_pin', 'can_edit', 'edited_at', 'created_at',
      'mentions', 'poll', 'saved', 'seen', 'unseen', 'wall_owner'])
    expect(created.json.reaction_summary).toEqual({ counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null, names: [] })
    expect(created.json.created_at).toMatch(/\+07:00$/)
  })
})
