import { expect, test, type Page, type Route } from '@playwright/test'

// Tin nhắn, đợt 2 (ADR 20261226-tin-nhan-dot-2): a conversation on top, labels, saved messages, Cloud của tôi,
// ready-made answers, polls, reminders, sound and video. The server is a small in-memory copy of its contract.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
type Poll = { question: string; multiple: boolean; closed: boolean; options: string[]; votes: Record<string, number[]> }
type Msg = { id: number; from: string; text: string; poll?: Poll; files?: { name: string; kind: string }[]; saved?: boolean }
const names: Record<string, string> = { DEMO001: 'Demo Một', DEMO002: 'Demo Hai', DEMO003: 'Demo Ba' }

async function open(page: Page) {
  let n = 0, clock = 0
  const asked: { path: string; body: any }[] = []
  const quick: { id: number; shortcut: string; text: string }[] = [{ id: 1, shortcut: 'chao', text: 'Dạ em chào anh chị ạ' }]
  const reminders: { id: number; text: string; at: string; by: string; mine: boolean }[] = []
  const mk = (id: string, kind: string, name: string, peer: object | null, msgs: Msg[]) => ({ id, kind, name, peer, msgs, top: false, label: '' })
  const convs = [
    mk('11111111-1111-4111-8111-111111111111', 'group', 'Nhóm Demo', null, [{ id: ++n, from: 'DEMO002', text: 'Wifi: mre-guest' }, { id: ++n, from: 'DEMO003', text: 'Nghe thử', files: [{ name: 'tin-thoai.webm', kind: 'audio' }, { name: 'clip.mp4', kind: 'video' }] }]),
    mk('22222222-2222-4222-8222-222222222222', 'direct', 'Demo Hai', { code: 'DEMO002', name: 'Demo Hai', title: 'Leader', working: true, online: false, last_seen: null, away: 'leave' }, [{ id: ++n, from: 'DEMO002', text: 'Chào em' }]),
    mk('33333333-3333-4333-8333-333333333333', 'direct', 'Demo Ba', { code: 'DEMO003', name: 'Demo Ba', title: 'Tester', working: true, online: false, last_seen: null }, [{ id: ++n, from: 'DEMO003', text: 'Mới nhất' }]),
    mk('44444444-4444-4444-8444-444444444444', 'cloud', 'Cloud của tôi', null, []),
  ]
  const at = (id: number) => new Date(Date.UTC(2026, 11, 26, 2, 0, id)).toISOString()
  const pollOut = (p: Poll, from: string) => ({ question: p.question, multiple: p.multiple, closed: p.closed, voters: Object.values(p.votes).filter(v => v.length).length, can_close: from === 'DEMO001' && !p.closed,
    options: p.options.map((text, i) => { const who = Object.keys(p.votes).filter(k => p.votes[k].includes(i)); return { text, count: who.length, mine: who.includes('DEMO001'), names: who.map(k => names[k]) } }) })
  const out = (m: Msg) => ({ id: m.id, sender: { code: m.from, name: names[m.from] }, mine: m.from === 'DEMO001', text: m.text, at: at(m.id), edited: false, recalled: false, can_recall: m.from === 'DEMO001', system: false, mentions: [], sticker: '', forwarded: false, reactions: [], reply_to: null, link: null, pinned: false,
    files: (m.files ?? []).map(f => ({ ...f, size: 2048, expired: false, url: `/api/v1/chat/attachments/${f.name}/` })), saved: !!m.saved, poll: m.poll ? pollOut(m.poll, m.from) : null })
  const row = (c: typeof convs[0]) => { const last = c.msgs.at(-1)
    return { id: c.id, kind: c.kind, name: c.name, peer: c.peer, members_count: c.kind === 'cloud' ? 1 : c.kind === 'direct' ? 2 : 3, muted: false, unread: 0, mentioned: false, hidden: false, team_name: '', role: 'member', can_manage: false, can_edit: true, can_invite: c.kind === 'group', can_nick: c.kind !== 'cloud', can_style: true, can_leave: c.kind === 'group', can_tag_all: c.kind === 'group', logo: '', color: '', wallpaper: '', font: '',
      stamp: String(clock), last: last ? { text: last.text, at: at(last.id), sender: names[last.from].split(' ').at(-1), mine: last.from === 'DEMO001' } : null, typing: [], can_pin: true, online: 0, pins: [], top: c.top, label: c.label } }
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), path = new URL(req.url()).pathname, post = req.method() === 'POST', json = (body: unknown, status = 200) => route.fulfill({ json: body, status }), body = post && (req.headers()['content-type'] ?? '').includes('json') ? req.postDataJSON() : null
    if (post) asked.push({ path: path.replace('/api/v1/chat/', '').replace('/api/v1/', ''), body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true, profile_ready: true })
    if (path.endsWith('/chat/quick/')) { if (post) { if (body.remove) quick.splice(quick.findIndex(q => q.id === body.id), 1); else if (body.id) Object.assign(quick.find(q => q.id === body.id)!, { shortcut: body.shortcut, text: body.text }); else quick.push({ id: quick.length + 10, shortcut: body.shortcut, text: body.text }) } return json([...quick].sort((a, b) => a.shortcut.localeCompare(b.shortcut))) }
    if (path.endsWith('/chat/saved/')) return json({ items: convs.flatMap(c => c.msgs.filter(m => m.saved).map(m => ({ conversation: c.id, id: m.id, name: names[m.from].split(' ').at(-1), text: m.text, at: at(m.id) }))) })
    if (path.endsWith('/chat/conversations/')) return json(convs.map(row).sort((a, b) => (b.last?.at ?? '').localeCompare(a.last?.at ?? '')))
    if (path.includes('/chat/attachments/')) return route.fulfill({ status: 200, contentType: path.includes('mp4') ? 'video/mp4' : 'audio/webm', body: Buffer.alloc(64) })
    const m = /chat\/conversations\/([\w-]+)\/(.*)$/.exec(path), c = m && convs.find(x => x.id === m[1])
    if (c && m) {
      const on = /^messages\/(\d+)\/(save|vote|poll\/close)\/$/.exec(m[2]), x = on && c.msgs.find(y => y.id === +on[1])
      if (on && x) { if (on[2] === 'save') x.saved = body.saved; else if (on[2] === 'vote') x.poll!.votes.DEMO001 = body.options; else x.poll!.closed = true; clock++; return json(out(x)) }
      if (m[2] === 'top/') { c.top = body.top; return json({ ok: true }) }
      if (m[2] === 'label/') { c.label = body.label; return json({ ok: true }) }
      if (m[2] === 'polls/') { const made: Msg = { id: ++n, from: 'DEMO001', text: `Bình chọn: ${body.question}`, poll: { question: body.question, multiple: body.multiple, closed: false, options: body.options, votes: { DEMO002: [0] } } }; c.msgs.push(made); clock++; return json(out(made)) }
      if (m[2] === 'reminders/') { if (post) { if (body.remove) reminders.splice(reminders.findIndex(r => r.id === body.remove), 1); else reminders.push({ id: reminders.length + 1, text: body.text, at: body.at, by: 'Bạn', mine: true }) } return json(reminders) }
      if (m[2] === 'typing/' || m[2] === 'read/') return json({ ok: true })
      if (m[2] === 'messages/' && post) { const made: Msg = { id: ++n, from: 'DEMO001', text: body?.text ?? '' }; c.msgs.push(made); clock++; return json(out(made)) }
      if (m[2] === 'messages/') return json({ has_more: false, messages: c.msgs.map(out), seen: [] })
    }
    if (path.endsWith('/taskboard/tasks/') && post) return json({ uuid: 't1', title: body.title })
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Tin nhắn', exact: true }).click()
  const side = page.getByRole('complementary', { name: 'Cuộc trò chuyện' })
  return { convs, asked, side, go: async (name: string) => { await side.getByRole('button', { name: name === 'Nhóm Demo' ? /^Nhóm/ : /^Cá nhân/ }).click(); await side.getByRole('button', { name: new RegExp(`^(?!Tùy chọn|Tới tin).*${name}`) }).click() } }
}

