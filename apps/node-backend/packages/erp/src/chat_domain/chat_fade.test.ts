// Tin tự hủy (per conversation) and story (24 hours, everyone working here).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { register } from './urls.js'
import { MAX_STORIES, purge_stories, vanish_due } from './fade.js'
import { cards } from './link_card.js'
import { forget_typing, hang_up } from './live.js'

const B = '/api/v1/chat'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

function multipart(fields: Record<string, string>, files: { name: string; data: Buffer; type: string; field?: string }[]) {
  const boundary = 'BoUnDaRyChatMore', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field ?? 'attachments'}"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('chat_domain, tin tự hủy và story', () => {
  let t: TestApp, media: string, clock: number
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; teamId?: string } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'] })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, teamId: o.teamId, name: key })
  }
  const as = (key: string) => t.client.login(uid[key])
  const list = async () => { const r = await t.client.get(`${B}/conversations/`); expect(r.status, r.text).toBe(200); return r.json as any[] }
  const open = async (codes: string[], name = '') => { const r = await t.client.post(`${B}/conversations/`, { member_codes: codes, name }); expect(r.status, r.text).toBe(200); return r.json }
  const say = async (id: string, text: string) => { const r = await t.client.post(`${B}/conversations/${id}/messages/`, { text }); expect(r.status, r.text).toBe(200); return r.json }
  const thread = async (id: string) => { const r = await t.client.get(`${B}/conversations/${id}/messages/`); expect(r.status, r.text).toBe(200); return r.json.messages as any[] }
  const post = (path: string, body: unknown = {}) => t.client.post(`${B}/${path}`, body)
  const ok = async (path: string, body: unknown = {}) => { const r = await post(path, body); expect(r.status, r.text).toBe(200); return r.json }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'mrerp-chat-fade-'))
    t = await erpTestApp([register, app => registerAuth(app)], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    clock = Date.UTC(2026, 11, 26, 3, 0, 0); t.rt.now = () => new Date(clock)
    team.a = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' }); team.b = await makeTeam(t.db, { code: 'TEAM_B', name: 'Team B' })
    await make('anna', 'STF01', { teamId: team.a }); await make('binh', 'STF02', { teamId: team.a }); await make('chi', 'STF03', { teamId: team.b })
  })
  afterEach(() => { hang_up(); forget_typing(); cards.read = null; rmSync(media, { recursive: true, force: true }) })

  const run = <T>(work: () => Promise<T>) => t.run(work)
  it('a message sent while tin tự hủy is on goes away for everyone when its time comes', async () => {
    await as('anna'); const c = await open(['STF02']); await say(c.id, 'tin thường')
    expect((await list())[0]).toMatchObject({ vanish: 0, can_vanish: true })
    expect((await post(`conversations/${c.id}/vanish/`, { seconds: 5 })).status).toBe(400)
    await ok(`conversations/${c.id}/vanish/`, { seconds: 3600 })
    expect((await list()).find(x => x.id === c.id).vanish).toBe(3600)
    const sent = await say(c.id, 'mật khẩu wifi 123'); expect(new Date(sent.expires_at).getTime()).toBe(clock + 3_600_000)
    await ok(`conversations/${c.id}/messages/${sent.id}/save/`, { saved: true })
    let seen = await thread(c.id)
    expect(seen.map(m => m.text)).toEqual(['tin thường', 'đã bật tin tự hủy: tin mới tự mất sau 1 giờ', 'mật khẩu wifi 123'])
    expect(seen.map(m => m.expires_at !== null)).toEqual([false, false, true]) // what was there before stays, the line about the switch stays
    clock += 3_599_000; expect(await run(vanish_due)).toBe(0)
    clock += 2_000; expect(await run(vanish_due)).toBe(1); expect(await run(vanish_due)).toBe(0)
    for (const who of ['anna', 'binh']) { await as(who); seen = await thread(c.id); expect(seen.map(m => m.text)).toEqual(['tin thường', 'đã bật tin tự hủy: tin mới tự mất sau 1 giờ']) }
    expect(JSON.stringify(await list())).not.toContain('mật khẩu'); expect((await t.client.get(`${B}/saved/`)).json.items).toEqual([])
    expect((await t.client.get(`${B}/find/?q=wifi`)).text).not.toContain('mật khẩu')
    expect((await t.db.query("SELECT body FROM chat_domain_message WHERE vanished")).rows).toEqual([{ body: '' }])
    // Off again: new messages stay.
    await ok(`conversations/${c.id}/vanish/`, { seconds: 0 }); expect((await say(c.id, 'ở lại')).expires_at).toBeNull()
    await as('chi'); expect((await post(`conversations/${c.id}/vanish/`, { seconds: 3600 })).status).toBe(404)
  })

  it('a file sent with tin tự hủy is deleted from the disk too', async () => {
    await as('anna'); const c = await open(['STF02']); await ok(`conversations/${c.id}/vanish/`, { seconds: 3600 })
    const m = multipart({ text: '' }, [{ name: 'anh.png', data: PNG, type: 'image/png' }])
    const sent = await t.client.post(`${B}/conversations/${c.id}/messages/`, m.body, m.headers); expect(sent.status, sent.text).toBe(200)
    const url = sent.json.files[0].url; expect((await t.client.get(url)).status).toBe(200)
    clock += 3_601_000; await run(vanish_due)
    expect((await t.client.get(url)).status).toBe(404)
  })

  it('a story is seen by everyone working here for 24 hours; only who posted it sees who looked', async () => {
    await as('anna')
    expect((await post('stories/', { text: '  ' })).status).toBe(400)
    const m = multipart({ text: 'Chốt 100 đơn!', color: 'rose' }, [{ name: 'a.png', data: PNG, type: 'image/png', field: 'picture' }])
    const made = await t.client.post(`${B}/stories/`, m.body, m.headers); expect(made.status, made.text).toBe(200)
    await ok('stories/', { text: 'Tin thứ hai' })
    const mine = made.json[0]; expect(mine).toMatchObject({ code: 'STF01', mine: true }); expect(mine.items[0]).toMatchObject({ text: 'Chốt 100 đơn!', color: 'rose', views: 0, viewers: [] })
    await as('chi') // another Team: stories are for the whole company
    let all = (await t.client.get(`${B}/stories/`)).json; expect(all).toHaveLength(1); expect(all[0]).toMatchObject({ code: 'STF01', mine: false, seen: false }); expect(all[0].items[0].views).toBeNull()
    expect((await t.client.get(all[0].items[0].image)).status).toBe(200)
    for (const s of all[0].items) await ok(`stories/${s.id}/seen/`)
    all = (await t.client.get(`${B}/stories/`)).json; expect(all[0].seen).toBe(true)
    expect((await post(`stories/${all[0].items[0].id}/remove/`)).status).toBe(403)
    await as('anna'); const back = (await t.client.get(`${B}/stories/`)).json[0].items; expect(back[0]).toMatchObject({ views: 1, viewers: ['chi'] })
    await ok(`stories/${back[1].id}/remove/`); expect((await t.client.get(`${B}/stories/`)).json[0].items).toHaveLength(1)
    // Who has left the company shows nothing; after 24 hours the story and its picture are gone.
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.anna])
    await as('binh'); expect((await t.client.get(`${B}/stories/`)).json).toEqual([])
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1", [emp.anna])
    clock += 24 * 3_600_000 + 1000; expect((await t.client.get(`${B}/stories/`)).json).toEqual([]); expect((await t.client.get(back[0].image)).status).toBe(404)
    expect(await run(purge_stories)).toBe(1); expect((await t.db.query('SELECT 1 FROM chat_domain_story')).rows).toEqual([])
  })

  it('a person keeps a handful of stories at most', async () => {
    await as('anna'); for (let i = 0; i < MAX_STORIES; i++) await ok('stories/', { text: `s${i}` })
    expect((await post('stories/', { text: 'thêm' })).status).toBe(400)
  })

  it('erp-chat-fade.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-fade.sql'), sql('erp-chat-fade.sql')])
  })
})
