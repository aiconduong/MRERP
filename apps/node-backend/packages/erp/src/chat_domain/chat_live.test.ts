// Tin nhắn, đợt 1: who has read, who is in the app, who is writing, pinned messages, finding words, link cards and the
// held connection. Every one of them answers only to people who may read the conversation.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pgliteDb } from '@mrerp/core'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { register as registerAuth } from '../mock_identity/urls.js'
import { register } from './urls.js'
import { AROUND_BEFORE, MAX_PINS, ONLINE_MS, cards_read, fold } from './views.js'
import { card_of, cards, first_link, is_public, read_card } from './link_card.js'
import { TYPING_MS, forget_typing, hang_up, listen, ring } from './live.js'

const B = '/api/v1/chat'

describe('chat_domain, đợt 1', () => {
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
  const thread = async (id: string, query = '') => { const r = await t.client.get(`${B}/conversations/${id}/messages/${query}`); expect(r.status, r.text).toBe(200); return r.json }
  const post = (path: string, body: unknown = {}) => t.client.post(`${B}/${path}`, body)
  const found = async (q: string, id?: string) => { const r = await t.client.get(`${B}/${id ? `conversations/${id}/` : ''}find/?q=${encodeURIComponent(q)}`); expect(r.status, r.text).toBe(200); return (r.json.items as any[]).map(x => x.text) }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'mrerp-chat-live-'))
    t = await erpTestApp([register, app => registerAuth(app)], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    clock = Date.UTC(2026, 11, 26, 3, 0, 0); t.rt.now = () => new Date(clock)
    team.a = await makeTeam(t.db, { code: 'TEAM_A', name: 'Team A' }); team.b = await makeTeam(t.db, { code: 'TEAM_B', name: 'Team B' })
    await make('ceo', 'CEO01', { rank: 'ceo', groups: ['People CEO'] })
    await make('anna', 'STF01', { teamId: team.a }); await make('binh', 'STF02', { teamId: team.a }); await make('chi', 'STF03', { teamId: team.b })
  })
  afterEach(() => { hang_up(); forget_typing(); cards.read = null; rmSync(media, { recursive: true, force: true }) })

  it('shows how far the other has read, and tells the sender\'s screen to look again', async () => {
    await as('anna'); const c = await open(['STF02']); const first = await say(c.id, 'Một'); const second = await say(c.id, 'Hai')
    expect((await thread(c.id)).seen).toEqual([])
    const before = (await list()).find(x => x.id === c.id).stamp
    await as('binh'); await list(); expect((await post(`conversations/${c.id}/read/`)).status).toBe(200)
    expect((await thread(c.id)).seen).toEqual([{ code: 'STF01', name: 'anna', upto: second.id }]) // the sender has read their own
    await as('anna')
    expect((await list()).find(x => x.id === c.id).stamp).not.toBe(before)
    expect((await thread(c.id)).seen).toEqual([{ code: 'STF02', name: 'binh', upto: second.id }])
    expect(first.id).toBeLessThan(second.id)
    await as('chi'); expect((await t.client.get(`${B}/conversations/${c.id}/messages/`)).status).toBe(404)
  })

  it('says who is in the app now, and for how long someone has been away', async () => {
    await as('anna'); const c = await open(['STF02']); const g = await open(['STF02', 'STF03'], 'Ba người')
    expect((await list()).find(x => x.id === c.id).peer).toMatchObject({ online: false, last_seen: null })
    await as('binh'); await list()
    await as('anna')
    expect((await list()).find(x => x.id === c.id).peer).toMatchObject({ code: 'STF02', online: true })
    expect((await list()).find(x => x.id === g.id).online).toBe(1) // binh; never me
    clock += ONLINE_MS + 1000
    const later = (await list()).find(x => x.id === c.id).peer
    expect(later.online).toBe(false); expect(typeof later.last_seen).toBe('string')
    expect((await list()).find(x => x.id === g.id).online).toBe(0)
  })

  it('shows who is writing to the others only, until they send or stop', async () => {
    await as('anna'); const c = await open(['STF02'])
    await as('chi'); expect((await post(`conversations/${c.id}/typing/`)).status).toBe(404)
    await as('binh'); expect((await post(`conversations/${c.id}/typing/`)).status).toBe(200)
    expect((await list()).find(x => x.id === c.id).typing).toEqual([])
    await as('anna'); expect((await list()).find(x => x.id === c.id).typing).toEqual([{ code: 'STF02', name: 'binh' }])
    await as('binh'); await say(c.id, 'Xong')
    await as('anna'); expect((await list()).find(x => x.id === c.id).typing).toEqual([])
    expect(TYPING_MS).toBeLessThanOrEqual(10_000)
  })

  it('pins a few messages for everyone in the conversation, and only for them', async () => {
    await as('anna'); const g = await open(['STF02'], 'Nhóm'); const ids: number[] = []
    for (const text of ['Một', 'Hai', 'Ba', 'Bốn']) ids.push((await say(g.id, text)).id)
    for (const id of ids.slice(0, MAX_PINS)) expect((await post(`conversations/${g.id}/messages/${id}/pin/`, { pinned: true })).json.pinned).toBe(true)
    const full = await post(`conversations/${g.id}/messages/${ids[3]}/pin/`, { pinned: true }); expect(full.status).toBe(400); expect(full.text).toContain('tối đa')
    expect((await post(`conversations/${g.id}/messages/${ids[0]}/pin/`, {})).status).toBe(400)
    await as('binh')
    const mine = (await list()).find(x => x.id === g.id)
    expect(mine.can_pin).toBe(true); expect(mine.pins).toEqual([{ id: ids[2], name: 'anna', text: 'Ba' }, { id: ids[1], name: 'anna', text: 'Hai' }, { id: ids[0], name: 'anna', text: 'Một' }])
    expect((await thread(g.id)).messages.filter((m: any) => m.pinned).map((m: any) => m.text)).toEqual(['Một', 'Hai', 'Ba'])
    expect((await post(`conversations/${g.id}/messages/${ids[1]}/pin/`, { pinned: false })).json.pinned).toBe(false) // anyone in it takes a pin off
    await as('anna'); expect((await post(`conversations/${g.id}/messages/${ids[2]}/recall/`)).status).toBe(200) // a recalled message is no longer pinned
    expect((await list()).find(x => x.id === g.id).pins.map((p: any) => p.text)).toEqual(['Một'])
    expect((await post(`conversations/${g.id}/messages/${ids[2]}/pin/`, { pinned: true })).status).toBe(400)
    expect((await post(`conversations/${g.id}/messages/${ids[0]}/hide/`)).status).toBe(200) // removed on my side: not in my pins, still in theirs
    expect((await list()).find(x => x.id === g.id).pins).toEqual([])
    await as('binh'); expect((await list()).find(x => x.id === g.id).pins.map((p: any) => p.name)).toEqual(['anna'])
    await as('chi'); expect((await post(`conversations/${g.id}/messages/${ids[0]}/pin/`, { pinned: true })).status).toBe(404)
  })

  it('lets only who holds the full right pin in the company group', async () => {
    await as('anna'); const all = (await list()).find(x => x.kind === 'company'); const m = await say(all.id, 'Thông báo chung')
    expect(all.can_pin).toBe(false); expect((await post(`conversations/${all.id}/messages/${m.id}/pin/`, { pinned: true })).status).toBe(403)
    await as('ceo'); expect((await list()).find(x => x.kind === 'company').can_pin).toBe(true)
    expect((await post(`conversations/${all.id}/messages/${m.id}/pin/`, { pinned: true })).status).toBe(200)
    await as('anna'); expect((await list()).find(x => x.kind === 'company').pins).toEqual([{ id: m.id, name: 'Bạn', text: 'Thông báo chung' }])
  })

  it('finds words without capitals or marks, only in what this person can read', async () => {
    await as('anna'); const c = await open(['STF02']); const teamA = (await list()).find(x => x.kind === 'team')
    await say(c.id, 'Em gửi BÁO CÁO tuần rồi ạ'); const gone = await say(c.id, 'báo cáo bị thu hồi'); const hidden = await say(c.id, 'báo cáo em tự xóa')
    await say(teamA.id, 'Báo cáo của Team A'); await say(c.id, `${'x'.repeat(300)} đoạn cuối có báo cáo`)
    await post(`conversations/${c.id}/messages/${gone.id}/recall/`); await post(`conversations/${c.id}/messages/${hidden.id}/hide/`)
    expect(await found('bao cao')).toEqual([expect.stringMatching(/^….*đoạn cuối có báo cáo$/), 'Báo cáo của Team A', 'Em gửi BÁO CÁO tuần rồi ạ'])
    expect(await found('BÁO', c.id)).toHaveLength(2)
    expect(await found('b')).toEqual([]); expect(await found('%')).toEqual([]); expect(await found('không có đâu')).toEqual([])
    await as('binh'); expect(await found('bao cao')).toHaveLength(4) // what anna removed on her side is still his to find
    await as('chi'); expect(await found('bao cao')).toEqual([])
    expect((await t.client.get(`${B}/conversations/${c.id}/find/?q=bao`)).status).toBe(404)
    expect((await t.client.get(`${B}/conversations/${teamA.id}/find/?q=bao`)).status).toBe(404)
    t.client.logout(); expect((await t.client.get(`${B}/find/?q=bao`)).status).toBe(403)
    expect(fold('ĐƯỜNG Về Nhà')).toBe('duong ve nha')
  })

  it('jumps to an old message: a little before it, and everything after', async () => {
    await as('anna'); const c = await open(['STF02']); const ids: number[] = []
    for (let i = 1; i <= 90; i++) ids.push((await say(c.id, `Tin ${i}`)).id)
    expect((await thread(c.id)).messages[0].text).toBe('Tin 41')
    const page = await thread(c.id, `?around=${ids[29]}`)
    expect(page.messages[0].text).toBe(`Tin ${30 - AROUND_BEFORE}`); expect(page.messages.at(-1).text).toBe('Tin 90'); expect(page.has_more).toBe(true)
    expect((await thread(c.id, `?around=${ids[4]}`)).has_more).toBe(false)
    await as('chi'); expect((await t.client.get(`${B}/conversations/${c.id}/messages/?around=${ids[29]}`)).status).toBe(404)
  })

  it('adds what a link leads to after the message is out, and drops it with the message', async () => {
    const asked: string[] = []
    let go = () => {}; const gate = new Promise<void>(ok => { go = ok })
    cards.read = async link => { asked.push(link); await gate; return link.includes('khong-co') ? null : { url: link, title: 'Kế hoạch Tết', site: 'docs.example', image: 'https://docs.example/a.png', description: 'Ngân sách' } }
    await as('anna'); const c = await open(['STF02'])
    const sent = await say(c.id, 'Xem nhé: https://docs.example/ke-hoach.'); expect(sent.link).toBeNull() // sending does not wait
    await say(c.id, 'https://docs.example/khong-co'); await say(c.id, 'Không có link')
    go(); await cards_read()
    expect(asked).toEqual(['https://docs.example/ke-hoach', 'https://docs.example/khong-co'])
    await as('binh')
    expect((await thread(c.id)).messages.map((m: any) => m.link?.title ?? null)).toEqual(['Kế hoạch Tết', null, null])
    await as('anna'); await post(`conversations/${c.id}/messages/${sent.id}/recall/`)
    expect((await thread(c.id)).messages[0].link).toBeNull()
    expect((await t.db.query('SELECT 1 FROM chat_domain_link')).rows).toHaveLength(0)
  })

  it('reads a card only from a public web page', async () => {
    for (const inside of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'not-an-address']) expect(is_public(inside), inside).toBe(false)
    for (const out of ['8.8.8.8', '203.0.114.9', '2606:4700::1111', '::ffff:8.8.8.8']) expect(is_public(out), out).toBe(true)
    for (const link of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'https://10.0.0.8/', 'https://example.com:8443/', 'https://user:pw@example.com/', 'ftp://example.com/', 'file:///etc/passwd', 'không phải link']) expect(await read_card(link), link).toBeNull()
    expect(first_link('Xem (https://a.example/x?y=1). Rồi https://b.example')).toBe('https://a.example/x?y=1')
    expect(first_link('không có')).toBeNull()
    expect(card_of('<html><head><title>Tên &amp; trang</title><meta content="Mô tả &quot;ngắn&quot;" name="description"><meta property="og:image" content="/anh.png"><meta property="og:image" content="http://x/y.png"></head></html>', 'https://www.a.example/bai/1'))
      .toEqual({ url: 'https://www.a.example/bai/1', title: 'Tên & trang', site: 'a.example', image: 'https://www.a.example/anh.png', description: 'Mô tả "ngắn"' })
    expect(card_of('<meta property="og:title" content="A"><meta property="og:image" content="http://a.example/khong-https.png">', 'https://a.example/')?.image).toBe('')
    expect(card_of('<title>Không ảnh</title>', 'https://a.example/bai')?.image).toBe('')
    expect(card_of('<p>không có tiêu đề</p>', 'https://a.example/')).toBeNull()
  })

  it('holds a connection for news, for a signed-in person only', async () => {
    t.client.logout(); expect((await t.client.get(`${B}/events/`)).status).toBe(403)
    await as('anna'); const c = await open(['STF02'])
    setTimeout(() => { ring([emp.chi]); ring([emp.anna]) }, 30); setTimeout(hang_up, 80)
    const r = await t.client.get(`${B}/events/`)
    expect(r.status).toBe(200); expect(r.text).toContain('retry: 3000'); expect(r.text.match(/data: 1/g)).toHaveLength(1)
    // A message rings the people of that conversation, and nobody else.
    const heard: Record<string, string> = { binh: '', chi: '' }
    for (const key of ['binh', 'chi']) listen(emp[key]).on('data', piece => { heard[key] += String(piece) })
    await say(c.id, 'Có tin')
    expect(heard.binh).toContain('data: 1'); expect(heard.chi).not.toContain('data: 1')
  })

  it('sends each line at once over a real connection, without waiting for the end', async () => {
    await as('anna'); await t.app.fastify.listen({ host: '127.0.0.1', port: 0 })
    const signed = t.client as unknown as { settings: { sessionCookieName: string }; sessionKey: string }
    const port = (t.app.fastify.server.address() as { port: number }).port, stop = new AbortController()
    try {
      const r = await fetch(`http://127.0.0.1:${port}${B}/events/`, { headers: { host: 'testserver', cookie: `${signed.settings.sessionCookieName}=${signed.sessionKey}` }, signal: stop.signal })
      expect(r.status).toBe(200); expect(r.headers.get('content-type')).toContain('text/event-stream'); expect(r.headers.get('content-encoding')).toBeNull()
      const reader = r.body!.getReader(), next = async () => new TextDecoder().decode((await reader.read()).value)
      expect(await next()).toContain('retry: 3000') // the opening line is out while the connection stays open
      ring([emp.anna]); expect(await next()).toContain('data: 1')
    } finally { stop.abort(); hang_up(); await t.app.fastify.close() }
  })

  it('erp-chat-live.sql can be run again', async () => {
    const sql = (f: string) => readFileSync(fileURLToPath(new URL('../../../../schema/' + f, import.meta.url)), 'utf8')
    const db = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-chat.sql'), sql('erp-chat-live.sql'), sql('erp-chat-live.sql')])
    expect((await db.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('chat_domain_presence', 'chat_domain_pin', 'chat_domain_link')")).rows[0].n).toBe(3)
  })
})