test('a conversation kept on top, a label on it, and Cloud của tôi under Cá nhân', async ({ page }) => {
  const server = await open(page), rows = server.side.locator('ul[data-chat-list] > li')
  await expect(rows).toHaveText([/Demo Ba/, /Demo Hai/, /Cloud của tôi/])
  await server.side.getByRole('button', { name: 'Tùy chọn với Demo Hai' }).click(); await page.getByRole('menuitem', { name: 'Ghim lên đầu' }).click()
  await expect(rows.first()).toContainText('Demo Hai'); await expect(rows.first().getByLabel('Đã ghim lên đầu')).toBeVisible()
  await server.side.getByRole('button', { name: 'Tùy chọn với Demo Ba' }).click(); await page.getByRole('menuitemradio', { name: 'Nhãn Khách hàng' }).click()
  await expect(rows.filter({ hasText: 'Demo Ba' })).toContainText('Khách hàng')
  const byLabel = page.getByRole('group', { name: 'Lọc theo nhãn' }).getByRole('button', { name: 'Khách hàng' })
  await byLabel.click(); await expect(rows).toHaveText([/Demo Ba/]); await byLabel.click(); await expect(rows).toHaveCount(3)
  await server.go('Cloud của tôi'); await expect(page.locator('header small')).toHaveText('Chỉ mình bạn thấy')
  await page.getByLabel('Soạn tin nhắn').fill('Số tài khoản công ty'); await page.getByLabel('Soạn tin nhắn').press('Enter')
  await expect(page.getByRole('log').getByText('Số tài khoản công ty')).toBeVisible()
})

