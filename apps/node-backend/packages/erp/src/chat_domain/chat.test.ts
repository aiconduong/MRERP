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
import { FILE_RETENTION_MS, purge_old_files } from './views.js'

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

  it('only a working, linked, signed-in person gets in; the Administrator login and view-as do not', async () => {
    t.client.logout()
    expect((await t.client.get(`${B}/conversations/`)).status).toBe(403)
    for (const key of ['paused', 'left', 'nobody', 'admin']) { await as(key); expect((await t.client.get(`${B}/conversations/`)).status, key).toBe(403); expect((await t.client.get(`${B}/people/`)).status, key).toBe(403) }
    await as('prob'); expect((await list()).map(c => c.kind).sort()).toEqual(['company', 'team'])
    await as('admin')
    expect((await t.client.post('/api/v1/auth/view-as/', { employee_uuid: emp.anna })).status).toBe(200)
    expect((await t.client.get('/api/v1/auth/session/')).json.employee_code).toBe('STF01')
    expect((await t.client.get(`${B}/conversations/`)).status).toBe(403)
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
    await as('ceo'); expect((await list()).map(c => c.kind)).toEqual(['company']); await allAnswer(a.id, 404)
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
    for (const code of ['PAU01', 'TER01', 'MRE0', 'STF01', 'NOPE']) expect((await t.client.post(`${B}/conversations/`, { member_codes: ['STF02', code], name: 'Nhóm' })).status, code).toBe(400)
    expect((await t.client.post(`${B}/conversations/`, { member_codes: [] })).status).toBe(400)
    const g = await open(['STF02', 'STF03'], 'Dự án')
    expect(g).toMatchObject({ kind: 'group', name: 'Dự án', members_count: 3, peer: null })
    expect((await t.client.get(`${B}/conversations/${g.id}/members/`)).json).toEqual([
      { code: 'STF01', name: 'anna', title: '', role: 'owner' }, { code: 'STF02', name: 'binh', title: '', role: 'member' }, { code: 'STF03', name: 'chi', title: '', role: 'member' }])
    expect((await t.client.get(`${B}/people/`)).json.map((p: any) => p.code)).toEqual(['CEO01', 'PRB01', 'STF02', 'STF03'])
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

  it('recall: the sender only, within 15 minutes; the text and the files are gone for everyone', async () => {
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
    await t.db.query("UPDATE chat_domain_message SET created_at = created_at - interval '16 minutes' WHERE id = $1", [late.id])
    expect((await t.client.post(`${B}/conversations/${c.id}/messages/${late.id}/recall/`)).status).toBe(400)
    expect((await t.client.get(`${B}/conversations/${c.id}/messages/`)).json.messages.at(-1)).toMatchObject({ text: 'muộn', can_recall: false })
  })

  it('files: members only, at most 5 of 10 MB, any type kept under its own name, removed after the keeping time', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm tệp')
    const post = (files: { name: string; data: Buffer; type: string }[]) => { const m = multipart({}, files); return t.client.post(`${B}/conversations/${g.id}/messages/`, m.body, m.headers) }
    expect((await post(Array.from({ length: 6 }, (_, i) => ({ name: `${i}.png`, data: PNG, type: 'image/png' })))).status).toBe(400)
    expect((await post([{ name: 'to.bin', data: Buffer.alloc(10 * 1024 * 1024 + 1), type: 'application/octet-stream' }])).status).toBe(400)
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

  // ---------------------------------------------------------------- ADR-0198: group settings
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
    // a member who is not the manager, an outsider, a paused account
    await as('binh'); expect(await row(g.id)).toMatchObject({ role: 'member', can_manage: false, can_style: true })
    expect((await set(g.id, { name: 'Của Bình' })).status).toBe(403); expect((await set(g.id, { remove_logo: true })).status).toBe(403)
    expect((await t.client.post(`${B}/conversations/${g.id}/settings/`, ...logoForm(REAL_PNG))).status).toBe(403)
    await as('ceo'); expect((await set(g.id, { name: 'CEO' })).status).toBe(404)
    await as('paused'); expect((await set(g.id, { name: 'x' })).status).toBe(403)
    await as('anna'); expect((await row(g.id)).name).toBe('Nhóm mới')
    // Team, company and private chats have no name or picture of their own
    const teamA = (await list()).find(c => c.kind === 'team'), all = (await list()).find(c => c.kind === 'company'), d = await open(['STF02'])
    for (const c of [teamA, all, d]) { expect(c, c.kind).toMatchObject({ can_manage: false, can_leave: false, role: 'member' }); expect((await set(c.id, { name: 'x' })).status, c.kind).toBe(400) }
  })

  it('colour, wallpaper and font: shared by the conversation; anyone in a private chat or a self-made group, the Leader in a Team group', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm màu'), d = await open(['STF03'])
    for (const wrong of [{ color: 'gold' }, { wallpaper: 'url(x)' }, { font: 'Comic Sans' }, { color: 5 }, { color: null }]) expect((await set(g.id, wrong)).status, JSON.stringify(wrong)).toBe(400)
    await as('binh'); expect((await set(g.id, { color: 'violet', wallpaper: 'dots', font: 'serif' })).json).toMatchObject({ color: 'violet', wallpaper: 'dots', font: 'serif' })
    await as('anna'); expect(await row(g.id)).toMatchObject({ color: 'violet', wallpaper: 'dots', font: 'serif' }) // the same look for everyone
    expect((await texts(g.id)).at(-1)).toBe('đã đổi giao diện cuộc trò chuyện'); expect(await bell('anna')).toEqual([]) // written in the group, rings nobody
    expect((await set(g.id, { color: '' })).json).toMatchObject({ color: '', wallpaper: 'dots' }) // back to the app's own colour, the rest stays
    expect((await set(d.id, { wallpaper: 'mint' })).json.wallpaper).toBe('mint')
    await as('ceo'); expect((await set(g.id, { color: 'red' })).status).toBe(404)
    // Team group: its Leader only. Company group: nobody yet.
    await as('anna'); const teamA = (await list()).find(c => c.kind === 'team'), all = (await list()).find(c => c.kind === 'company')
    expect(teamA.can_style).toBe(false); expect((await set(teamA.id, { color: 'green' })).status).toBe(403)
    expect(all.can_style).toBe(false); expect((await set(all.id, { color: 'green' })).status).toBe(403)
    await t.db.query('INSERT INTO people_domain_teamleadership (created_at, updated_at, uuid, leader_id, team_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [emp.binh, team.a])
    await as('binh'); expect((await row(teamA.id)).can_style).toBe(true); expect((await set(teamA.id, { color: 'green' })).json.color).toBe('green')
    await as('ceo'); expect((await set(all.id, { color: 'green' })).status).toBe(403)
  })

  it('people of a group: the manager adds and removes, anyone leaves, the group always has a manager', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm người'); await t.db.query('DELETE FROM chat_domain_member WHERE conversation_id = $1 AND employee_id = $2', [g.id, emp.chi]); await say(g.id, 'trước khi Chi vào')
    const add = (codes: unknown) => t.client.post(`${B}/conversations/${g.id}/members/`, { member_codes: codes })
    const kick = (code: unknown) => t.client.post(`${B}/conversations/${g.id}/members/remove/`, { code })
    const codes = async () => ((await t.client.get(`${B}/conversations/${g.id}/members/`)).json as any[]).map(m => `${m.code}:${m.role}`)
    for (const wrong of [[], 'STF03', [5], ['NOPE'], ['STF02'], ['PAU01'], ['TER01'], ['MRE0']]) expect((await add(wrong)).status, JSON.stringify(wrong)).toBe(400)
    expect((await add(['STF03', 'PRB01', 'STF03'])).json.map((m: any) => m.code)).toEqual(['STF01', 'PRB01', 'STF02', 'STF03'])
    expect((await texts(g.id)).at(-1)).toBe('đã thêm prob, chi vào nhóm')
    await as('chi'); expect(await texts(g.id)).toEqual(['trước khi Chi vào', 'đã thêm prob, chi vào nhóm']) // a newcomer reads what came before
    expect((await row(g.id)).unread).toBe(1) // and only the line that announced them is new
    expect((await bell('chi')).at(-1)).toMatchObject({ title: 'anna · Nhóm người', body: 'đã thêm prob, chi vào nhóm' })
    expect((await add(['CEO01'])).status).toBe(403); expect((await kick('STF02')).status).toBe(403) // a member is not the manager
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
