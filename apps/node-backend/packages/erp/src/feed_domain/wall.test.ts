// ADR-0195: a person's wall ("Trang cá nhân"). Through the HTTP API on the seed_demo accounts.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pgliteDb } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

describe('Wall (ADR-0195)', () => {
  let t: TestApp
  let media: string
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string; team_id: string | null; employee_code: string }>(
    'SELECT e.uuid, e.team_id, e.employee_code FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0]
  const login_as = async (username: string) => { const id = await uid(username); await t.client.login(id); return id }
  const post = (overrides: Record<string, unknown> = {}) => t.client.post('/api/v1/feed/posts/',
    { content: 'Chúc mừng sinh nhật!', company_scope: 'true', employee_uuids: '[]', team_uuids: '[]', is_official: 'false', ...overrides })
  const uuids = (response: { json: any }) => response.json.results.map((item: any) => String(item.uuid))

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'wall-media-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('a post written on a wall stays on that wall and tells its owner', async () => {
    const owner = await employee('other.demo')
    await login_as('staff.demo')
    const written = await post({ wall_owner_uuid: owner.uuid })
    expect(written.status).toBe(201)
    expect(written.json.wall_owner.uuid).toBe(owner.uuid)
    expect(written.json.wall_owner.code).toBe(owner.employee_code)
    expect(written.json.company_scope).toBe(true)
    // Not on Bảng tin, for the writer, the owner or anyone else.
    for (const who of ['staff.demo', 'other.demo', 'leader.demo']) {
      await login_as(who)
      expect(uuids(await t.client.get('/api/v1/feed/posts/'))).not.toContain(written.json.uuid)
      // On the wall, asked by uuid or by staff code.
      expect(uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`))).toContain(written.json.uuid)
      expect(uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.employee_code}`))).toContain(written.json.uuid)
    }
    const told = (await t.db.query<{ target_type: string; target_uuid: string }>(
      'SELECT target_type, target_uuid FROM dashboard_domain_notification WHERE recipient_id = $1', [owner.uuid])).rows
    expect(told).toEqual([{ target_type: 'wall', target_uuid: owner.uuid }])
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'feed.post.created' AND target_uuid = $1", [written.json.uuid])).rows.length).toBe(1)
  })

  it('writing on my own wall tells nobody', async () => {
    const me = await employee('staff.demo')
    await login_as('staff.demo')
    expect((await post({ wall_owner_uuid: me.uuid })).status).toBe(201)
    expect((await t.db.query('SELECT 1 FROM dashboard_domain_notification')).rows.length).toBe(0)
  })

  it("the wall lists the owner's own posts only to people who could already read them", async () => {
    const owner = await employee('staff.demo')
    await login_as('staff.demo')
    const open = (await post({ content: 'Cho cả công ty' })).json
    const team = (await post({ content: 'Chỉ Team', company_scope: 'false', team_uuids: JSON.stringify([owner.team_id]) })).json
    await login_as('other.demo')
    const outsider = uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`))
    expect(outsider).toContain(open.uuid)
    expect(outsider).not.toContain(team.uuid)
    expect((await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json.counts.own).toBe(1)
    await login_as('staff.demo')
    expect(uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`))).toEqual(expect.arrayContaining([open.uuid, team.uuid]))
    // Posts of other people about nothing to do with this wall are not on it.
    await login_as('other.demo')
    const elsewhere = (await post({ content: 'Bài của người khác' })).json
    expect(uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`))).not.toContain(elsewhere.uuid)
  })

  it('the wall shows only what every colleague may know about a person', async () => {
    const owner = await employee('other.demo')
    await t.db.query("UPDATE people_domain_employee SET date_of_birth = '1996-05-14' WHERE uuid = $1", [owner.uuid])
    await login_as('staff.demo')
    await post({ wall_owner_uuid: owner.uuid })
    const wall = await t.client.get(`/api/v1/feed/walls/${owner.employee_code}/`)
    expect(wall.status).toBe(200)
    expect(Object.keys(wall.json).sort()).toEqual(['can_message', 'can_write', 'counts', 'is_me', 'person', 'star_gifts', 'teammates'])
    expect(Object.keys(wall.json.person).sort()).toEqual(['birthday', 'display_name', 'employee_code', 'job_title', 'stars', 'team_name', 'uuid', 'working'])
    // Day and month only: never the year of birth, phone, e-mail or bank details.
    expect(wall.json.person.birthday).toEqual({ day: 14, month: 5 })
    expect(JSON.stringify(wall.json)).not.toContain('1996')
    expect(wall.json.is_me).toBe(false)
    expect(wall.json.can_write).toBe(true)
    expect(wall.json.can_message).toBe(true)
    expect(wall.json.counts).toEqual({ wall: 1, own: 0, notes: 1, wishes: 1 })
    for (const mate of wall.json.teammates) expect(Object.keys(mate).sort()).toEqual(['display_name', 'employee_code', 'job_title', 'uuid'])
    expect(wall.json.teammates.map((mate: any) => mate.uuid)).not.toContain(owner.uuid)
    await login_as('other.demo')
    const mine = (await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json
    expect(mine.is_me).toBe(true)
    expect(mine.can_message).toBe(false)
  })

  it('an unknown wall is 404', async () => {
    await login_as('staff.demo')
    expect((await t.client.get('/api/v1/feed/walls/MRE99999/')).status).toBe(404)
    expect((await t.client.get('/api/v1/feed/walls/00000000-0000-4000-8000-000000000000/')).status).toBe(404)
    expect((await t.client.get('/api/v1/feed/posts/?wall=MRE99999')).status).toBe(404)
    expect((await post({ wall_owner_uuid: '00000000-0000-4000-8000-000000000000' })).status).toBe(400)
    expect((await post({ wall_owner_uuid: 'không phải mã' })).status).toBe(400)
  })

  it('missing capability or an account that no longer works is denied', async () => {
    const owner = await employee('other.demo')
    const user = await login_as('staff.demo')
    const me = await employee('staff.demo')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [me.uuid])
    expect((await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).status).toBe(403)
    expect((await post({ wall_owner_uuid: owner.uuid })).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [me.uuid])
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user])
    expect((await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).status).toBe(403)
    expect((await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`)).status).toBe(403)
    expect((await post({ wall_owner_uuid: owner.uuid })).status).toBe(403)
  })

  it('the wall of someone who left can be read but not written on', async () => {
    const owner = await employee('other.demo')
    await login_as('staff.demo')
    const before = (await post({ wall_owner_uuid: owner.uuid })).json
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [owner.uuid])
    const wall = (await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json
    expect(wall.person.working).toBe(false)
    expect(wall.can_write).toBe(false)
    expect(wall.can_message).toBe(false)
    expect((await post({ wall_owner_uuid: owner.uuid })).status).toBe(400)
    expect(uuids(await t.client.get(`/api/v1/feed/posts/?wall=${owner.uuid}`))).toContain(before.uuid)
  })

  it('a wall post is never official, shared, pinned or narrowed to an audience', async () => {
    const owner = await employee('other.demo')
    await login_as('hr.demo')
    expect((await post({ wall_owner_uuid: owner.uuid, is_official: 'true' })).status).toBe(400)
    expect((await post({ wall_owner_uuid: owner.uuid, company_scope: 'false', employee_uuids: JSON.stringify([owner.uuid]) })).status).toBe(400)
    const written = (await post({ wall_owner_uuid: owner.uuid })).json
    expect(written.can_pin).toBe(false)
    expect((await t.client.put(`/api/v1/feed/posts/${written.uuid}/pin/`, {})).status).toBe(400)
    expect((await t.client.post(`/api/v1/feed/posts/${written.uuid}/share/`, { content: 'share', company_scope: true, employee_uuids: [], team_uuids: [] })).status).toBe(400)
  })

  it('the owner clears their wall; the writer alone edits; nobody else touches it', async () => {
    const owner = await employee('other.demo')
    await login_as('staff.demo')
    const written = (await post({ wall_owner_uuid: owner.uuid })).json
    const comment = (await t.client.post(`/api/v1/feed/posts/${written.uuid}/comments/`, { content: 'Bình luận' })).json
    expect(written.can_delete).toBe(true)
    expect(written.can_edit).toBe(true)
    await login_as('leader.demo')
    const seen = (await t.client.get(`/api/v1/feed/posts/${written.uuid}/`)).json
    expect(seen.can_delete).toBe(false)
    expect((await t.client.delete(`/api/v1/feed/posts/${written.uuid}/`)).status).toBe(403)
    expect((await t.client.delete(`/api/v1/feed/comments/${comment.uuid}/`)).status).toBe(403)
    await login_as('other.demo')
    const mine = (await t.client.get(`/api/v1/feed/posts/${written.uuid}/`)).json
    expect(mine.can_delete).toBe(true)
    expect(mine.can_edit).toBe(false)
    expect(mine.comments[0].can_delete).toBe(true)
    expect((await t.client.patch(`/api/v1/feed/posts/${written.uuid}/`, { content: 'Sửa hộ' })).status).toBe(403)
    expect((await t.client.delete(`/api/v1/feed/comments/${comment.uuid}/`)).status).toBe(204)
    expect((await t.client.delete(`/api/v1/feed/posts/${written.uuid}/`)).status).toBe(204)
    const row = (await t.db.query<{ deletion_mode: string }>('SELECT deletion_mode FROM feed_domain_post WHERE uuid = $1', [written.uuid])).rows[0]
    expect(row.deletion_mode).toBe('wall_owner')
    expect((await t.db.query("SELECT 1 FROM people_domain_auditevent WHERE action = 'feed.post.deleted' AND target_uuid = $1", [written.uuid])).rows.length).toBe(1)
  })

  it('wishes counts what others wrote today', async () => {
    const owner = await employee('other.demo')
    await login_as('staff.demo')
    await post({ wall_owner_uuid: owner.uuid })
    await login_as('leader.demo')
    await post({ wall_owner_uuid: owner.uuid })
    await login_as('other.demo')
    await post({ wall_owner_uuid: owner.uuid, content: 'Cảm ơn mọi người' })
    const counts = (await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json.counts
    expect(counts).toEqual({ wall: 3, own: 0, notes: 2, wishes: 2 })
  })

  it('the wall lists the stars colleagues gave this year, and hides them without the rewards permission', async () => {
    const owner = await employee('other.demo'), giver = await employee('leader.demo'), year = new Date().getFullYear()
    const give = (amount: number, message: string, at: string, key: string) => t.db.query(
      `INSERT INTO rewards_domain_stargift (uuid, created_at, month, amount, message, request_key, sender_id, recipient_id, ledger_id)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, gen_random_uuid())`, [at, at.slice(0, 7), amount, message, key, giver.uuid, owner.uuid])
    await give(3, 'Làm rất chắc tay', `${year}-01-05T09:00:00+07:00`, '00000000-0000-4000-8000-000000000001')
    await give(5, '', `${year}-01-06T09:00:00+07:00`, '00000000-0000-4000-8000-000000000002')
    await give(4, 'Năm ngoái', `${year - 1}-12-30T09:00:00+07:00`, '00000000-0000-4000-8000-000000000003')
    await give(2, 'Của người khác', `${year}-01-07T09:00:00+07:00`, '00000000-0000-4000-8000-000000000004')
    await t.db.query("UPDATE rewards_domain_stargift SET recipient_id = $1 WHERE request_key = '00000000-0000-4000-8000-000000000004'", [(await employee('staff.demo')).uuid])
    await login_as('staff.demo')
    const wall = await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)
    expect(wall.json.star_gifts.map((g: any) => [g.amount, g.message])).toEqual([[5, ''], [3, 'Làm rất chắc tay']])
    expect(JSON.stringify(wall.json.star_gifts)).not.toContain(giver.uuid)
    expect(Object.keys(wall.json.star_gifts[0]).sort()).toEqual(['amount', 'created_at', 'from_name', 'message', 'reason', 'uuid'])
    // User 26/12/2026: gifts from before stay unnamed; a new one shows the name its giver chose, never the giver's id.
    expect(wall.json.star_gifts.map((g: any) => g.from_name)).toEqual(['', ''])
    await t.db.query("UPDATE rewards_domain_stargift SET show_as = 'nick', nickname = 'Fan cứng', reason = 'Cứu deadline' WHERE request_key = '00000000-0000-4000-8000-000000000001'")
    await t.db.query("UPDATE rewards_domain_stargift SET show_as = 'name' WHERE request_key = '00000000-0000-4000-8000-000000000002'")
    const named = (await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json.star_gifts
    const real = (await t.db.query<{ display_name: string }>('SELECT display_name FROM people_domain_employee WHERE uuid = $1', [giver.uuid])).rows[0].display_name
    expect(named.map((g: any) => g.from_name).sort()).toEqual(['Fan cứng', real].sort())
    expect(JSON.stringify(named)).not.toContain(giver.uuid)
    // Without the rewards permission: no list and no total.
    await t.db.query(`DELETE FROM auth_group_permissions WHERE permission_id IN (SELECT id FROM auth_permission WHERE codename = 'view_rewards')`)
    await t.db.query(`DELETE FROM auth_user_user_permissions WHERE permission_id IN (SELECT id FROM auth_permission WHERE codename = 'view_rewards')`)
    await login_as('staff.demo')
    const closed = await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)
    expect(closed.status).toBe(200)
    expect(closed.json.star_gifts).toBeNull()
    expect(closed.json.person.stars).toBeNull()
  })

  it('notes counts what others wrote on the wall, not the owner\'s own posts there', async () => {
    const owner = await employee('other.demo')
    await login_as('staff.demo'); await post({ wall_owner_uuid: owner.uuid })
    await login_as('other.demo'); await post({ wall_owner_uuid: owner.uuid })
    const counts = (await t.client.get(`/api/v1/feed/walls/${owner.uuid}/`)).json.counts
    expect([counts.wall, counts.notes]).toEqual([2, 1])
  })

  it('erp-wall.sql can be run again and leaves old posts as Bảng tin posts', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-wall.sql'), sql('erp-wall.sql')])
    const column = (await db.query<{ is_nullable: string; column_default: string | null }>(
      "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'feed_domain_post' AND column_name = 'wall_owner_id'")).rows
    expect(column).toEqual([{ is_nullable: 'YES', column_default: null }])
  })
})
