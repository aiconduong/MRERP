import { expect, test, type Page, type Route } from '@playwright/test'

// ADR-0194, ADR-0196: Tin nhắn. The server is played here by a small in-memory copy of its contract.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
type Msg = { id: number; from: string; text: string; reply?: number; files?: { name: string; kind: string }[]; recalled?: boolean; sticker?: string; forwarded?: boolean; felt?: Record<string, string>; hidden?: boolean }
const names: Record<string, string> = { DEMO001: 'Demo Một', DEMO002: 'Demo Hai', DEMO003: 'Demo Ba' }

async function open(page: Page, o: { working?: boolean } = {}) {
  let n = 0, clock = 0
  const sent: { url: string; type: string }[] = []
  const convs = [
    { id: '11111111-1111-4111-8111-111111111111', kind: 'team', name: 'Team Demo', peer: null as null | object, members: 3, read: 0, muted: false, stamp: 0, msgs: [{ id: ++n, from: 'DEMO002', text: 'Họp 14h nhé' }, { id: ++n, from: 'DEMO003', text: 'Ok anh' }] as Msg[] },
    { id: '22222222-2222-4222-8222-222222222222', kind: 'direct', name: 'Demo Hai', peer: { code: 'DEMO002', name: 'Demo Hai', title: 'Leader', working: o.working ?? true }, members: 2, read: 0, muted: false, stamp: 0, msgs: [{ id: ++n, from: 'DEMO002', text: 'Mai em đi làm chứ?' }] as Msg[] },
  ]
  const row = (c: typeof convs[0]) => { const last = c.msgs.filter(m => !m.hidden).at(-1)
    return { id: c.id, kind: c.kind, name: c.name, peer: c.peer, members_count: c.members, muted: c.muted, stamp: String(c.stamp), unread: c.msgs.filter(m => m.id > c.read && m.from !== 'DEMO001' && !m.recalled).length,
      last: last ? { text: last.recalled ? 'Tin nhắn đã thu hồi' : last.sticker ? 'Nhãn dán' : last.text, at: new Date(Date.UTC(2026, 11, 24, 2, last.id)).toISOString(), sender: names[last.from].split(' ').at(-1), mine: last.from === 'DEMO001' } : null } }
  const out = (c: typeof convs[0], m: Msg) => { const r = c.msgs.find(x => x.id === m.reply)
    return { id: m.id, sender: { code: m.from, name: names[m.from] }, mine: m.from === 'DEMO001', text: m.recalled ? '' : m.text, at: new Date(Date.UTC(2026, 11, 24, 2, m.id)).toISOString(), edited: false, recalled: !!m.recalled, can_recall: m.from === 'DEMO001' && !m.recalled, sticker: m.sticker ?? '', forwarded: !!m.forwarded,
      reactions: [...new Set(Object.values(m.felt ?? {}))].map(emoji => { const who = Object.keys(m.felt!).filter(k => m.felt![k] === emoji); return { emoji, count: who.length, mine: who.includes('DEMO001'), names: who.map(k => names[k]) } }),
      reply_to: r ? { id: r.id, name: names[r.from], text: r.text } : null, files: (m.files ?? []).map(f => ({ ...f, size: 2048, expired: false, url: '/api/v1/chat/attachments/x/' })) } }
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), path = new URL(req.url()).pathname, post = req.method() === 'POST', json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true })
    const m = /chat\/conversations\/([\w-]+)\/(messages|read|mute|members)\/(?:(\d+)\/(recall|react|hide|forward)\/)?$/.exec(path), c = m && convs.find(x => x.id === m[1])
    if (c && m) {
      if (m[3]) {
        const x = c.msgs.find(y => y.id === +m[3])!, b = m[4] === 'recall' || m[4] === 'hide' ? {} : req.postDataJSON()
        sent.push({ url: path, type: JSON.stringify(b) })
        if (m[4] === 'hide') { x.hidden = true; return json({ ok: true }) }
        if (m[4] === 'forward') { for (const id of b.to) { const to = convs.find(y => y.id === id)!; to.msgs.push({ id: ++n, from: 'DEMO001', text: x.text, sticker: x.sticker, forwarded: true }); to.read = n; to.stamp = ++clock }; return json({ sent: b.to.length }) }
        if (m[4] === 'react') { x.felt ??= {}; if (x.felt.DEMO001 === b.emoji) delete x.felt.DEMO001; else x.felt.DEMO001 = b.emoji } else x.recalled = true
        c.stamp = ++clock; return json(out(c, x))
      }
      if (m[2] === 'read') { c.read = c.msgs.at(-1)?.id ?? 0; return json({ ok: true }) }
      if (m[2] === 'mute') { c.muted = req.postDataJSON().muted; return json(row(c)) }
      if (m[2] === 'members') return json(Object.entries(names).map(([code, name], i) => ({ code, name, title: '', role: i ? 'member' : 'owner' })))
      if (post) {
        const type = req.headers()['content-type'] ?? '', form = type.startsWith('multipart/'), raw = req.postData() ?? ''
        sent.push({ url: path, type })
        const x: Msg = form ? { id: ++n, from: 'DEMO001', text: /name="text"\r\n\r\n([^\r]*)/.exec(raw)?.[1] ?? '', files: [...raw.matchAll(/filename="([^"]+)"/g)].map(f => ({ name: f[1], kind: 'file' })) }
          : { id: ++n, from: 'DEMO001', text: req.postDataJSON().text ?? '', sticker: req.postDataJSON().sticker, reply: req.postDataJSON().reply_to ?? undefined }
        c.msgs.push(x); c.read = x.id; c.stamp = ++clock
        return json(out(c, x))
      }
      return json({ has_more: false, messages: c.msgs.filter(x => !x.hidden).map(x => out(c, x)) })
    }
    if (path.endsWith('/chat/conversations/')) {
      if (post) { const b = req.postDataJSON(), made = { id: '33333333-3333-4333-8333-333333333333', kind: 'group', name: b.name, peer: null, members: b.member_codes.length + 1, read: 0, muted: false, stamp: ++clock, msgs: [] as Msg[] }; convs.push(made); return json(row(made)) }
      return json(convs.map(row).sort((a, b) => (b.last?.at ?? '9').localeCompare(a.last?.at ?? '9')))
    }
    if (path.endsWith('/chat/people/')) return json([{ code: 'DEMO002', name: 'Demo Hai', title: 'Leader' }, { code: 'DEMO003', name: 'Demo Ba', title: 'Tester' }])
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  if (page.viewportSize()!.width < 1024) await page.getByRole('button', { name: 'Mở menu' }).click() // a phone keeps it under Menu
  await page.getByRole('button', { name: 'Tin nhắn', exact: true }).click()
  return { sent, convs, receive: (index: number, text: string) => { convs[index].msgs.push({ id: ++n, from: 'DEMO002', text }); convs[index].stamp = ++clock } }
}

