// ADR-0194: Tin nhắn — who may read and write, Team groups that follow the ERP, unread, recall, files, notifications.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { group_of } from '../push_domain/service.js'
import { register } from './urls.js'
import { FILE_RETENTION_MS, SHARED_PAGE, purge_old_files } from './views.js'

const B = '/api/v1/chat'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
function multipart(fields: Record<string, string>, files: { name: string; data: Buffer; type: string }[]) {
  const boundary = 'BoUnDaRyChatTest', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('chat_domain', () => {
  let t: TestApp, media: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}, team: Record<string, string> = {}
  async function make(key: string, code: string, o: { rank?: string; groups?: string[]; status?: string; teamId?: string; superuser?: boolean } = {}) {
    uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'], superuser: o.superuser })
    emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, status: o.status, teamId: o.teamId, name: key })
  }
  const as = (key: string) => t.client.login(uid[key])
  const list = async () => { const r = await t.client.get(`${B}/conversations/`); expect(r.status, r.text).toBe(200); return r.json as any[] }
  const open = async (codes: string[], name = '') => { const r = await t.client.post(`${B}/conversations/`, { member_codes: codes, name }); expect(r.status, r.text).toBe(200); return r.json }
  const say = async (id: string, text: string, extra: Record<string, unknown> = {}) => { const r = await t.client.post(`${B}/conversations/${id}/messages/`, { text, ...extra }); expect(r.status, r.text).toBe(200); return r.json }
  const texts = async (id: string) => ((await t.client.get(`${B}/conversations/${id}/messages/`)).json.messages as any[]).map(m => m.text)
  const bell = async (key: string) => (await t.db.query<{ title: string; body: string; read_at: string | null }>("SELECT title, body, read_at FROM dashboard_domain_notification WHERE recipient_id = $1 AND target_type = 'chat' ORDER BY created_at", [emp[key]])).rows
  const onDisk = async () => (await t.db.query<{ storage_key: string }>('SELECT storage_key FROM chat_domain_attachment')).rows.filter(r => existsSync(join(media, r.storage_key))).length
  const every = (id: string) => [`GET ${B}/conversations/${id}/messages/`, `POST ${B}/conversations/${id}/messages/`, `POST ${B}/conversations/${id}/read/`, `POST ${B}/conversations/${id}/mute/`, `GET ${B}/conversations/${id}/members/`, `POST ${B}/conversations/${id}/messages/1/recall/`]
  async function allAnswer(id: string, status: number) {
    for (const call of every(id)) { const [method, url] = call.split(' '); expect((await t.client.request(method, url, method === 'POST' ? { text: 'x', muted: true } : undefined)).status, call).toBe(status) }
  }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'mrerp-chat-'))
    t = await erpTestApp([register, app => registerAuth(app)], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    team.a = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' }); team.b = await makeTeam(t.db, { code: 'TEAM_B', name: 'Team B' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('anna', 'STF01', { teamId: team.a }); await make('binh', 'STF02', { teamId: team.a }); await make('chi', 'STF03', { teamId: team.b })
    await make('prob', 'PRB01', { status: 'probation', teamId: team.b })
    await make('paused', 'PAU01', { status: 'suspended', teamId: team.a }); await make('left', 'TER01', { status: 'terminated', teamId: team.a })
    await make('admin', 'MRE0', { superuser: true, rank: 'ceo' })
    uid.nobody = await makeUser(t.db, { username: 'nobody', groups: ['People Staff'] })
  })
  afterEach(() => rmSync(media, { recursive: true, force: true }))

  it('only a working, linked, signed-in person gets in; view-as does not', async () => {
    t.client.logout()
    expect((await t.client.get(`${B}/conversations/`)).status).toBe(403)
    for (const key of ['paused', 'left', 'nobody']) { await as(key); expect((await t.client.get(`${B}/conversations/`)).status, key).toBe(403); expect((await t.client.get(`${B}/people/`)).status, key).toBe(403) }
    await as('prob'); expect((await list()).map(c => c.kind).sort()).toEqual(['cloud', 'company', 'team'])
    await as('admin')
    expect((await t.client.post('/api/v1/auth/view-as/', { employee_uuid: emp.anna })).status).toBe(200)
    expect((await t.client.get('/api/v1/auth/session/')).json.employee_code).toBe('STF01')
    expect((await t.client.get(`${B}/conversations/`)).status).toBe(403)
  })

  it('the Administrator login chats as itself, and still reads only what it is in (ADR 20261225)', async () => {
    await as('anna'); const secret = await open(['STF03']); await say(secret.id, 'Chuyện riêng')
    expect((await t.client.get(`${B}/people/`)).json.map((p: any) => p.code)).toContain('MRE0')
    await as('admin')
    expect((await list()).map(c => c.kind).sort()).toEqual(['cloud', 'company']) // no Team, so no Team group
    expect((await t.client.get(`${B}/conversations/${secret.id}/messages/`)).status).toBe(404)
    const c = await open(['STF01']); await say(c.id, 'Chào Anna')
    await as('anna')
    expect((await list()).find(x => x.id === c.id)).toMatchObject({ kind: 'direct', name: 'admin', unread: 1, peer: { code: 'MRE0', working: true } })
    await say(c.id, 'Dạ em nghe'); await as('admin'); expect(await texts(c.id)).toEqual(['Chào Anna', 'Dạ em nghe'])
  })

  it('a private chat is read by its two people only: not by the CEO, not by a Team mate', async () => {
    await as('anna')
    const c = await open(['STF03'])
    expect(c).toMatchObject({ kind: 'direct', name: 'chi', members_count: 2, unread: 0, peer: { code: 'STF03', working: true } })
    expect((await open(['STF03'])).id).toBe(c.id) // one conversation per pair
    await say(c.id, 'Chào Chi')
    await as('chi')
    expect((await open(['STF01'])).id).toBe(c.id)
    expect((await list()).find(x => x.id === c.id)).toMatchObject({ name: 'anna', unread: 1, last: { text: 'Chào Chi', mine: false, sender: 'anna' } })
    expect(await texts(c.id)).toEqual(['Chào Chi'])
    for (const outsider of ['ceo', 'binh', 'prob']) { await as(outsider); expect((await list()).some(x => x.id === c.id), outsider).toBe(false); await allAnswer(c.id, 404) }
    await as('paused'); await allAnswer(c.id, 403)
  })

  it('the Team group follows the ERP: mates and Leader in, other Teams out, moving Team moves the person', async () => {
    await as('anna')
    const a = (await list()).find(c => c.kind === 'team')
    expect(a).toMatchObject({ name: 'Team A', members_count: 2 }) // paused and left are not counted
    await say(a.id, 'Họp 14h')
    await as('binh'); expect((await list()).find(c => c.id === a.id).unread).toBe(1)
    await as('chi'); expect((await list()).some(c => c.id === a.id)).toBe(false); await allAnswer(a.id, 404)
    await as('ceo'); expect((await list()).map(c => c.kind).sort()).toEqual(['cloud', 'company']); await allAnswer(a.id, 404)
    // second Team (ADR-0168) and Leader of the Team read it
    await t.db.query('INSERT INTO people_domain_extrateam (uuid, employee_id, team_id, created_at) VALUES (gen_random_uuid(), $1, $2, now())', [emp.chi, team.a])
    await as('chi'); expect(await texts(a.id)).toEqual(['Họp 14h'])
    await t.db.query('INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [emp.prob, team.a])
    await as('prob'); expect((await t.client.get(`${B}/conversations/${a.id}/members/`)).json.map((m: any) => m.code)).toEqual(['PRB01', 'STF01', 'STF02', 'STF03'])
    // moved to Team B: the old group is closed at once, the new one opens with nothing unread
    await t.db.query('UPDATE people_domain_employee SET team_id = $2 WHERE uuid = $1', [emp.binh, team.b])
    await as('binh'); await allAnswer(a.id, 404)
    expect((await list()).filter(c => c.kind === 'team').map(c => [c.name, c.unread])).toEqual([['Team B', 0]])
    // leaving the company closes everything, the messages stay for the others
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.anna])
    await as('anna'); await allAnswer(a.id, 403)
    await as('prob'); expect(await texts(a.id)).toEqual(['Họp 14h'])
  })

  it('a group is made by anyone, needs a name, takes only working people', async () => {
    await as('anna')
    expect((await t.client.post(`${B}/conversations/`, { member_codes: ['STF02', 'STF03'], name: ' ' })).status).toBe(400)
    for (const code of ['PAU01', 'TER01', 'STF01', 'NOPE']) expect((await t.client.post(`${B}/conversations/`, { member_codes: ['STF02', code], name: 'Nhóm' })).status, code).toBe(400)
    expect((await t.client.post(`${B}/conversations/`, { member_codes: [] })).status).toBe(400)
    const g = await open(['STF02', 'STF03'], 'Dự án')
    expect(g).toMatchObject({ kind: 'group', name: 'Dự án', members_count: 3, peer: null })
    expect((await t.client.get(`${B}/conversations/${g.id}/members/`)).json).toEqual([
      { code: 'STF01', name: 'anna', title: '', role: 'owner', nick: '' }, { code: 'STF02', name: 'binh', title: '', role: 'member', nick: '' }, { code: 'STF03', name: 'chi', title: '', role: 'member', nick: '' }])
    expect((await t.client.get(`${B}/people/`)).json.map((p: any) => p.code)).toEqual(['CEO01', 'MRE0', 'PRB01', 'STF02', 'STF03'])
    await as('prob'); await allAnswer(g.id, 404)
  })

  it('unread counts what others sent after the last read; reading clears it and the bell line', async () => {
    await as('anna'); const c = await open(['STF02'])
    await say(c.id, 'một'); await say(c.id, 'hai')
    expect((await list())[0].unread).toBe(0)
    expect(await bell('binh')).toEqual([{ title: 'anna', body: 'một', read_at: null }]) // one line per unread run, not one per message
    await as('binh')
    expect((await list())[0]).toMatchObject({ id: c.id, unread: 2 })
    expect((await t.client.post(`${B}/conversations/${c.id}/read/`)).status).toBe(200)
    expect((await list())[0].unread).toBe(0)
    expect((await bell('binh'))[0].read_at).not.toBeNull()
    await say(c.id, 'ba')
    await as('anna'); expect((await list())[0].unread).toBe(1)
    await say(c.id, 'bốn'); expect((await bell('binh')).length).toBe(2)
    // muted: still counted, no bell and no phone
    await as('binh'); expect((await t.client.post(`${B}/conversations/${c.id}/mute/`, { muted: true })).json.muted).toBe(true)
    await t.client.post(`${B}/conversations/${c.id}/read/`)
    await as('anna'); await say(c.id, 'năm')
    expect((await bell('binh')).length).toBe(2)
    expect(group_of({ kind: 'chat', target_type: 'chat' })).toBeNull() // the phone always gets it; muting is per conversation
    // Team group: every working member but the sender, with the Team in the title
    const a = (await list()).find(x => x.kind === 'team'); await say(a.id, 'cả nhà ơi')
    expect((await bell('binh')).at(-1)).toMatchObject({ title: 'anna · Team A', body: 'cả nhà ơi' })
    expect((await bell('paused')).length + (await bell('left')).length + (await bell('chi')).length + (await bell('anna')).filter(n => n.title.includes('Team A')).length).toBe(0)
  })

  it('sending: needs content, a reply from the same conversation, a peer who still works; older pages load', async () => {
    await as('anna'); const c = await open(['STF02']), other = await open(['STF03'])
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/`, { text: '   ' })).status).toBe(400)
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/`, { text: 'x'.repeat(4001) })).status).toBe(400)
    const first = await say(c.id, 'gốc'), foreign = await say(other.id, 'chỗ khác')
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/`, { text: 'x', reply_to: foreign.id })).status).toBe(400)
    await as('binh')
    expect(await say(c.id, 'trả lời', { reply_to: first.id })).toMatchObject({ mine: true, reply_to: { id: first.id, name: 'anna', text: 'gốc' }, sender: { code: 'STF02', name: 'binh' } })
    for (let i = 0; i < 55; i++) await t.db.query("INSERT INTO chat_domain_message (conversation_id, sender_id, body) VALUES ($1, $2, $3)", [c.id, emp.binh, `m${i}`])
    const page = (await t.client.get(`${B}/conversations/${c.id}/messages/`)).json
    expect([page.messages.length, page.has_more, page.messages.at(-1).text]).toEqual([50, true, 'm54'])
    const older = (await t.client.get(`${B}/conversations/${c.id}/messages/?before=${page.messages[0].id}`)).json
    expect([older.messages.length, older.has_more, older.messages[0].text]).toEqual([7, false, 'gốc'])
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.anna])
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/`, { text: 'còn đó không' })).status).toBe(400)
    expect((await list()).find(x => x.id === c.id).peer.working).toBe(false)
  })

  it('recall: the sender only, however old the message; the text and the files are gone for everyone', async () => {
    await as('anna'); const c = await open(['STF02'])
    const sent = await t.client.post(`${B}/conversations/${c.id}/messages/`, ...Object.values(multipart({ text: 'nhầm' }, [{ name: 'a.png', data: PNG, type: 'image/png' }])) as [Buffer, Record<string, string>])
    expect(sent.status, sent.text).toBe(200)
    expect(sent.json).toMatchObject({ text: 'nhầm', can_recall: true, files: [{ name: 'a.png', kind: 'image', expired: false }] })
    const file = join(media, (await t.db.query('SELECT storage_key FROM chat_domain_attachment')).rows[0].storage_key)
    expect(existsSync(file)).toBe(true)
    await as('binh')
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${sent.json.id}/recall/`)).status).toBe(403)
    expect((await t.client.get(sent.json.files[0].url)).status).toBe(200)
    await as('anna')
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${sent.json.id}/recall/`)).json).toMatchObject({ recalled: true, text: '', files: [], can_recall: false })
    expect(existsSync(file)).toBe(false)
    expect((await t.client.get(sent.json.files[0].url)).status).toBe(404)
    expect((await t.db.query('SELECT body FROM chat_domain_message WHERE id = $1', [sent.json.id])).rows[0].body).toBe('')
    await as('binh'); expect((await list())[0].last.text).toBe('Tin nhắn đã thu hồi'); expect((await list())[0].unread).toBe(0)
    await as('anna'); const late = await say(c.id, 'muộn')
    await t.db.query("UPDATE chat_domain_message SET created_at = created_at - interval '40 days' WHERE id = $1", [late.id])
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${late.id}/recall/`)).json).toMatchObject({ recalled: true, text: '' })
    expect((await t.client.get(`${B}/conversations/${c.id}/messages/`)).json.messages.at(-1)).toMatchObject({ text: '', recalled: true, can_recall: false })
  })

  it('files: members only, at most 10 of 25 MB, any type kept under its own name, removed after the keeping time', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm tệp')
    const post = (files: { name: string; data: Buffer; type: string }[]) => { const m = multipart({}, files); return t.client.post(`${B}/conversations/${g.id}/messages/`, m.body, m.headers) }
    expect((await post(Array.from({ length: 11 }, (_, i) => ({ name: `${i}.png`, data: PNG, type: 'image/png' })))).status).toBe(400)
    expect((await post([{ name: 'to.bin', data: Buffer.alloc(25 * 1024 * 1024 + 1), type: 'application/octet-stream' }])).status).toBe(400)
    expect((await t.db.query('SELECT 1 FROM chat_domain_attachment')).rows.length).toBe(0)
    const sent = (await post([{ name: 'báo cáo.rar', data: Buffer.from('Rar!data'), type: 'application/x-rar' }, { name: 'trang.html', data: Buffer.from('<html><script>1</script>'), type: 'text/html' }])).json
    expect(sent.files.map((f: any) => [f.name, f.kind])).toEqual([['báo cáo.rar', 'file'], ['trang.html', 'file']])
    const got = await t.client.get(sent.files[1].url)
    expect([got.status, got.headers['content-type'], String(got.headers['content-disposition']).startsWith('attachment'), got.headers['x-content-type-options']]).toEqual([200, 'application/octet-stream', true, 'nosniff'])
    expect((await bell('binh'))[0].body).toBe('Đã gửi tệp đính kèm')
    await as('chi'); expect((await t.client.get(sent.files[0].url)).status).toBe(200)
    for (const outsider of ['ceo', 'prob']) { await as(outsider); expect((await t.client.get(sent.files[0].url)).status, outsider).toBe(404) }
    await as('paused'); expect((await t.client.get(sent.files[0].url)).status).toBe(403)
    t.client.logout(); expect((await t.client.get(sent.files[0].url)).status).toBe(403)
    // keeping time
    expect(await onDisk()).toBe(2)
    expect(await t.run(() => purge_old_files())).toBe(0)
    await t.db.query('UPDATE chat_domain_attachment SET created_at = $1 WHERE original_name = $2', [new Date(Date.now() - FILE_RETENTION_MS - 60_000), 'báo cáo.rar'])
    expect(await t.run(() => purge_old_files())).toBe(1)
    expect(await onDisk()).toBe(1)
    await as('chi')
    expect((await t.client.get(sent.files[0].url)).status).toBe(404)
    expect((await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages[0].files).toMatchObject([{ name: 'báo cáo.rar', expired: true, url: '' }, { name: 'trang.html', expired: false }])
  })

  it('feelings: one per person, the same one again takes it back, only readers, never on a recalled message', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm cảm xúc'), m = await say(g.id, 'Chốt nhé')
    const feel = (emoji: unknown, id = m.id) => t.client.post(`${B}/conversations/${g.id}/messages/${id}/react/`, { emoji })
    const stamp = async () => (await list()).find(c => c.id === g.id).stamp
    const before = await stamp()
    await as('binh'); expect((await feel('👍')).json.reactions).toEqual([{ emoji: '👍', count: 1, mine: true, names: ['binh'] }])
    await as('chi'); expect((await feel('👍')).json.reactions).toEqual([{ emoji: '👍', count: 2, mine: true, names: ['binh', 'chi'] }])
    expect((await feel('❤️')).json.reactions).toEqual([{ emoji: '👍', count: 1, mine: false, names: ['binh'] }, { emoji: '❤️', count: 1, mine: true, names: ['chi'] }]) // changed, not added
    expect((await feel('❤️')).json.reactions).toEqual([{ emoji: '👍', count: 1, mine: false, names: ['binh'] }]) // the same again takes it back
    for (const wrong of ['🔥', 'x', 5, null, undefined]) expect((await feel(wrong)).status, String(wrong)).toBe(400)
    await as('anna'); expect(await stamp()).not.toBe(before) // the others' screens are told to read again
    expect((await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages[0].reactions).toEqual([{ emoji: '👍', count: 1, mine: false, names: ['binh'] }])
    for (const outsider of ['ceo', 'prob']) { await as(outsider); expect((await feel('👍')).status, outsider).toBe(404) }
    await as('paused'); expect((await feel('👍')).status).toBe(403)
    await as('anna'); await t.client.post(`${B}/conversations/${g.id}/messages/${m.id}/recall/`)
    await as('binh'); expect((await feel('👍')).status).toBe(400)
    expect((await t.db.query('SELECT 1 FROM chat_domain_reaction WHERE message_id = $1', [m.id])).rows.length).toBe(0)
    expect((await feel('👍', 999999)).status).toBe(404)
  })

  it('stickers: a name only, never with text or files; shown in the list, the bell and a reply', async () => {
    await as('anna'); const c = await open(['STF02'])
    const post = (body: Record<string, unknown>) => t.client.post(`${B}/conversations/${c.id}/messages/`, body)
    for (const wrong of ['../x', 'A B', 'x'.repeat(41), '<b>']) expect((await post({ sticker: wrong })).status, wrong).toBe(400)
    expect((await post({ sticker: 'cam-on', text: 'kèm chữ' })).status).toBe(400)
    const sent = (await post({ sticker: 'cam-on' })).json
    expect(sent).toMatchObject({ sticker: 'cam-on', text: '', files: [], forwarded: false, reactions: [] })
    expect((await list())[0].last.text).toBe('Nhãn dán')
    expect((await bell('binh'))[0].body).toBe('Đã gửi nhãn dán')
    await as('binh'); expect((await say(c.id, 'ok', { reply_to: sent.id })).reply_to).toMatchObject({ text: 'Nhãn dán' })
  })

  it('delete on my side: gone for me only, any message, nothing changes for the others', async () => {
    await as('anna'); const c = await open(['STF02']); const a = await say(c.id, 'một'), b = await say(c.id, 'hai')
    await as('binh')
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${b.id}/hide/`)).json).toEqual({ ok: true })
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${b.id}/hide/`)).status).toBe(404) // already gone for me
    expect(await texts(c.id)).toEqual(['một'])
    expect((await list())[0].last.text).toBe('Bạn đã xóa một tin nhắn')
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${b.id}/react/`, { emoji: '👍' })).status).toBe(404)
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${b.id}/forward/`, { to: [c.id] })).status).toBe(404)
    await as('anna'); expect(await texts(c.id)).toEqual(['một', 'hai']); expect((await list())[0].last.text).toBe('hai')
    await as('ceo'); expect((await t.client.post(`${B}/conversations/${c.id}/messages/${a.id}/hide/`)).status).toBe(404)
    await as('left'); expect((await t.client.post(`${B}/conversations/${c.id}/messages/${a.id}/hide/`)).status).toBe(403)
  })

  it('forward: only what I can read, only to where I can write, all places or none; files are copied', async () => {
    await as('anna'); const src = await open(['STF02']), g = await open(['STF02', 'STF03'], 'Nhóm nhận'), teamA = (await list()).find(c => c.kind === 'team')
    const m = multipart({ text: 'Số liệu đây' }, [{ name: 'a.png', data: PNG, type: 'image/png' }])
    const sent = (await t.client.post(`${B}/conversations/${src.id}/messages/`, m.body, m.headers)).json
    const fwd = (from: string, id: number, to: unknown) => t.client.post(`${B}/conversations/${from}/messages/${id}/forward/`, { to })
    for (const wrong of [[], 'x', ['not-a-uuid'], Array.from({ length: 11 }, (_, i) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`)]) expect((await fwd(src.id, sent.id, wrong)).status, JSON.stringify(wrong).slice(0, 30)).toBe(400)
    await as('chi'); const chiPrivate = await open(['PRB01']); expect((await fwd(src.id, sent.id, [g.id])).status).toBe(404) // cannot read the source
    await as('binh')
    expect((await fwd(src.id, sent.id, [g.id, chiPrivate.id])).status).toBe(404) // one place I am not in: nothing is sent anywhere
    expect(await (async () => { await as('chi'); return texts(g.id) })()).toEqual([])
    await as('binh'); expect((await fwd(src.id, sent.id, [g.id, teamA.id, g.id])).json).toEqual({ sent: 2 })
    const copy = (await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages[0]
    expect(copy).toMatchObject({ text: 'Số liệu đây', forwarded: true, mine: true, sender: { code: 'STF02' }, reply_to: null, files: [{ name: 'a.png', kind: 'image' }] })
    expect(copy.files[0].url).not.toBe(sent.files[0].url)
    expect((await bell('chi')).at(-1)).toMatchObject({ title: 'binh · Nhóm nhận', body: 'Số liệu đây' })
    // recalling the original leaves the copies whole
    await as('anna'); await t.client.post(`${B}/conversations/${src.id}/messages/${sent.id}/recall/`)
    expect((await fwd(src.id, sent.id, [g.id])).status).toBe(400)
    await as('chi'); expect((await t.client.get(copy.files[0].url)).status).toBe(200)
    expect(await onDisk()).toBe(2) // the group's copy and the Team's copy
    // a private chat with someone who left takes nothing more
    await as('binh'); const note = await say(g.id, 'ghi chú')
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.anna])
    expect((await fwd(g.id, note.id, [src.id])).status).toBe(400)
  })

  // ---------------------------------------------------------------- ADR-0199: group settings
  const set = (id: string, body: Record<string, unknown>) => t.client.post(`${B}/conversations/${id}/settings/`, body)
  const row = async (id: string) => (await list()).find(c => c.id === id)
  const REAL_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
  const logoForm = (data: Buffer, name = 'logo.png', type = 'image/png') => { const m = multipart({}, [{ name, data, type }]); return [Buffer.from(m.body.toString('latin1').replace('name="attachments"', 'name="logo"'), 'latin1'), m.headers] as [Buffer, Record<string, string>] }

  it('group name and picture: only the group manager; Team and company groups follow the ERP', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm cũ')
    expect(await row(g.id)).toMatchObject({ role: 'owner', can_manage: true, can_style: true, can_leave: true, logo: '', color: '', wallpaper: '', font: '' })
    for (const wrong of ['', '   ', 'x'.repeat(61), 5, null]) expect((await set(g.id, { name: wrong })).status, String(wrong).slice(0, 8)).toBe(400)
    expect((await set(g.id, { name: '  Nhóm mới  ' })).json).toMatchObject({ name: 'Nhóm mới' })
    const told = (await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages.at(-1)
    expect(told).toMatchObject({ system: true, text: 'đã đổi tên nhóm thành "Nhóm mới"', sender: { code: 'STF01' }, can_recall: false })
    expect((await bell('binh')).at(-1)).toMatchObject({ title: 'anna · Nhóm mới', body: 'đã đổi tên nhóm thành "Nhóm mới"' })
    expect((await set(g.id, { name: 'Nhóm mới' })).status).toBe(200) // the same name: nothing is announced
    expect((await texts(g.id)).length).toBe(1)
    // a line of the group is not a message: no reply, feeling, recall or forward
    for (const act of ['recall', 'react', 'forward']) expect((await t.client.post(`${B}/conversations/${g.id}/messages/${told.id}/${act}/`, { emoji: '👍', to: [g.id] })).status, act).toBe(400)
    expect((await t.client.post(`${B}/conversations/${g.id}/messages/`, { text: 'x', reply_to: told.id })).status).toBe(400)
    // picture
    expect((await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.svg', 'image/svg+xml'))).status).toBe(400)
    expect((await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(Buffer.from('%PDF-1.4 x'), 'a.pdf', 'application/pdf'))).status).toBe(400)
    expect((await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(Buffer.concat([REAL_PNG, Buffer.alloc(2 * 1024 * 1024)])))).status).toBe(400)
    const withLogo = (await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(REAL_PNG))).json
    expect(withLogo.logo).toMatch(new RegExp(`^${B}/conversations/${g.id}/logo/\\?v=\\w+$`))
    const first = (await t.db.query<{ logo_key: string }>('SELECT logo_key FROM chat_domain_conversation WHERE uuid = $1', [g.id])).rows[0].logo_key
    expect(existsSync(join(media, first))).toBe(true)
    await as('chi'); expect((await t.client.get(withLogo.logo)).status).toBe(200)
    for (const outsider of ['ceo', 'prob']) { await as(outsider); expect((await t.client.get(withLogo.logo)).status, outsider).toBe(404) }
    await as('anna'); const second = (await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(REAL_PNG))).json
    expect(second.logo).not.toBe(withLogo.logo); expect(existsSync(join(media, first))).toBe(false) // the old picture leaves the disk
    expect((await set(g.id, { remove_logo: true })).json.logo).toBe('')
    expect((await t.client.get(withLogo.logo)).status).toBe(404)
    // ADR-0201: any member names the group; an outsider and a paused account do not
    await as('binh'); expect(await row(g.id)).toMatchObject({ role: 'member', can_manage: false, can_edit: true, can_invite: true, can_style: true })
    expect((await set(g.id, { name: 'Của Bình' })).json.name).toBe('Của Bình'); expect((await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(REAL_PNG))).json.logo).not.toBe(''); expect((await set(g.id, { remove_logo: true })).json.logo).toBe('')
    await as('ceo'); expect((await set(g.id, { name: 'CEO' })).status).toBe(404)
    await as('paused'); expect((await set(g.id, { name: 'x' })).status).toBe(403)
    await as('anna'); expect((await row(g.id)).name).toBe('Của Bình')
    // company and private chats have no name or picture of their own
    const all = (await list()).find(c => c.kind === 'company'), d = await open(['STF02'])
    for (const c of [all, d]) { expect(c, c.kind).toMatchObject({ can_manage: false, can_edit: false, can_invite: false, can_leave: false, role: 'member' }); expect((await set(c.id, { name: 'x' })).status, c.kind).toBe(400) }
  })

  it('colour, wallpaper and font: shared by the conversation; anyone in a private chat, a self-made group or a Team group', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm màu'), d = await open(['STF03'])
    for (const wrong of [{ color: 'gold' }, { wallpaper: 'url(x)' }, { font: 'Comic Sans' }, { color: 5 }, { color: null }]) expect((await set(g.id, wrong)).status, JSON.stringify(wrong)).toBe(400)
    await as('binh'); expect((await set(g.id, { color: 'violet', wallpaper: 'dots', font: 'serif' })).json).toMatchObject({ color: 'violet', wallpaper: 'dots', font: 'serif' })
    await as('anna'); expect(await row(g.id)).toMatchObject({ color: 'violet', wallpaper: 'dots', font: 'serif' }) // the same look for everyone
    expect((await texts(g.id)).at(-1)).toBe('đã đổi giao diện cuộc trò chuyện'); expect(await bell('anna')).toEqual([]) // written in the group, rings nobody
    expect((await set(g.id, { color: '' })).json).toMatchObject({ color: '', wallpaper: 'dots' }) // back to the app's own colour, the rest stays
    expect((await set(d.id, { wallpaper: 'mint' })).json.wallpaper).toBe('mint'); for (const drawn of ['night', 'tet', 'doodle']) expect((await set(d.id, { wallpaper: drawn })).json.wallpaper).toBe(drawn)
    await as('ceo'); expect((await set(g.id, { color: 'red' })).status).toBe(404)
    // Team group: anyone in the Team (ADR-0201). Company group: nobody yet.
    await as('anna'); const teamA = (await list()).find(c => c.kind === 'team'), all = (await list()).find(c => c.kind === 'company')
    expect(teamA.can_style).toBe(true); expect((await set(teamA.id, { color: 'green' })).json.color).toBe('green')
    expect(all.can_style).toBe(false); expect((await set(all.id, { color: 'green' })).status).toBe(403)
    await as('ceo'); expect((await set(teamA.id, { color: 'red' })).status).toBe(404)
  })

  it('CEO, HCNS, Admin and a granted person do everything in the groups they are in, and open nothing else (user 26/12/2026)', async () => {
    await make('hr', 'HR001', { groups: ['People HR'] })
    uid.ops = await makeUser(t.db, { username: 'ops', groups: ['People Staff'], perms: ['people_domain.manage_joined_chats'] }); emp.ops = await makeEmployee(t.db, { code: 'OPS01', userId: uid.ops, name: 'ops' })
    await as('anna'); const all = (await list()).find(c => c.kind === 'company'), g = await open(['STF02', 'CEO01', 'OPS01'], 'Nhóm chung'), secret = await open(['STF02', 'STF03'], 'Nhóm kín')
    // The company group: still closed to everybody else.
    expect(all).toMatchObject({ can_edit: false, can_style: false }); expect((await set(all.id, { wallpaper: 'mint' })).status).toBe(403); expect((await set(all.id, { name: 'x' })).status).toBe(400)
    for (const who of ['ceo', 'hr', 'admin', 'ops']) {
      await as(who); expect(await row(all.id), who).toMatchObject({ can_edit: true, can_style: true })
      expect((await set(all.id, { wallpaper: 'mint', color: 'blue' })).json, who).toMatchObject({ wallpaper: 'mint', color: 'blue' })
      expect((await set(all.id, { name: `Cả nhà ${who}` })).json.name, who).toBe(`Cả nhà ${who}`)
      expect((await t.client.post(`${B}/conversations/${all.id}/members/nickname/`, { code: 'STF01', nickname: `A ${who}` })).status, who).toBe(200)
      // A group they are not in stays unseen, whatever the right.
      expect(await row(secret.id), who).toBeUndefined(); expect((await set(secret.id, { name: 'x' })).status, who).toBe(404); expect((await t.client.get(`${B}/conversations/${secret.id}/messages/`)).status, who).toBe(404)
    }
    await as('chi'); expect(await row(all.id)).toMatchObject({ name: 'Cả nhà ops', wallpaper: 'mint', can_style: false }) // one look for the whole company
    // A self-made group they are in: a manager's acts without being its manager.
    const kick = (code: string) => t.client.post(`${B}/conversations/${g.id}/members/remove/`, { code })
    await as('binh'); expect((await row(g.id)).can_manage).toBe(false); expect((await kick('OPS01')).status).toBe(403)
    await as('ops'); expect(await row(g.id)).toMatchObject({ role: 'member', can_manage: true }); expect((await kick('STF02')).status).toBe(200)
    await as('ceo'); expect((await row(g.id)).can_manage).toBe(true); expect((await t.client.post(`${B}/conversations/${g.id}/disband/`)).status).toBe(200)
    await as('anna'); expect(await row(g.id)).toBeUndefined()
  })

  it('ADR-0201: anyone in a Team group names it in Tin nhắn; the Team in the ERP keeps its name, an empty name brings it back', async () => {
    await as('anna'); const g = (await list()).find(c => c.kind === 'team'), before = (await t.db.query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [team.a])).rows[0].name
    expect(g).toMatchObject({ name: before, team_name: before, can_edit: true, can_invite: false, can_manage: false })
    expect((await set(g.id, { name: 'Nhà A' })).json).toMatchObject({ name: 'Nhà A', team_name: before })
    await as('binh'); expect((await row(g.id)).name).toBe('Nhà A'); expect((await bell('binh')).at(-1)!.title).toBe('anna · Nhà A')
    expect((await t.db.query<{ name: string }>('SELECT name FROM people_domain_team WHERE uuid = $1', [team.a])).rows[0].name).toBe(before)
    expect((await set(g.id, { name: ' ' })).json.name).toBe(before); expect((await texts(g.id)).at(-1)).toBe('đã đặt lại tên nhóm theo tên Team')
    await as('ceo'); expect((await set(g.id, { name: 'x' })).status).toBe(404); await as('paused'); expect((await set(g.id, { name: 'x' })).status).toBe(403)
  })

  it('ADR-0201: managers like Messenger: made and unmade by a manager, any of them removes people, never none left', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm quản lý')
    const make_ = (code: unknown, manager: unknown) => t.client.post(`${B}/conversations/${g.id}/members/role/`, { code, manager }), kick = (code: string) => t.client.post(`${B}/conversations/${g.id}/members/remove/`, { code })
    const managers = async () => ((await t.client.get(`${B}/conversations/${g.id}/members/`)).json as any[]).filter(m => m.role === 'owner').map(m => m.code)
    await as('binh'); expect((await make_('STF02', true)).status).toBe(403); await as('ceo'); expect((await make_('STF02', true)).status).toBe(404); await as('paused'); expect((await make_('STF02', true)).status).toBe(403)
    await as('anna'); expect((await make_('STF01', false)).status).toBe(400) // the only one
    expect((await make_('CEO01', true)).status).toBe(404); expect((await make_('STF02', 'yes')).status).toBe(400)
    expect((await make_('STF02', true)).status).toBe(200); expect(await managers()).toEqual(['STF01', 'STF02']); expect((await texts(g.id)).at(-1)).toBe('đã chỉ định binh làm quản lý nhóm')
    const n = (await texts(g.id)).length; await make_('STF02', true); expect((await texts(g.id)).length).toBe(n) // already one: nothing is announced
    await as('binh'); expect(await row(g.id)).toMatchObject({ can_manage: true }); expect((await make_('STF01', false)).status).toBe(200); expect((await texts(g.id)).at(-1)).toBe('đã gỡ quyền quản lý nhóm của anna')
    await as('anna'); expect((await kick('STF03')).status).toBe(403)
    await as('binh'); expect((await kick('STF01')).status).toBe(200); expect(await managers()).toEqual(['STF02'])
    // Team, company and private chats have no managers
    await as('anna'); for (const c of (await list()).filter(c => c.kind !== 'group')) expect((await t.client.post(`${B}/conversations/${c.id}/members/role/`, { code: 'STF01', manager: true })).status, c.kind).toBe(400)
  })

  it('ADR-0201: hide and delete from the list: mine only, back when someone writes or when I ask for the person', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm ẩn'), d = await open(['STF02']), teamA = (await list()).find(c => c.kind === 'team')
    const hide = (id: string, hidden: unknown = true) => t.client.post(`${B}/conversations/${id}/hide/`, { hidden })
    for (const c of [g, d, teamA]) {
      await as('anna'); await say(c.id, 'một'); await as('binh'); expect((await row(c.id)).hidden, c.kind).toBe(false)
      expect((await hide(c.id)).json).toEqual({ ok: true }); expect(await row(c.id)).toMatchObject({ hidden: true, unread: 0 }); expect(await texts(c.id)).toEqual(['một']) // nothing deleted
      expect((await bell('binh')).every(b => b.read_at)).toBe(true)
      await as('anna'); expect((await row(c.id)).hidden).toBe(false); await say(c.id, 'hai')
      await as('binh'); expect(await row(c.id)).toMatchObject({ hidden: false, unread: 1 })
      await hide(c.id); await hide(c.id, false); expect((await row(c.id)).hidden).toBe(false)
      // delete: the old messages go as well
      expect((await t.client.post(`${B}/conversations/${c.id}/clear/`, { hide: true })).status).toBe(200); expect(await row(c.id)).toMatchObject({ hidden: true, last: null }); expect(await texts(c.id)).toEqual([])
      await as('anna'); expect(await texts(c.id)).toEqual(['một', 'hai'])
    }
    await as('binh'); expect((await open(['STF01'])).hidden).toBe(false)
    expect((await hide(g.id, 'yes')).status).toBe(400); await as('ceo'); expect((await hide(g.id)).status).toBe(404); await as('paused'); expect((await hide(g.id)).status).toBe(403)
  })

  it('people of a group: anyone adds, the manager removes, anyone leaves, the group always has a manager', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm người'); await t.db.query('DELETE FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2', [g.id, emp.chi]); await say(g.id, 'trước khi Chi vào')
    const add = (codes: unknown) => t.client.post(`${B}/conversations/${g.id}/members/`, { member_codes: codes })
    const kick = (code: unknown) => t.client.post(`${B}/conversations/${g.id}/members/remove/`, { code })
    const codes = async () => ((await t.client.get(`${B}/conversations/${g.id}/members/`)).json as any[]).map(m => `${m.code}:${m.role}`)
    for (const wrong of [[], 'STF03', [5], ['NOPE'], ['STF02'], ['PAU01'], ['TER01']]) expect((await add(wrong)).status, JSON.stringify(wrong)).toBe(400)
    expect((await add(['STF03', 'PRB01', 'STF03'])).json.map((m: any) => m.code)).toEqual(['STF01', 'PRB01', 'STF02', 'STF03'])
    expect((await texts(g.id)).at(-1)).toBe('đã thêm prob, chi vào nhóm')
    await as('chi'); expect(await texts(g.id)).toEqual(['trước khi Chi vào', 'đã thêm prob, chi vào nhóm']) // a newcomer reads what came before
    expect((await row(g.id)).unread).toBe(1) // and only the line that announced them is new
    expect((await bell('chi')).at(-1)).toMatchObject({ title: 'anna · Nhóm người', body: 'đã thêm prob, chi vào nhóm' })
    expect((await kick('STF02')).status).toBe(403) // a member is not the manager
    expect((await add(['LEA01'])).status).toBe(400)
    await as('ceo'); expect((await add(['CEO01'])).status).toBe(404); expect((await kick('STF02')).status).toBe(404)
    await as('anna')
    expect((await kick('STF01')).status).toBe(400); expect((await kick('CEO01')).status).toBe(404); expect((await kick(undefined)).status).toBe(404)
    expect((await kick('STF02')).json.map((m: any) => m.code)).toEqual(['STF01', 'PRB01', 'STF03'])
    await as('binh'); expect(await row(g.id)).toBeUndefined(); await allAnswer(g.id, 404) // out means out, at once
    // 100 people at most
    for (let i = 0; i < 98; i++) await makeEmployee(t.db, { code: `BIG${i}`, name: `big${i}` })
    await as('anna'); expect((await add(Array.from({ length: 98 }, (_, i) => `BIG${i}`))).status).toBe(400); expect((await codes()).length).toBe(3)
    // leaving: the manager hands the group to the longest-standing member
    await as('chi'); expect((await t.client.post(`${B}/conversations/${g.id}/leave/`)).json).toEqual({ ok: true })
    expect(await row(g.id)).toBeUndefined(); expect((await t.client.post(`${B}/conversations/${g.id}/leave/`)).status).toBe(404)
    await as('anna'); expect((await texts(g.id)).at(-1)).toBe('đã rời nhóm'); expect(await codes()).toEqual(['STF01:owner', 'PRB01:member'])
    expect((await t.client.post(`${B}/conversations/${g.id}/leave/`)).status).toBe(200)
    await as('prob'); expect(await codes()).toEqual(['PRB01:owner']); expect((await row(g.id)).can_manage).toBe(true)
    // Team, company and private chats: no adding, removing or leaving
    const teamB = (await list()).find(c => c.kind === 'team'), all = (await list()).find(c => c.kind === 'company'), d = await open(['STF03'])
    for (const c of [teamB, all, d]) {
      expect((await t.client.post(`${B}/conversations/${c.id}/members/`, { member_codes: ['STF01'] })).status, c.kind).toBe(400)
      expect((await t.client.post(`${B}/conversations/${c.id}/members/remove/`, { code: 'STF03' })).status, c.kind).toBe(400)
      expect((await t.client.post(`${B}/conversations/${c.id}/leave/`)).status, c.kind).toBe(400)
    }
  })

  it('naming someone with @: a notification of its own, also when muted; only people of the conversation', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm tag')
    await as('binh'); await t.client.post(`${B}/conversations/${g.id}/mute/`, { muted: true })
    await as('anna'); await say(g.id, 'thường') // muted: nothing for Bình
    expect(await bell('binh')).toEqual([])
    const m = await say(g.id, 'nhờ @binh xem giúp', { mentions: ['STF02'] })
    expect(m.mentions).toEqual([{ code: 'STF02', name: 'binh', me: false }])
    expect(await bell('binh')).toMatchObject([{ title: 'anna đã nhắc đến bạn · Nhóm tag', body: 'nhờ @binh xem giúp' }])
    await say(g.id, 'lần nữa @binh', { mentions: ['STF02'] }); expect((await bell('binh')).length).toBe(2) // each time counts
    expect((await bell('chi')).map(b => b.title)).toEqual(['anna · Nhóm tag']) // the others get the ordinary line, once
    await as('binh'); expect(await row(g.id)).toMatchObject({ mentioned: true, muted: true })
    expect((await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages[1].mentions[0].me).toBe(true)
    await t.client.post(`${B}/conversations/${g.id}/read/`); expect((await row(g.id)).mentioned).toBe(false); expect((await bell('binh')).every(b => b.read_at)).toBe(true)
    // taken out of the text before sending, or naming oneself: nobody is told
    await as('anna'); expect((await say(g.id, 'không nhắc nữa', { mentions: ['STF02'] })).mentions).toEqual([])
    expect((await say(g.id, 'chính tôi @anna', { mentions: ['STF01'] })).mentions).toEqual([])
    const post = (body: object) => t.client.post(`${B}/conversations/${g.id}/messages/`, body)
    for (const wrong of [['CEO01'], ['NOPE'], ['PAU01'], [5], 7, Array.from({ length: 21 }, (_, i) => `X${i}`)]) expect((await post({ text: '@ceo @paused x', mentions: wrong })).status, JSON.stringify(wrong)).toBe(400)
    // with a file the codes come as one field
    const f = multipart({ text: 'tệp cho @chi', mentions: 'STF03' }, [{ name: 'a.png', data: PNG, type: 'image/png' }])
    expect((await t.client.post(`${B}/conversations/${g.id}/messages/`, f.body, f.headers)).json.mentions).toMatchObject([{ code: 'STF03' }])
    // recalled: no longer named; forwarded: the text goes, the call does not
    const n = await say(g.id, 'gấp @chi', { mentions: ['STF03'] }), before = (await bell('chi')).length, d = await open(['STF03'])
    await t.client.post(`${B}/conversations/${g.id}/messages/${n.id}/forward/`, { to: [d.id] })
    expect((await t.client.get(`${B}/conversations/${d.id}/messages/`)).json.messages[0].mentions).toEqual([]); expect((await bell('chi')).slice(before).every(b => !b.title.includes('nhắc đến'))).toBe(true)
    expect((await t.client.post(`${B}/conversations/${g.id}/messages/${n.id}/recall/`)).json.mentions).toEqual([])
  })

  it('naming everyone with @Tất cả: every group, nobody who muted it, and the company group by anyone in it', async () => {
    await make('hr', 'HR001', { groups: ['People HR'] })
    const all = { mentions: ['*'] }, tagged = async (key: string) => (await bell(key)).filter(b => b.title.includes('đã nhắc')).map(b => b.title)
    await as('anna'); const g = await open(['STF02', 'STF03', 'PRB01'], 'Nhóm tất cả')
    await as('chi'); await t.client.post(`${B}/conversations/${g.id}/mute/`, { muted: true })
    await as('prob'); await t.client.post(`${B}/conversations/${g.id}/mute/`, { muted: true })
    await as('anna'); const m = await say(g.id, '@Tất cả họp lúc 14h, nhớ có @prob', { mentions: ['*', 'PRB01'] })
    expect(m.mentions).toEqual([{ code: '*', name: 'Tất cả', me: false }, { code: 'PRB01', name: 'prob', me: false }])
    expect(await bell('binh')).toMatchObject([{ title: 'anna đã nhắc cả nhóm · Nhóm tất cả', body: '@Tất cả họp lúc 14h, nhớ có @prob' }]) // one line, not two
    expect(await bell('chi')).toEqual([]); expect(await tagged('prob')).toEqual(['anna đã nhắc đến bạn · Nhóm tất cả']) // named in person reaches a muted one
    expect(await bell('anna')).toEqual([])
    await say(g.id, '@Tất cả lần nữa', all); expect((await tagged('binh')).length).toBe(2) // each time counts
    expect((await row(g.id)).mentioned).toBe(false)
    await as('chi'); expect(await row(g.id)).toMatchObject({ mentioned: true, muted: true, can_tag_all: true })
    expect((await t.client.get(`${B}/conversations/${g.id}/messages/`)).json.messages.at(-1).mentions).toEqual([{ code: '*', name: 'Tất cả', me: true }])
    await t.client.post(`${B}/conversations/${g.id}/read/`); expect((await row(g.id)).mentioned).toBe(false)
    // the words alone, or taken out of the text: an ordinary message
    await as('anna'); expect((await say(g.id, '@Tất cả chỉ là chữ')).mentions).toEqual([]); expect((await say(g.id, 'đã bỏ', all)).mentions).toEqual([])
    // recalled: no longer named; forwarded: the text goes, the call does not
    const n = await say(g.id, '@Tất cả gấp', all), h = await open(['STF02', 'STF03'], 'Nhóm nhận'), before = (await tagged('binh')).length
    await t.client.post(`${B}/conversations/${g.id}/messages/${n.id}/forward/`, { to: [h.id] })
    expect((await t.client.get(`${B}/conversations/${h.id}/messages/`)).json.messages.at(-1).mentions).toEqual([]); expect((await tagged('binh')).length).toBe(before)
    expect((await t.client.post(`${B}/conversations/${g.id}/messages/${n.id}/recall/`)).json.mentions).toEqual([])
    // a private chat has nobody else to name; outsiders and people not working are kept out as always
    const d = await open(['STF02']); expect(d.can_tag_all).toBe(false); const post = (id: string) => t.client.post(`${B}/conversations/${id}/messages/`, { text: '@Tất cả x', ...all })
    expect((await post(d.id)).status).toBe(400)
    await as('ceo'); expect((await post(g.id)).status).toBe(404); await as('paused'); expect((await post(g.id)).status).toBe(403)
    // a Team group: anyone of the Team, and only the Team is told
    await as('anna'); const own = (await list()).find(c => c.kind === 'team'), count = (await tagged('chi')).length
    expect(own.can_tag_all).toBe(true); expect((await post(own.id)).status).toBe(200)
    expect((await tagged('binh')).at(-1)).toBe('anna đã nhắc cả nhóm · Team A'); expect((await tagged('chi')).length).toBe(count)
    // the company group: anyone in it (user 24/12/2026), staff included
    const co = (await list()).find(c => c.kind === 'company'); expect(co.can_tag_all).toBe(true); expect((await post(co.id)).status).toBe(200)
    expect((await tagged('chi')).at(-1)).toBe('anna đã nhắc cả nhóm · Toàn công ty')
    expect((await t.client.post(`${B}/conversations/${co.id}/mute/`, { muted: false })).status).toBe(200)
    for (const who of ['hr', 'ceo']) { await as(who); expect((await row(co.id)).can_tag_all).toBe(true); expect((await post(co.id)).status, who).toBe(200); expect((await tagged('chi')).at(-1)).toBe(`${who} đã nhắc cả nhóm · Toàn công ty`) }
    expect((await tagged('admin')).length).toBe(3) // in the company group like anyone working (ADR 20261225)
    expect(await tagged('paused')).toEqual([])
  })

  it('clear history: gone for me only, in every kind of conversation; new messages still come', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm xóa'), d = await open(['STF02']), team_ = (await list()).find(c => c.kind === 'team')
    const clear = (id: string) => t.client.post(`${B}/conversations/${id}/clear/`)
    for (const c of [g, d, team_]) { const old = await say(c.id, 'cũ')
      await as('binh'); expect((await clear(c.id)).json, c.kind).toEqual({ ok: true })
      expect(await texts(c.id)).toEqual([]); expect(await row(c.id)).toMatchObject({ last: null, unread: 0 })
      expect((await t.client.post(`${B}/conversations/${c.id}/messages/${old.id}/react/`, { emoji: '👍' })).status).toBe(404)
      await as('anna'); expect(await texts(c.id)).toEqual(['cũ']); await say(c.id, 'mới')
      await as('binh'); expect(await texts(c.id)).toEqual(['mới']); expect((await row(c.id)).unread).toBe(1); await as('anna') }
    expect((await t.db.query("SELECT 1 FROM dashboard_domain_notification WHERE recipient_id = $1 AND target_type = 'chat' AND read_at IS NULL", [emp.binh])).rows.length).toBe(3) // only the new ones ring
    await as('ceo'); expect((await clear(g.id)).status).toBe(404); await as('paused'); expect((await clear(g.id)).status).toBe(403)
  })

  it('disband: the manager only, gone for everyone with its files; never a Team, company or private chat', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm tan'), d = await open(['STF02'])
    const m = multipart({ text: 'tệp' }, [{ name: 'a.png', data: PNG, type: 'image/png' }]); await t.client.post(`${B}/conversations/${g.id}/messages/`, m.body, m.headers)
    await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(REAL_PNG))
    const keys = [...(await t.db.query<{ storage_key: string }>('SELECT storage_key FROM chat_domain_attachment')).rows.map(x => x.storage_key), (await t.db.query<{ logo_key: string }>('SELECT logo_key FROM chat_domain_conversation WHERE uuid = $1', [g.id])).rows[0].logo_key]
    expect(keys.filter(k => existsSync(join(media, k))).length).toBe(2)
    const disband = (id: string) => t.client.post(`${B}/conversations/${id}/disband/`)
    await as('binh'); expect((await disband(g.id)).status).toBe(403); await as('ceo'); expect((await disband(g.id)).status).toBe(404)
    await as('anna'); for (const c of [d, ...(await list()).filter(c => c.kind === 'team' || c.kind === 'company')]) expect((await disband(c.id)).status, c.kind).toBe(400)
    expect((await disband(g.id)).json).toEqual({ ok: true })
    for (const who of ['anna', 'binh', 'chi']) { await as(who); expect(await row(g.id), who).toBeUndefined(); await allAnswer(g.id, 404) }
    expect(keys.filter(k => existsSync(join(media, k))).length).toBe(0)
    expect((await t.db.query("SELECT 1 FROM dashboard_domain_notification WHERE target_uuid = $1 AND read_at IS NULL", [g.id])).rows.length).toBe(0)
    expect((await t.db.query('SELECT 1 FROM chat_domain_message WHERE conversation_id = $1', [g.id])).rows.length).toBe(0)
  })

  it('ADR-0201: nicknames in a private chat and a self-made group: anyone for anyone, seen by all there, only there', async () => {
    await as('anna'); const d = await open(['STF02']), g = await open(['STF02', 'STF03'], 'Nhóm tên'), teamA = (await list()).find(c => c.kind === 'team'), all = (await list()).find(c => c.kind === 'company')
    const nick = (id: string, code: unknown, nickname: unknown) => t.client.post(`${B}/conversations/${id}/members/nickname/`, { code, nickname })
    expect(d).toMatchObject({ can_nick: true, name: 'binh' }); expect(g.can_nick).toBe(true); expect(teamA.can_nick).toBe(true)
    expect((await nick(d.id, 'STF02', '  Bình   béo ')).json.find((m: any) => m.code === 'STF02')).toMatchObject({ nick: 'Bình béo', name: 'binh' })
    expect(await row(d.id)).toMatchObject({ name: 'Bình béo', peer: { name: 'binh', nick: 'Bình béo' } }); expect((await texts(d.id)).at(-1)).toBe('đã đặt biệt danh cho binh là "Bình béo"')
    expect(await bell('binh')).toEqual([]) // written in the chat, rings nobody
    await as('binh'); expect((await row(d.id)).name).toBe('anna'); expect((await nick(d.id, 'STF02', 'Sếp')).status).toBe(200); expect((await texts(d.id)).at(-1)).toBe('đã đặt biệt danh của mình là "Sếp"')
    const m = await say(d.id, 'chào'); expect(m.sender).toMatchObject({ name: 'binh', nick: 'Sếp' })
    await as('anna'); expect((await row(d.id)).name).toBe('Sếp'); expect((await say(d.id, 'dạ', { reply_to: m.id })).reply_to.name).toBe('Sếp')
    expect((await row(g.id)).name).toBe('Nhóm tên'); await as('binh'); expect((await say(g.id, 'trong nhóm')).sender.nick).toBe('') // another conversation: no nickname
    await as('chi'); await nick(g.id, 'STF02', 'B'); await as('binh'); await say(g.id, 'x'); await as('anna'); expect((await row(g.id)).last).toMatchObject({ sender: 'B' })
    const n = (await texts(d.id)).length; await nick(d.id, 'STF02', 'Sếp'); expect((await texts(d.id)).length).toBe(n) // the same: nothing is announced
    expect((await nick(d.id, 'STF02', '')).status).toBe(200); expect((await row(d.id)).name).toBe('binh'); expect((await texts(d.id)).at(-1)).toBe('đã xóa biệt danh của binh')
    for (const [code, value, status] of [['STF02', 5, 400], ['STF02', 'x'.repeat(41), 400], ['STF03', 'x', 404], [undefined, 'x', 404]] as const) expect((await nick(d.id, code, value)).status, `${code} ${String(value).slice(0, 5)}`).toBe(status)
    for (const c of [teamA, all]) { // Team and company groups too (user 25/12/2026), also for someone who has never opened Tin nhắn
      await t.db.query('DELETE FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2', [c.id, emp.binh])
      expect((await nick(c.id, 'STF02', 'Bê')).json.find((m: any) => m.code === 'STF02'), c.kind).toMatchObject({ nick: 'Bê' }); expect((await texts(c.id)).at(-1)).toBe('đã đặt biệt danh cho binh là "Bê"')
      expect((await nick(c.id, 'NOBODY', 'x')).status).toBe(404)
    }
    await as('ceo'); expect((await nick(d.id, 'STF02', 'x')).status).toBe(404); await as('paused'); expect((await nick(d.id, 'STF02', 'x')).status).toBe(403)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.binh]); await as('anna'); expect((await nick(d.id, 'STF02', 'x')).status).toBe(400)
  })

  it('ADR-0201: photos, files and links sent before: newest first, only what I may still see', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm kho')
    const shared = async (kind: string, q = '') => { const r = await t.client.get(`${B}/conversations/${g.id}/shared/?kind=${kind}${q}`); return r.status === 200 ? r.json : r.status }
    const file = async (name: string, type: string, text = '') => { const f = multipart({ text }, [{ name, data: PNG, type }]); return (await t.client.post(`${B}/conversations/${g.id}/messages/`, f.body, f.headers)).json }
    await file('cu.png', 'image/png'); const pdf = await file('bao-gia.pdf', 'application/pdf'), png = await file('moi.png', 'image/png', 'xem https://a.vn/x?y=1.')
    const two = await say(g.id, 'hai link http://b.vn, và https://c.vn/d) nhé http://b.vn'); await say(g.id, 'không có link www.d.vn'); const gone = await say(g.id, 'https://thu-hoi.vn'), mine = await say(g.id, 'https://xoa-phia-toi.vn')
    await t.client.post(`${B}/conversations/${g.id}/messages/${gone.id}/recall/`); await t.client.post(`${B}/conversations/${g.id}/settings/`, { name: 'https://ten-nhom.vn' })
    expect((await shared('media')).items.map((x: any) => x.name)).toEqual(['moi.png', 'cu.png'])
    expect((await shared('media')).items[0]).toMatchObject({ message: png.id, sender: 'anna', url: png.files[0].url })
    expect((await shared('file')).items).toMatchObject([{ name: 'bao-gia.pdf', message: pdf.id, url: pdf.files[0].url }])
    await as('binh'); await t.client.post(`${B}/conversations/${g.id}/messages/${mine.id}/hide/`)
    expect((await shared('link')).items.map((x: any) => x.url)).toEqual(['http://b.vn', 'https://c.vn/d', 'https://a.vn/x?y=1'])
    expect((await shared('link')).items[0].message).toBe(two.id)
    await as('anna'); expect((await shared('link')).items[0].url).toBe('https://xoa-phia-toi.vn')
    // pages
    for (let i = 0; i < SHARED_PAGE + 1; i++) await say(g.id, `https://trang.vn/${i}`)
    const first = await shared('link'); expect(first.items.length).toBe(SHARED_PAGE); expect(first.has_more).toBe(true)
    const rest = await shared('link', `&before=${first.next}`); expect(rest.items[0].url).toBe('https://trang.vn/0'); expect(rest.has_more).toBe(false)
    // a file whose keeping time is over, and history I cleared, are not offered
    await t.db.query('UPDATE chat_domain_attachment SET removed_at = now() WHERE original_name = $1', ['cu.png']); expect((await shared('media')).items.map((x: any) => x.name)).toEqual(['moi.png'])
    await t.client.post(`${B}/conversations/${g.id}/clear/`); for (const kind of ['media', 'file', 'link']) expect((await shared(kind)).items, kind).toEqual([])
    await as('chi'); expect((await shared('file')).items.length).toBe(1)
    expect(await shared('x')).toBe(400); expect(await shared('')).toBe(400)
    await as('ceo'); expect(await shared('media')).toBe(404); await as('paused'); expect(await shared('media')).toBe(403)
  })

  it('erp-chat-tag-all.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-tag-all.sql'), sql('erp-chat-tag-all.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'chat_domain_message' AND column_name = 'tag_all'")).rows[0].n).toBe(1)
  })

  it('erp-chat-list.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-list.sql'), sql('erp-chat-list.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'chat_domain_member' AND column_name IN ('hidden_id', 'nickname')")).rows[0].n).toBe(2)
  })

  it('erp-chat-group.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-actions.sql'), sql('erp-chat-group.sql'), sql('erp-chat-group.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'chat_domain_conversation' AND column_name IN ('logo_key', 'logo_type', 'color', 'wallpaper', 'font')")).rows[0].n).toBe(5)
  })

  it('erp-chat-actions.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-actions.sql'), sql('erp-chat-actions.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name LIKE 'chat_domain_%'")).rows[0].n).toBe(6)
  })

  it('erp-chat.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name LIKE 'chat_domain_%'")).rows[0].n).toBe(4)
  })
})