test('saving a message and finding it again in Tin đã lưu', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Nhóm Demo'); const row = log.locator('div.group', { hasText: 'Wifi: mre-guest' }).first()
  await row.hover(); await row.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click(); await page.getByRole('menuitem', { name: 'Lưu tin' }).click()
  await expect(row.getByTitle('Đã lưu')).toBeVisible()
  await server.go('Demo Ba'); await expect(log.getByText('Mới nhất')).toBeVisible()
  await server.side.getByRole('button', { name: 'Tin đã lưu' }).click()
  await page.getByRole('button', { name: 'Tới tin đã lưu của Hai trong Nhóm Demo' }).click()
  await expect(page.locator('header b')).toHaveText('Nhóm Demo'); await expect(log.getByText('Wifi: mre-guest')).toBeInViewport()
})

test('a poll: made from the + menu, chosen, changed, closed by who asked', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Nhóm Demo')
  await page.getByRole('button', { name: /^Thêm: bình chọn/ }).click(); await page.getByRole('menuitem', { name: 'Bình chọn' }).click()
  const d = page.getByRole('dialog'); await d.getByLabel('Câu hỏi').fill('Trưa ăn gì?')
  await expect(d.getByRole('button', { name: 'Gửi bình chọn' })).toBeDisabled()
  await d.getByRole('textbox', { name: 'Lựa chọn 1' }).fill('Phở'); await d.getByRole('textbox', { name: 'Lựa chọn 2' }).fill('Cơm'); await d.getByRole('button', { name: 'Thêm lựa chọn' }).click(); await d.getByRole('textbox', { name: 'Lựa chọn 3' }).fill('Bún')
  await d.getByRole('button', { name: 'Gửi bình chọn' }).click()
  const poll = log.getByRole('group', { name: 'Bình chọn: Trưa ăn gì?' })
  await expect(poll).toContainText('Chọn một · 1 người đã chọn')
  await poll.getByRole('radio', { name: /Cơm/ }).click(); await expect(poll.getByRole('radio', { name: /Cơm/ })).toBeChecked(); await expect(poll).toContainText('2 người đã chọn')
  await poll.getByRole('radio', { name: /Phở/ }).click(); await expect(poll.getByRole('radio', { name: /Phở/ })).toContainText('2'); await expect(poll.getByRole('radio', { name: /Cơm/ })).not.toBeChecked()
  await poll.getByRole('button', { name: 'Khóa bình chọn' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Khóa' }).click()
  await expect(poll).toContainText('Đã khóa'); await expect(poll.getByRole('radio', { name: /Bún/ })).toBeDisabled()
})

test('a reminder set for later, and a ready-made answer typed with /', async ({ page }) => {
  const server = await open(page)
  await server.go('Demo Hai')
  await page.getByRole('button', { name: /^Thêm: bình chọn/ }).click(); await page.getByRole('menuitem', { name: 'Nhắc hẹn' }).click()
  let d = page.getByRole('dialog'); await d.getByLabel('Nội dung nhắc').fill('Gọi lại khách'); await d.getByRole('button', { name: 'Đặt' }).click()
  await expect(d.getByRole('listitem')).toContainText('Gọi lại khách'); expect(new Date(server.asked.at(-1)!.body.at).getTime()).toBeGreaterThan(Date.now())
  await d.getByRole('button', { name: 'Bỏ nhắc Gọi lại khách' }).click(); await expect(d).toContainText('Chưa có nhắc hẹn nào đang chờ'); await page.keyboard.press('Escape')
  // "/" offers what was written before; Enter puts it in the box, a second Enter sends it.
  const box = page.getByLabel('Soạn tin nhắn'); await box.fill('/ch')
  await expect(page.getByRole('listbox', { name: 'Tin nhắn nhanh' }).getByRole('option')).toHaveText(['/chaoDạ em chào anh chị ạ'])
  await box.press('Enter'); await expect(box).toHaveValue('Dạ em chào anh chị ạ'); await box.press('Enter')
  await expect(page.getByRole('log').getByText('Dạ em chào anh chị ạ')).toBeVisible()
  await page.getByRole('button', { name: /^Thêm: bình chọn/ }).click(); await page.getByRole('menuitem', { name: 'Tin nhắn nhanh' }).click()
  d = page.getByRole('dialog'); await d.getByRole('button', { name: 'Thêm' }).click(); await d.getByLabel('Từ gõ tắt').fill('stk'); await d.getByLabel('Nội dung').fill('STK 123 tại VCB'); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect(d.getByRole('listitem')).toHaveCount(2); await d.getByRole('button', { name: 'Xóa /chao' }).click(); await expect(d.getByRole('listitem')).toHaveText([/\/stk/])
})

test('a voice message and a video play in place; the microphone stands where Gửi is while the box is empty', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await server.go('Nhóm Demo')
  await expect(log.getByRole('button', { name: 'Nghe tin thoại' })).toBeVisible(); await expect(log.getByLabel('Video clip.mp4')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ghi tin thoại' })).toBeVisible()
  await page.getByLabel('Soạn tin nhắn').fill('a'); await expect(page.getByRole('button', { name: 'Gửi', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Ghi tin thoại' })).toHaveCount(0)
})

test('today\'s state from Nghỉ phép, and a message made into a Task', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log')
  await expect(server.side.locator('ul[data-chat-list] > li').filter({ hasText: 'Demo Hai' })).toContainText('Nghỉ')
  await server.go('Demo Hai'); await expect(page.locator('header small')).toHaveText('Leader · Nghỉ hôm nay')
  const row = log.locator('div.group', { hasText: 'Chào em' }).first(); await row.hover(); await row.getByRole('button', { name: 'Tùy chọn tin nhắn' }).click(); await page.getByRole('menuitem', { name: 'Tạo Task' }).click()
  const d = page.getByRole('dialog'); await expect(d.getByLabel('Tên Task')).toHaveValue('Chào em'); await d.getByLabel('Tên Task').fill('Trả lời chị Hai'); await d.getByLabel('Hạn').fill('2026-12-31'); await d.getByRole('button', { name: 'Tạo Task' }).click()
  await expect(log.getByText('📋 Đã tạo Task: Trả lời chị Hai')).toBeVisible()
  const made = server.asked.find(x => x.path === 'taskboard/tasks/')!.body
  expect(made).toMatchObject({ title: 'Trả lời chị Hai', due_date: '2026-12-31', priority: 'normal' }); expect(made.description).toContain('Chào em')
})