test('the newest conversation opens, its unread clears, a sent message and its answer appear', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log'), filters = page.getByRole('group', { name: 'Lọc cuộc trò chuyện' })
  await expect(page.locator('header b')).toHaveText('Demo Hai')
  await expect(log.getByText('Mai em đi làm chứ?')).toBeVisible()
  expect(await page.evaluate(() => innerHeight - document.querySelector('section.tw')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0) // the box to write is on screen without scrolling
  await expect(filters.getByRole('button', { name: /Chưa đọc/ })).toHaveText('Chưa đọc1') // Team Demo is still unread, the open one is not
  await page.getByLabel('Soạn tin nhắn').fill('Dạ có anh')
  await page.getByLabel('Soạn tin nhắn').press('Enter')
  await expect(log.getByText('Dạ có anh')).toBeVisible()
  await expect(page.getByLabel('Soạn tin nhắn')).toHaveValue('')
  expect(server.sent.at(-1)!.type).toContain('application/json')
  server.receive(1, 'Tốt, cảm ơn em')
  await expect(log.getByText('Tốt, cảm ơn em')).toBeVisible({ timeout: 8000 }) // arrives without a reload
  await filters.getByRole('button', { name: /Chưa đọc/ }).click()
  await expect(page.getByRole('complementary', { name: 'Cuộc trò chuyện' }).getByRole('listitem')).toHaveCount(1)
})

