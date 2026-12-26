// Tin nhắn, đợt 2: a conversation kept on top, labels, saved messages, Cloud của tôi, ready-made answers, polls,
// reminders, sound and video. Each of them is one person's own, or answers only to who may read the conversation.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { register } from './urls.js'
import { MAX_OPTIONS, MAX_QUICK, fire_chat_reminders } from './more.js'
import { CLOUD_NAME, MAX_TOP } from './views.js'
import { cards } from './link_card.js'
import { forget_typing, hang_up } from './live.js'

const B = '/api/v1/chat'
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 7)])

function multipart(fields: Record<string, string>, files: { name: string; data: Buffer; type: string }[]) {
  const boundary = 'BoUnDaRyChatMore', parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  for (const f of files) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachments"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`), f.data, Buffer.from('\r\n'))
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('chat_domain, đợt 2', () => {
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
    media = mkdtempSync(join(tmpdir(), 'mrerp-chat-more-'))
    t = await erpTestApp([register, app => registerAuth(app)], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    clock = Date.UTC(2026, 11, 26, 3, 0, 0); t.rt.now = () => new Date(clock)
    team.a = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' }); team.b = await makeTeam(t.db, { code: 'TEAM_B', name: 'Team B' })
    await make('anna', 'STF01', { teamId: team.a }); await make('binh', 'STF02', { teamId: team.a }); await make('chi', 'STF03', { teamId: team.b })
  })
  afterEach(() => { hang_up(); forget_typing(); cards.read = null; rmSync(media, { recursive: true, force: true }) })

  it('keeps a conversation on top and labels it, for this person only', async () => {
    await as('anna'); const c = await open(['STF02'])
    expect((await list()).find(x => x.id === c.id)).toMatchObject({ top: false, label: '' })
    await ok(`conversations/${c.id}/top/`, { top: true }); await ok(`conversations/${c.id}/label/`, { label: 'work' })
    expect((await list()).find(x => x.id === c.id)).toMatchObject({ top: true, label: 'work' })
    expect((await post(`conversations/${c.id}/label/`, { label: 'bịa' })).status).toBe(400)
    await as('binh'); expect((await list()).find(x => x.id === c.id)).toMatchObject({ top: false, label: '' })
    await as('chi'); expect((await post(`conversations/${c.id}/top/`, { top: true })).status).toBe(404)
    // No more than a handful on top.
    await as('anna'); await ok(`conversations/${c.id}/top/`, { top: false })
    const all = (await list()).map(x => x.id); expect(all.length).toBeGreaterThanOrEqual(4) // Team, company, Cloud, the private one
    const groups: string[] = []; for (let i = 0; i < MAX_TOP + 1; i++) groups.push((await open(['STF02', 'STF03'], `Nhóm ${i}`)).id)
    for (const id of groups.slice(0, MAX_TOP)) await ok(`conversations/${id}/top/`, { top: true })
    expect((await post(`conversations/${groups[MAX_TOP]}/top/`, { top: true })).status).toBe(400)
  })

  it('gives everyone a Cloud của tôi that only they read and write', async () => {
    await as('anna'); const mine = (await list()).find(x => x.kind === 'cloud')
    expect(mine).toMatchObject({ name: CLOUD_NAME, members_count: 1, peer: null, can_leave: false, can_invite: false })
    const note = await say(mine.id, 'Số tài khoản công ty'); expect((await thread(mine.id)).map(m => m.text)).toEqual(['Số tài khoản công ty'])
    expect((await list()).filter(x => x.kind === 'cloud')).toHaveLength(1) // asked again: still one
    await as('binh'); const theirs = (await list()).find(x => x.kind === 'cloud'); expect(theirs.id).not.toBe(mine.id)
    expect((await t.client.get(`${B}/conversations/${mine.id}/messages/`)).status).toBe(404)
    expect((await post(`conversations/${mine.id}/messages/`, { text: 'chen vào' })).status).toBe(404)
    expect((await post(`conversations/${mine.id}/messages/${note.id}/save/`, { saved: true })).status).toBe(404)
    expect((await post(`conversations/${mine.id}/members/`, { member_codes: ['STF02'] })).status).not.toBe(200)
  })

  it('saves a message for later: only for me, only while I can still read it', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm lưu'); const m = await say(g.id, 'Wifi: mre-guest'); await say(g.id, 'Tin khác')
    await as('binh'); expect((await ok(`conversations/${g.id}/messages/${m.id}/save/`, { saved: true })).saved).toBe(true)
    expect((await t.client.get(`${B}/saved/`)).json.items).toEqual([expect.objectContaining({ conversation: g.id, id: m.id, name: 'anna', text: 'Wifi: mre-guest' })])
    expect((await thread(g.id)).find(x => x.id === m.id).saved).toBe(true)
    await as('chi'); expect((await t.client.get(`${B}/saved/`)).json.items).toEqual([]); expect((await thread(g.id)).find(x => x.id === m.id).saved).toBe(false)
    await as('anna'); await ok(`conversations/${g.id}/messages/${m.id}/recall/`)
    await as('binh'); expect((await t.client.get(`${B}/saved/`)).json.items).toEqual([]) // recalled: gone from the saved list too
    const other = (await thread(g.id)).find(x => x.text === 'Tin khác'); await ok(`conversations/${g.id}/messages/${other.id}/save/`, { saved: true })
    await ok(`conversations/${g.id}/leave/`); expect((await t.client.get(`${B}/saved/`)).json.items).toEqual([]) // left the group: no longer readable
  })

  it('keeps ready-made answers per person', async () => {
    await as('anna')
    expect((await ok('quick/', { shortcut: '/ChaoKhach', text: 'Dạ em chào anh chị ạ' }))).toEqual([{ id: expect.any(Number), shortcut: 'chaokhach', text: 'Dạ em chào anh chị ạ' }])
    expect((await post('quick/', { shortcut: 'chaokhach', text: 'trùng' })).status).toBe(400)
    expect((await post('quick/', { shortcut: 'có cách', text: 'x' })).status).toBe(400)
    const [one] = (await t.client.get(`${B}/quick/`)).json
    expect((await ok('quick/', { id: one.id, shortcut: 'chao', text: 'Chào bạn' }))).toEqual([{ id: one.id, shortcut: 'chao', text: 'Chào bạn' }])
    await as('binh'); expect((await t.client.get(`${B}/quick/`)).json).toEqual([])
    expect((await ok('quick/', { id: one.id, remove: true }))).toEqual([]) // someone else's: nothing happens
    await as('anna'); expect((await t.client.get(`${B}/quick/`)).json).toHaveLength(1)
    expect((await ok('quick/', { id: one.id, remove: true }))).toEqual([])
    for (let i = 0; i < MAX_QUICK; i++) await ok('quick/', { shortcut: `m${i}`, text: 'x' })
    expect((await post('quick/', { shortcut: 'thua', text: 'x' })).status).toBe(400)
  })

  it('runs a poll: one or many choices, counted for everyone, closed by who asked', async () => {
    await as('anna'); const g = await open(['STF02', 'STF03'], 'Nhóm ăn trưa')
    expect((await post(`conversations/${g.id}/polls/`, { question: 'Ăn gì?', options: ['Phở'] })).status).toBe(400)
    expect((await post(`conversations/${g.id}/polls/`, { question: 'Ăn gì?', options: ['Phở', 'phở'] })).status).toBe(400)
    expect((await post(`conversations/${g.id}/polls/`, { question: 'Ăn gì?', options: Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => `Món ${i}`) })).status).toBe(400)
    const p = await ok(`conversations/${g.id}/polls/`, { question: 'Ăn gì?', options: ['Phở', 'Cơm', 'Bún'] })
    expect(p.poll).toMatchObject({ question: 'Ăn gì?', multiple: false, closed: false, voters: 0, can_close: true }); expect(p.text).toBe('Bình chọn: Ăn gì?')
    await as('binh'); expect((await post(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [0, 1] })).status).toBe(400) // one choice only
    expect((await post(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [7] })).status).toBe(400)
    await ok(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [0] }); const again = await ok(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [1] }) // changed their mind
    expect(again.poll.options.map((o: any) => [o.text, o.count, o.mine])).toEqual([['Phở', 0, false], ['Cơm', 1, true], ['Bún', 0, false]]); expect(again.poll.can_close).toBe(false)
    expect((await post(`conversations/${g.id}/messages/${p.id}/poll/close/`)).status).toBe(403)
    await as('chi'); await ok(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [1] })
    await as('anna'); const seen = (await thread(g.id)).find(x => x.id === p.id).poll
    expect(seen).toMatchObject({ voters: 2 }); expect(seen.options[1]).toMatchObject({ count: 2, mine: false, names: ['binh', 'chi'] })
    expect((await ok(`conversations/${g.id}/messages/${p.id}/poll/close/`)).poll).toMatchObject({ closed: true, can_close: false })
    await as('binh'); expect((await post(`conversations/${g.id}/messages/${p.id}/vote/`, { options: [2] })).status).toBe(400)
    // Many choices, and nobody outside the conversation.
    await as('anna'); const d = await open(['STF02']); const many = await ok(`conversations/${d.id}/polls/`, { question: 'Ngày nào?', options: ['T2', 'T3', 'T4'], multiple: true })
    expect((await ok(`conversations/${d.id}/messages/${many.id}/vote/`, { options: [0, 2] })).poll.options.map((o: any) => o.count)).toEqual([1, 0, 1])
    expect((await ok(`conversations/${d.id}/messages/${many.id}/vote/`, { options: [] })).poll.voters).toBe(0) // took the vote back
    await as('chi'); expect((await post(`conversations/${d.id}/messages/${many.id}/vote/`, { options: [0] })).status).toBe(404)
    expect((await post(`conversations/${d.id}/polls/`, { question: 'x', options: ['a', 'b'] })).status).toBe(404)
  })

  it('says a reminder in the conversation when its time comes, once', async () => {
    await as('anna'); const g = await open(['STF02'], ''); const at = new Date(clock + 3_600_000).toISOString()
    expect((await post(`conversations/${g.id}/reminders/`, { text: 'Họp', at: new Date(clock - 1000).toISOString() })).status).toBe(400)
    expect((await post(`conversations/${g.id}/reminders/`, { text: '', at })).status).toBe(400)
    const made = await ok(`conversations/${g.id}/reminders/`, { text: 'Họp giao ban', at }); expect(made).toEqual([{ id: expect.any(Number), text: 'Họp giao ban', at: expect.any(String), by: 'Bạn', mine: true }])
    await as('binh'); expect((await t.client.get(`${B}/conversations/${g.id}/reminders/`)).json[0]).toMatchObject({ by: 'anna', mine: false })
    expect((await post(`conversations/${g.id}/reminders/`, { remove: made[0].id })).status).toBe(404) // not theirs
    await as('chi'); expect((await t.client.get(`${B}/conversations/${g.id}/reminders/`)).status).toBe(404)
    expect(await t.run(() => fire_chat_reminders())).toBe(0)
    clock += 3_600_000; expect(await t.run(() => fire_chat_reminders())).toBe(1); expect(await t.run(() => fire_chat_reminders())).toBe(0)
    await as('binh'); expect((await thread(g.id)).at(-1)).toMatchObject({ text: '⏰ Nhắc hẹn: Họp giao ban', mine: false })
    expect((await list()).find(x => x.id === g.id).unread).toBe(1); expect((await t.client.get(`${B}/conversations/${g.id}/reminders/`)).json).toEqual([])
    await as('anna'); const two = await ok(`conversations/${g.id}/reminders/`, { text: 'Bỏ', at: new Date(clock + 60_000).toISOString() }); expect(await ok(`conversations/${g.id}/reminders/`, { remove: two[0].id })).toEqual([])
  })

  it('takes sound and video by what the file is, and hands them out in parts', async () => {
    await as('anna'); const d = await open(['STF02'])
    const send = async (files: { name: string; data: Buffer; type: string }[]) => { const m = multipart({}, files); const r = await t.client.post(`${B}/conversations/${d.id}/messages/`, m.body, m.headers); expect(r.status, r.text).toBe(200); return r.json }
    const sent = await send([{ name: 'tin-thoai.webm', data: WEBM, type: 'audio/webm;codecs=opus' }, { name: 'clip.webm', data: WEBM, type: 'video/webm' }, { name: 'gia.webm', data: Buffer.from('<html><script>alert(1)</script></html>'), type: 'audio/webm' }])
    expect(sent.files.map((f: any) => f.kind)).toEqual(['audio', 'video', 'file']) // a page dressed as sound stays a download
    const whole = await t.client.get(sent.files[0].url); expect(whole.status).toBe(200); expect(whole.headers['accept-ranges']).toBe('bytes'); expect(whole.headers['content-type']).toBe('audio/webm')
    const part = await t.client.get(sent.files[0].url, { range: 'bytes=4-13' })
    expect(part.status).toBe(206); expect(part.headers['content-range']).toBe(`bytes 4-13/${WEBM.length}`); expect(part.headers['content-length']).toBe('10')
    expect((await t.client.get(sent.files[0].url, { range: `bytes=${WEBM.length}-` })).status).toBe(416)
    await as('chi'); expect((await t.client.get(sent.files[0].url, { range: 'bytes=0-1' })).status).toBe(404)
  })

  it('says who is off or working from home today, from the approved requests only', async () => {
    await as('anna'); const b = await open(['STF02']), c = await open(['STF03'])
    const leave = (who: string, status: string, from: string, to: string) => t.db.query(
      `INSERT INTO leave_domain_leaverequest (created_at, updated_at, uuid, start_date, end_date, reason, status, review_note, version, requester_id, end_period, start_period, kind)
       VALUES (now(), now(), gen_random_uuid(), $2, $3, 'việc riêng', $4, '', 0, $1, 'pm', 'am', 'leave')`, [emp[who], from, to, status])
    await leave('binh', 'approved', '2026-12-25', '2026-12-27'); await leave('chi', 'pending', '2026-12-26', '2026-12-26')
    const peers = async () => Object.fromEntries((await list()).filter(x => x.peer).map(x => [x.peer.code, x.peer.away]))
    expect(await peers()).toEqual({ STF02: 'leave', STF03: '' }) // a request still waiting says nothing
    await t.db.query(`INSERT INTO leave_domain_remotegrant (uuid, employee_id, date, granted_by_id) VALUES (gen_random_uuid(), $1, '2026-12-26', $2)`, [emp.chi, emp.anna])
    expect(await peers()).toEqual({ STF02: 'leave', STF03: 'remote' })
    clock += 2 * 86_400_000; expect(await peers()).toEqual({ STF02: '', STF03: '' }) // another day
    expect(JSON.stringify(await list())).not.toContain('việc riêng'); void b; void c
  })

  it('erp-chat-more.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-list.sql'), sql('erp-chat-more.sql'), sql('erp-chat-more.sql')])
    await db.query(`INSERT INTO chat_domain_conversation (uuid, kind) VALUES ('11111111-1111-4111-8111-111111111111', 'cloud')`)
    await expect(db.query(`INSERT INTO chat_domain_conversation (uuid, kind) VALUES ('22222222-2222-4222-8222-222222222222', 'khac')`)).rejects.toThrow()
  })
})
