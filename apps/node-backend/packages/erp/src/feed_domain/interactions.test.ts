// ADR-0198: @names, polls, comments with a photo or a sticker, saved posts, who has seen an official post.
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
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const F = '/api/v1/feed/'

function form(fields: Record<string, string>, file: { name: string; type: string; data: Buffer }) {
  const b = 'BoUnDaRyFeed'
  return { headers: { 'content-type': `multipart/form-data; boundary=${b}` }, body: Buffer.concat([
    ...Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)),
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="photo"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from(`\r\n--${b}--\r\n`)]) }
}

describe('Feed interactions (ADR-0198)', () => {
  let t: TestApp
  let media: string
  type E = { uuid: string; team_id: string | null; employee_code: string; display_name: string }
  const who = {} as Record<'ceo' | 'hr' | 'leader' | 'staff' | 'other', E & { user: number }>
  const as = (key: keyof typeof who) => t.client.login(who[key].user)
  const post = (over: Record<string, unknown> = {}) => t.client.post(`${F}posts/`, { content: 'Bài viết', company_scope: 'true', employee_uuids: '[]', team_uuids: '[]', is_official: 'false', ...over })
  const read = async (uuid: string) => (await t.client.get(`${F}posts/${uuid}/`)).json
  const comment = (uuid: string, body: Record<string, unknown>) => t.client.post(`${F}posts/${uuid}/comments/`, body)
  const told = async (key: keyof typeof who) => (await t.db.query<{ title: string }>('SELECT title FROM dashboard_domain_notification WHERE recipient_id = $1 ORDER BY created_at, title', [who[key].uuid])).rows.map(r => r.title)
  const alpha = (over: Record<string, unknown> = {}) => post({ company_scope: 'false', team_uuids: JSON.stringify([who.staff.team_id]), ...over })

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'feed-inter-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    await t.run(() => seed_demo({ password: 'Test-only-1234!', stdout: { write: () => true } }))
    for (const row of (await t.db.query<E & { user: number; username: string }>('SELECT e.uuid, e.team_id, e.employee_code, e.display_name, u.id AS user, u.username FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id')).rows) who[row.username.split('.')[0] as 'ceo'] = row
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('naming someone in a post or a comment tells them once and links their name', async () => {
    await as('staff')
    const text = `Cảm ơn @${who.other.display_name} nhé`
    const made = (await post({ content: text, mentions: JSON.stringify([who.other.uuid, who.leader.uuid]) })).json
    // The leader was picked and then erased from the text: not named.
    expect(made.mentions).toEqual([{ name: who.other.display_name, code: who.other.employee_code }])
    expect(await told('other')).toHaveLength(1)
    expect((await told('other'))[0]).toContain('đã nhắc tên bạn trong một bài viết')
    expect(await told('leader')).toEqual([])
    const reply = await comment(made.uuid, { content: `@${who.leader.display_name} xem giúp`, mentions: [who.leader.uuid] })
    expect(reply.status).toBe(201)
    expect((await told('leader'))[0]).toContain('đã nhắc tên bạn trong một bình luận')
    expect((await read(made.uuid)).comments[0].mentions).toEqual([{ name: who.leader.display_name, code: who.leader.employee_code }])
    // Answering someone and naming them is one notification, not two.
    await as('other')
    await comment(made.uuid, { content: `@${who.staff.display_name} ok`, mentions: [who.staff.uuid] })
    expect(await told('staff')).toHaveLength(1)
    // Editing keeps who is named and tells only the new ones.
    await as('staff')
    const edited = await t.client.patch(`${F}posts/${made.uuid}/`, { content: `${text} @${who.hr.display_name}`, mentions: [who.hr.uuid] })
    expect(edited.json.mentions.map((m: any) => m.code).sort()).toEqual([who.hr.employee_code, who.other.employee_code].sort())
    expect(await told('other')).toHaveLength(1)
    expect(await told('hr')).toHaveLength(1)
  })

  it('a name never tells someone about a post they may not read', async () => {
    await as('staff')
    const made = (await alpha({ content: `@${who.other.display_name} bí mật Team`, mentions: JSON.stringify([who.other.uuid]) })).json
    expect(made.mentions).toEqual([])
    expect((await comment(made.uuid, { content: `@${who.other.display_name} ơi`, mentions: [who.other.uuid] })).json.uuid).toBeTruthy()
    expect(await told('other')).toEqual([])
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [who.leader.uuid])
    await comment(made.uuid, { content: `@${who.leader.display_name}`, mentions: [who.leader.uuid] })
    expect((await told('leader')).filter(title => title.includes('nhắc tên'))).toEqual([]) // only the usual "đã chia sẻ với bạn"
    expect((await comment(made.uuid, { content: 'x', mentions: ['không phải mã'] })).status).toBe(400)
  })

  it('a poll: one choice moves, choosing again takes it back, several when allowed, closed is closed', async () => {
    await as('staff')
    const poll = (options: string[], over = {}) => JSON.stringify({ options, multiple: false, days: 3, ...over })
    for (const bad of [poll(['Một']), poll(['Một', ' một ']), poll(['a', 'b', 'c', 'd', 'e', 'f', 'g']), poll(['a', 'x'.repeat(81)]), poll(['a', 'b'], { days: 2 }), 'hỏng']) expect((await post({ poll: bad })).status, bad).toBe(400)
    expect((await post({ content: ' ', poll: poll(['a', 'b']) })).status).toBe(400)
    const made = (await post({ content: 'Đi đâu?', poll: poll(['Lẩu', 'Nướng']) })).json
    const [a, b] = made.poll.options.map((o: any) => o.uuid)
    const vote = (option: string, id = made.uuid) => t.client.put(`${F}posts/${id}/vote/`, { option })
    expect((await vote(a)).status).toBe(204)
    expect((await vote(b)).status).toBe(204)
    expect((await read(made.uuid)).poll).toMatchObject({ voters: 1, options: [{ votes: 0, mine: false }, { votes: 1, mine: true }] })
    await as('other')
    await vote(b)
    expect((await read(made.uuid)).poll).toMatchObject({ voters: 2, options: [{ votes: 0 }, { votes: 2, mine: true }] })
    await vote(b)
    expect((await read(made.uuid)).poll).toMatchObject({ voters: 1, options: [{ votes: 0 }, { votes: 1, mine: false }] })
    const many = (await post({ content: 'Chọn nhiều', poll: poll(['a', 'b'], { multiple: true }) })).json
    for (const o of many.poll.options) await vote(o.uuid, many.uuid)
    expect((await read(many.uuid)).poll).toMatchObject({ voters: 1, options: [{ votes: 1 }, { votes: 1 }] })
    expect((await vote(many.poll.options[0].uuid)).status).toBe(400) // an option of another post
    expect((await t.client.patch(`${F}posts/${many.uuid}/`, { content: '' })).status).toBe(400)
    await t.db.query("UPDATE feed_domain_poll SET closes_at = '2020-01-01' WHERE post_id = $1", [made.uuid])
    expect((await vote(a)).status).toBe(400)
    expect(JSON.stringify((await read(made.uuid)).poll)).not.toContain(who.staff.uuid) // never says who chose what
  })

  it('a comment takes one photo or one sticker; the photo follows the post and goes with the comment', async () => {
    await as('staff')
    const made = (await alpha()).json
    const send = (fields: Record<string, string>, file = { name: 'anh.png', type: 'image/png', data: PNG }) => { const m = form(fields, file); return t.client.request('POST', `${F}posts/${made.uuid}/comments/`, m.body, m.headers) }
    const sent = await send({ content: '' })
    expect(sent.status, sent.text).toBe(201)
    expect(sent.json.photo_url).toBe(`${F}comments/${sent.json.uuid}/photo/`)
    expect((await t.client.get(sent.json.photo_url)).status).toBe(200)
    expect((await send({ content: 'tệp' }, { name: 'a.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 x') })).status).toBe(400)
    await as('other')
    expect((await t.client.get(sent.json.photo_url)).status).toBe(404)
    await as('leader')
    expect((await t.client.get(sent.json.photo_url)).status).toBe(200)
    expect((await comment(made.uuid, { content: '', sticker: 'chuc-mung' })).json.sticker).toBe('chuc-mung')
    expect((await comment(made.uuid, { content: 'chữ', sticker: 'chuc-mung' })).status).toBe(400)
    expect((await comment(made.uuid, { content: '', sticker: '<b>' })).status).toBe(400)
    expect((await comment(made.uuid, { content: '' })).status).toBe(400)
    await as('staff')
    await t.client.delete(`${F}comments/${sent.json.uuid}/`)
    expect((await t.client.get(sent.json.photo_url)).status).toBe(404)
    expect((await read(made.uuid)).comments[0]).toMatchObject({ photo_url: null, sticker: '' })
  })

  it('saved posts are mine alone and stop showing once I may not read them', async () => {
    await as('staff')
    const made = (await alpha()).json
    expect((await t.client.put(`${F}posts/${made.uuid}/save/`, {})).status).toBe(204)
    expect((await t.client.put(`${F}posts/${made.uuid}/save/`, {})).status).toBe(204)
    expect((await t.client.get(`${F}posts/?filter=saved`)).json.results.map((p: any) => [p.uuid, p.saved])).toEqual([[made.uuid, true]])
    await as('leader')
    expect((await t.client.get(`${F}posts/?filter=saved`)).json.count).toBe(0)
    expect((await read(made.uuid)).saved).toBe(false)
    await t.client.put(`${F}posts/${made.uuid}/save/`, {})
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [who.other.team_id, who.leader.uuid])
    expect((await t.client.get(`${F}posts/?filter=saved`)).json.count).toBe(0)
    await as('staff')
    await t.client.delete(`${F}posts/${made.uuid}/save/`)
    expect((await t.client.get(`${F}posts/?filter=saved`)).json.count).toBe(0)
  })

  it('HR and CEO see who has not opened an official post and remind them once a day', async () => {
    await as('hr')
    const made = (await post({ content: 'Nghỉ Tết', is_official: 'true' })).json
    expect(made).toMatchObject({ unseen: false, seen: { count: 0, total: 4 } })
    await as('staff')
    expect(await read(made.uuid)).toMatchObject({ unseen: true, seen: null })
    expect((await t.client.post(`${F}posts/${made.uuid}/seen/`, {})).status).toBe(204)
    expect((await read(made.uuid)).unseen).toBe(false)
    for (const denied of [await t.client.get(`${F}posts/${made.uuid}/seen/`), await t.client.post(`${F}posts/${made.uuid}/remind/`, {})]) expect(denied.status).toBe(403)
    await as('ceo')
    const list = (await t.client.get(`${F}posts/${made.uuid}/seen/`)).json
    expect(list.seen.map((p: any) => p.uuid)).toEqual([who.staff.uuid])
    expect(list.waiting).toHaveLength(3)
    expect((await t.client.post(`${F}posts/${made.uuid}/remind/`, {})).json).toEqual({ sent: 3 })
    expect((await t.client.post(`${F}posts/${made.uuid}/remind/`, {})).json).toEqual({ sent: 0 })
    expect(await told('staff')).toEqual([])
    const plain = (await post()).json
    expect(plain.seen).toBeNull()
    expect((await t.client.get(`${F}posts/${plain.uuid}/seen/`)).status).toBe(400)
  })

  it('counts newer posts of others, and names the two latest who reacted', async () => {
    await as('staff')
    const first = (await post()).json
    const fresh = async (after = first.created_at) => (await t.client.get(`${F}fresh/?after=${encodeURIComponent(after)}`))
    await post({ content: 'Của tôi' })
    expect((await fresh()).json).toEqual({ count: 0 })
    await as('other')
    await post(); await post({ company_scope: 'false', team_uuids: JSON.stringify([who.other.team_id]) })
    await t.client.put(`${F}posts/${first.uuid}/reaction/`, { kind: 'love' })
    await as('staff')
    expect((await fresh()).json).toEqual({ count: 1 })
    expect((await fresh('hỏng')).status).toBe(400)
    await t.client.put(`${F}posts/${first.uuid}/reaction/`, { kind: 'like' })
    expect((await read(first.uuid)).reaction_summary.names).toEqual([who.other.display_name])
  })

  it('outside the audience is 404, no capability or no longer working is 403', async () => {
    await as('staff')
    const made = (await alpha({ content: 'Chọn', poll: JSON.stringify({ options: ['a', 'b'], multiple: false, days: 1 }) })).json
    const tries = () => Promise.all([
      t.client.put(`${F}posts/${made.uuid}/vote/`, { option: made.poll.options[0].uuid }), t.client.put(`${F}posts/${made.uuid}/save/`, {}),
      t.client.post(`${F}posts/${made.uuid}/seen/`, {}), t.client.post(`${F}posts/${made.uuid}/remind/`, {}), comment(made.uuid, { content: '', sticker: 'ok-luon' })])
    await as('other')
    expect((await tries()).map(r => r.status)).toEqual([404, 404, 404, 404, 404])
    await as('staff')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [who.staff.uuid])
    expect((await tries()).map(r => r.status)).toEqual([403, 403, 403, 403, 403])
    expect((await t.client.get(`${F}fresh/?after=2026-01-01T00:00:00Z`)).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [who.staff.uuid])
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [who.staff.user])
    expect((await tries()).map(r => r.status)).toEqual([403, 403, 403, 403, 403])
  })

  it('erp-feed-interactions.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-wall.sql'), sql('erp-feed-interactions.sql'), sql('erp-feed-interactions.sql')])
    expect((await db.query("SELECT 1 FROM information_schema.tables WHERE table_name = 'feed_domain_poll'")).rows).toHaveLength(1)
  })
})