test('reply, recall, a file, group members and a new group', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log'), box = page.getByLabel('Soạn tin nhắn')
  await page.getByRole('button', { name: /Team Demo/ }).click()
  await expect(page.locator('header small')).toHaveText('3 thành viên')
  await log.getByRole('button', { name: 'Trả lời' }).first().click()
  await box.fill('Em tới ngay'); await box.press('Enter')
  await expect(log.locator('p.truncate', { hasText: 'Họp 14h nhé' })).toBeVisible() // the quoted line
  await log.getByRole('button', { name: 'Tùy chọn tin nhắn' }).last().click()
  await page.getByRole('menuitem', { name: 'Thu hồi với mọi người' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Thu hồi' }).click() // asked once before it is gone for everyone
  await expect(log.getByText('Tin nhắn đã thu hồi')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({ name: 'so-lieu.xlsx', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('PK-demo') })
  await expect(page.getByRole('button', { name: 'Bỏ so-lieu.xlsx' })).toBeVisible()
  await page.getByRole('button', { name: 'Gửi' }).click()
  await expect(log.getByRole('link', { name: /so-lieu\.xlsx/ })).toBeVisible()
  expect(server.sent.at(-1)!.type).toContain('multipart/form-data')
  await page.getByRole('button', { name: 'Thành viên' }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Tin mới' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Demo Hai').click()
  await expect(dialog.getByRole('button', { name: 'Nhắn tin' })).toBeEnabled()
  await dialog.getByText('Demo Ba').click()
  await expect(dialog.getByRole('button', { name: 'Tạo nhóm' })).toBeDisabled() // a group needs a name
  await dialog.getByLabel('Tên nhóm').fill('Nhóm thử')
  await dialog.getByRole('button', { name: 'Tạo nhóm' }).click()
  await expect(page.locator('header b')).toHaveText('Nhóm thử')
})

test('feelings, a sticker, forward and delete on my side', async ({ page }) => {
  const server = await open(page), log = page.getByRole('log'), menu = page.getByRole('menu', { name: 'Tùy chọn tin nhắn' })
  const options = (text: string) => log.locator('div.group', { hasText: text }).getByRole('button', { name: 'Tùy chọn tin nhắn' })
  await page.getByRole('button', { name: /Team Demo/ }).click()
  // a feeling: one press gives it, the chip under the message takes it back
  await options('Họp 14h nhé').click()
  await expect(menu.getByRole('menuitem', { name: 'Thu hồi với mọi người' })).toHaveCount(0) // not my message
  await menu.getByRole('menuitemcheckbox', { name: 'Thả 👍' }).click()
  const chip = log.getByRole('group', { name: 'Cảm xúc' }).getByRole('button')
  await expect(chip).toHaveText('👍1'); await expect(chip).toHaveAttribute('aria-pressed', 'true'); await expect(chip).toHaveAttribute('title', 'Demo Một')
  await expect(menu).toHaveCount(0)
  await chip.click(); await expect(chip).toHaveCount(0)
  // the menu closes with Escape and by pressing elsewhere
  await options('Ok anh').click(); await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0)
  await options('Ok anh').click(); await page.locator('header b').click(); await expect(menu).toHaveCount(0)
  // a scroll that is still settling when the menu opens (the list moving to a message) does not close it
  await options('Ok anh').click(); await log.evaluate(e => e.dispatchEvent(new Event('scroll'))); await page.waitForTimeout(150)
  await expect(menu).toBeVisible(); await page.keyboard.press('Escape')
  // a sticker goes at once, alone
  await page.getByRole('button', { name: 'Nhãn dán', exact: true }).click()
  await expect(page.getByRole('menu', { name: 'Nhãn dán' }).getByRole('menuitem')).toHaveCount(24)
  await page.getByRole('menuitem', { name: 'Gửi nhãn dán Cảm ơn' }).click()
  await expect(log.getByRole('img', { name: 'Nhãn dán Cảm ơn' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Team Demo/ })).toContainText('Bạn: Nhãn dán')
  // forward to another conversation
  await options('Họp 14h nhé').click(); await menu.getByRole('menuitem', { name: 'Chuyển tiếp' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Chuyển tiếp' })).toBeDisabled()
  await dialog.getByText('Demo Hai').click()
  await dialog.getByRole('button', { name: 'Chuyển tiếp' }).click()
  await expect(page.getByText('Đã chuyển tiếp tới 1 cuộc trò chuyện')).toBeVisible()
  expect(server.sent.at(-1)).toEqual({ url: expect.stringMatching(/messages\/1\/forward\/$/), type: '{"to":["22222222-2222-4222-8222-222222222222"]}' })
  await page.getByRole('button', { name: /Demo Hai/ }).click()
  await expect(log.getByText('Đã chuyển tiếp', { exact: true })).toBeVisible(); await expect(log.getByText('Họp 14h nhé')).toBeVisible()
  // delete on my side: asked first, then gone here
  await options('Mai em đi làm chứ?').click(); await menu.getByRole('menuitem', { name: 'Xóa ở phía tôi' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click(); await expect(log.getByText('Mai em đi làm chứ?')).toBeVisible()
  await options('Mai em đi làm chứ?').click(); await menu.getByRole('menuitem', { name: 'Xóa ở phía tôi' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Xóa' }).click()
  await expect(log.getByText('Mai em đi làm chứ?')).toHaveCount(0)
  expect(server.convs[1].msgs[0].hidden).toBe(true)
})

test('someone who left: the chat stays readable, the box to write is gone', async ({ page }) => {
  await open(page, { working: false })
  await expect(page.getByRole('log').getByText('Mai em đi làm chứ?')).toBeVisible()
  await expect(page.getByText('Người này không còn làm việc.')).toBeVisible()
  await expect(page.getByLabel('Soạn tin nhắn')).toHaveCount(0)
  await page.getByRole('log').getByRole('button', { name: 'Tùy chọn tin nhắn' }).click() // nothing to write with: no reply, the rest stays
  await expect(page.getByRole('menuitem', { name: 'Trả lời' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Chuyển tiếp' })).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('the list first, one conversation at a time, nothing wider than the screen', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('log')).toHaveCount(0)
    await page.getByRole('button', { name: /Team Demo/ }).click()
    await expect(page.getByRole('log').getByText('Ok anh')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    const box = await page.getByLabel('Soạn tin nhắn').boundingBox(), nav = await page.getByRole('navigation', { name: 'Mở nhanh' }).boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual(nav!.y)
    // the menu and the stickers stay inside the screen
    const inside = async (name: string) => { const b = (await page.getByRole('menu', { name }).boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390); expect(b.y).toBeGreaterThanOrEqual(0); expect(b.y + b.height).toBeLessThanOrEqual(844) }
    await page.getByRole('log').getByRole('button', { name: 'Tùy chọn tin nhắn' }).last().click()
    await expect(page.getByRole('menuitem', { name: 'Trả lời' })).toBeVisible(); await inside('Tùy chọn tin nhắn')
    await page.getByRole('menuitem', { name: 'Trả lời' }).click()
    await expect(page.getByRole('button', { name: 'Bỏ trả lời' })).toBeVisible()
    await page.getByRole('button', { name: 'Nhãn dán', exact: true }).click(); await inside('Nhãn dán')
    await page.keyboard.press('Escape')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await page.getByRole('button', { name: 'Quay lại' }).click()
    await expect(page.getByRole('button', { name: /Demo Hai/ })).toBeVisible()
  })
})

test('an account that may not use Tin nhắn is told why, and the screen stops asking', async ({ page }) => {
  let asked = 0
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'admin', display_name: 'Admin', employee_code: 'DEMO000', employee_uuid: 'e0', rank: 'staff', capabilities: [], profile_confirmed: true } })
    if (path.endsWith('/chat/conversations/')) { asked += 1; return route.fulfill({ status: 403, json: { detail: 'Tài khoản quản trị không dùng Tin nhắn.' } }) }
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Tin nhắn', exact: true }).click()
  await expect(page.getByText('Tài khoản quản trị không dùng Tin nhắn.')).toBeVisible()
  const before = asked
  await page.waitForTimeout(4000) // longer than one round of asking
  expect(asked).toBe(before)
})
