import { expect, test, type Page, type Route } from '@playwright/test'

// Tin nhắn, đợt 1 (ADR 20261226-tin-nhan-dot-1): who has read, who is in the app, who is writing, pinned messages,
// finding words and link cards. The server is played here by a small in-memory copy of its contract.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
type Msg = { id: number; from: string; text: string; link?: object }
const names: Record<string, string> = { DEMO001: 'Demo Một', DEMO002: 'Demo Hai', DEMO003: 'Demo Ba' }
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase()

async function open(page: Page) {
  let n = 0, clock = 0
  const asked: string[] = []
  const convs = [
    { id: '11111111-1111-4111-8111-111111111111', kind: 'group', name: 'Nhóm Demo', peer: null as null | object, typing: [] as string[], pins: [] as number[], upto: {} as Record<string, number>,
      msgs: [{ id: ++n, from: 'DEMO002', text: 'Quy định: báo cáo gửi trước 18 giờ' }, ...Array.from({ length: 30 }, (_, i) => ({ id: ++n, from: i % 2 ? 'DEMO003' : 'DEMO002', text: `Dòng ${i + 1}` })), { id: ++n, from: 'DEMO003', text: 'Mai nộp báo cáo tuần nhé' }] as Msg[] },
    { id: '22222222-2222-4222-8222-222222222222', kind: 'direct', name: 'Demo Hai', peer: { code: 'DEMO002', name: 'Demo Hai', title: 'Leader', working: true, online: true, last_seen: null }, typing: [] as string[], pins: [] as number[], upto: {} as Record<string, number>,
      msgs: [{ id: ++n, from: 'DEMO002', text: 'Xem kế hoạch: https://docs.example/ke-hoach', link: { url: 'https://docs.example/ke-hoach', title: 'Kế hoạch Tết', site: 'docs.example', image: '', description: 'Ngân sách từng tuần' } }, { id: ++n, from: 'DEMO001', text: 'Em xem rồi ạ' }] as Msg[] },
    { id: '33333333-3333-4333-8333-333333333333', kind: 'direct', name: 'Demo Ba', peer: { code: 'DEMO003', name: 'Demo Ba', title: 'Tester', working: true, online: false, last_seen: new Date(Date.now() - 12 * 60000).toISOString() }, typing: [] as string[], pins: [] as number[], upto: {} as Record<string, number>,
      msgs: [{ id: ++n, from: 'DEMO001', text: 'Gửi tôi file nhé' }] as Msg[] },
  ]
  convs[0].upto = { DEMO002: convs[0].msgs.at(-1)!.id, DEMO003: convs[0].msgs.at(-1)!.id }; convs[1].upto = { DEMO002: convs[1].msgs.at(-1)!.id }
  const at = (id: number) => new Date(Date.UTC(2026, 11, 26, 2, 0, id)).toISOString()
  const out = (c: typeof convs[0], m: Msg) => ({ id: m.id, sender: { code: m.from, name: names[m.from] }, mine: m.from === 'DEMO001', text: m.text, at: at(m.id), edited: false, recalled: false, can_recall: m.from === 'DEMO001', system: false, mentions: [], sticker: '', forwarded: false, reactions: [], reply_to: null, files: [], link: m.link ?? null, pinned: c.pins.includes(m.id) })
  const row = (c: typeof convs[0]) => { const last = c.msgs.at(-1)!
    return { id: c.id, kind: c.kind, name: c.name, peer: c.peer, members_count: c.kind === 'direct' ? 2 : 3, muted: false, unread: 0, mentioned: false, hidden: false, team_name: '', role: 'member', can_manage: false, can_edit: true, can_invite: true, can_nick: true, can_style: true, can_leave: true, can_tag_all: c.kind !== 'direct', logo: '', color: '', wallpaper: '', font: '',
      stamp: String(clock), last: { text: last.text, at: at(last.id), sender: names[last.from].split(' ').at(-1), mine: last.from === 'DEMO001' }, typing: c.typing.map(code => ({ code, name: names[code] })), can_pin: true, online: c.kind === 'direct' ? 0 : 1,
      pins: c.pins.map(id => c.msgs.find(m => m.id === id)!).map(m => ({ id: m.id, name: names[m.from], text: m.text })) } }
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, post = req.method() === 'POST', json = (body: unknown, status = 200) => route.fulfill({ json: body, status })
    asked.push(`${req.method()} ${path.replace('/api/v1/chat/', '')}`)
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true, profile_ready: true })
    const find = (only?: string) => { const want = fold(url.searchParams.get('q') ?? ''); return json({ items: convs.filter(c => !only || c.id === only).flatMap(c => c.msgs.filter(m => fold(m.text).includes(want)).map(m => ({ conversation: c.id, id: m.id, name: names[m.from].split(' ').at(-1), text: m.text, at: at(m.id) }))).sort((a, b) => b.id - a.id) }) }
    if (path.endsWith('/chat/find/')) return find()
    if (path.endsWith('/chat/conversations/')) return json(convs.map(row).sort((a, b) => b.last.at.localeCompare(a.last.at)))
    const m = /chat\/conversations\/([\w-]+)\/(.*)$/.exec(path), c = m && convs.find(x => x.id === m[1])
    if (c && m) {
      if (m[2] === 'find/') return find(c.id)
      if (m[2] === 'typing/' || m[2] === 'read/') return json({ ok: true })
      if (m[2] === 'members/') return json(Object.entries(names).map(([code, name]) => ({ code, name, title: '', role: 'member', nick: '' })))
      const pin = /^messages\/(\d+)\/pin\/$/.exec(m[2])
      if (pin) { const id = +pin[1], on = req.postDataJSON().pinned; if (on && c.pins.length >= 3) return json({ detail: 'Mỗi cuộc trò chuyện ghim tối đa 3 tin. Hãy bỏ ghim một tin trước.' }, 400); c.pins = on ? [id, ...c.pins] : c.pins.filter(x => x !== id); clock++; return json(out(c, c.msgs.find(x => x.id === id)!)) }
      if (m[2] === 'messages/' && post) { const x: Msg = { id: ++n, from: 'DEMO001', text: req.postDataJSON().text }; c.msgs.push(x); clock++; return json(out(c, x)) }
      if (m[2] === 'messages/') return json({ has_more: false, messages: c.msgs.map(x => out(c, x)), seen: Object.entries(c.upto).map(([code, upto]) => ({ code, name: names[code], upto })) })
    }
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    if (path.endsWith('/notifications/')) return json({ count: 0, next: null, previous: null, results: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Tin nhắn', exact: true }).click()
  const side = page.getByRole('complementary', { name: 'Cuộc trò chuyện' })
  return { convs, asked, side, change: () => { clock++ }, go: async (name: string) => { await side.getByRole('button', { name: name.startsWith('Demo') ? /^Cá nhân/ : /^Nhóm/ }).click(); await side.getByRole('button', { name: new RegExp(`^(?!Tùy chọn|Tới tin).*${name}`) }).click() } }
}

test('who has read, who has only been sent to, and who is in the app', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Demo Hai')
  await expect(page.locator('header small')).toHaveText('Leader · Đang hoạt động')
  await expect(log.getByLabel('Đã xem: Demo Hai')).toBeVisible()
  await expect(log.getByRole('link', { name: 'Kế hoạch Tết' })).toHaveAttribute('href', 'https://docs.example/ke-hoach') // the card of the link
  await expect(log.getByRole('link', { name: 'https://docs.example/ke-hoach', exact: true })).toHaveAttribute('target', '_blank') // and the link itself can be pressed
  await page.getByLabel('Soạn tin nhắn').fill('Chị ơi'); await page.getByLabel('Soạn tin nhắn').press('Enter')
  await expect(log.getByText(/· Đã gửi$/)).toBeVisible() // not read yet
  expect(server.asked.some(x => x.startsWith('POST') && x.endsWith('/typing/'))).toBe(true)
  server.convs[1].upto.DEMO002 = server.convs[1].msgs.at(-1)!.id; server.change()
  await expect(log.getByText(/· Đã gửi$/)).toHaveCount(0); await expect(log.getByLabel('Đã xem: Demo Hai')).toBeVisible()
  await server.go('Demo Ba')
  await expect(page.locator('header small')).toHaveText('Tester · Hoạt động 12 phút trước')
  await expect(log.getByText(/· Đã gửi$/)).toBeVisible()
  await server.go('Nhóm Demo')
  await expect(page.locator('header small')).toHaveText('3 thành viên · 1 đang hoạt động')
  await log.getByLabel('Đã xem: Demo Hai, Demo Ba').click()
  await expect(page.getByRole('menu', { name: 'Đã xem' })).toContainText('Demo Ba')
})

test('someone writing shows in the list and under the messages, then goes', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Demo Hai'); await expect(log.getByText('Em xem rồi ạ')).toBeVisible()
  server.convs[1].typing = ['DEMO002']
  await expect(log.getByRole('status', { name: 'Hai đang gõ' })).toBeVisible()
  await expect(server.side.getByText('Đang gõ…')).toBeVisible()
  server.convs[1].typing = []
  await expect(log.getByRole('status')).toHaveCount(0); await expect(server.side.getByText('Đang gõ…')).toHaveCount(0)
})

test('pinning: on top for the conversation, a press goes to the message, three at most', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log'), bar = page.getByRole('group', { name: 'Tin đã ghim' })
  await server.go('Nhóm Demo'); await expect(log.getByText('Mai nộp báo cáo tuần nhé')).toBeVisible(); await expect(bar).toHaveCount(0)
  const pin = async (text: string) => { const row = log.locator('div.group', { hasText: text }).first(); await row.scrollIntoViewIfNeeded(); await row.hover(); await row.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click(); await page.getByRole('menuitem', { name: 'Ghim', exact: true }).click() }
  await pin('Quy định: báo cáo gửi trước 18 giờ')
  await expect(bar).toContainText('Demo Hai Quy định: báo cáo gửi trước 18 giờ')
  await pin('Dòng 30'); await pin('Dòng 29')
  await expect(bar.getByRole('button', { name: 'Xem 3 tin ghim' })).toBeVisible()
  await pin('Dòng 28'); await expect(page.getByText('ghim tối đa 3 tin')).toBeVisible()
  await bar.getByRole('button', { name: 'Xem 3 tin ghim' }).click()
  await bar.getByTitle('Tới tin đã ghim').last().click() // the oldest pin, far up
  await expect(log.getByText('Quy định: báo cáo gửi trước 18 giờ')).toBeInViewport()
  await bar.getByRole('button', { name: 'Bỏ ghim tin của Demo Hai' }).last().click()
  await expect(bar.getByTitle('Tới tin đã ghim')).toHaveCount(2)
})

test('finding words: in the open conversation and in all of them, marks aside', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Nhóm Demo'); await expect(log.getByText('Mai nộp báo cáo tuần nhé')).toBeVisible()
  await page.getByRole('button', { name: 'Tìm trong cuộc trò chuyện' }).click()
  const bar = page.getByRole('search'); await bar.getByRole('textbox').fill('bao cao')
  await expect(bar.getByText('1/2')).toBeVisible(); await expect(log.locator('mark').filter({ hasText: 'báo cáo' })).toHaveCount(2)
  await bar.getByRole('textbox').press('Enter'); await expect(bar.getByText('2/2')).toBeVisible()
  await expect(log.getByText('Quy định: báo cáo gửi trước 18 giờ')).toBeInViewport()
  await bar.getByRole('textbox').fill('không có đâu'); await expect(bar.getByText('Không thấy')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(bar).toHaveCount(0); await expect(log.locator('mark')).toHaveCount(0)
  // The box above the list finds the message in another conversation and opens it there.
  await server.side.getByLabel('Tìm cuộc trò chuyện').fill('ke hoach')
  await server.side.getByRole('button', { name: 'Tới tin của Hai trong Demo Hai' }).click()
  await expect(page.locator('header b')).toHaveText('Demo Hai'); await expect(log.getByText('Xem kế hoạch:')).toBeVisible()
})
