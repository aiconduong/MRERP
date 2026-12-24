import { expect, test, type Page, type Route } from '@playwright/test'

// ADR-0194, ADR-0196, ADR-0199: Tin nhắn. The server is played here by a small in-memory copy of its contract.
test.use({ timezoneId: 'Asia/Ho_Chi_Minh', locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
type Msg = { id: number; from: string; text: string; reply?: number; files?: { name: string; kind: string }[]; recalled?: boolean; sticker?: string; forwarded?: boolean; felt?: Record<string, string>; hidden?: boolean; system?: boolean; tags?: string[] }
const names: Record<string, string> = { DEMO001: 'Demo Một', DEMO002: 'Demo Hai', DEMO003: 'Demo Ba', DEMO004: 'Demo Bốn' }
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function open(page: Page, o: { working?: boolean } = {}) {
  let n = 0, clock = 0
  const sent: { url: string; type: string }[] = []
  const convs = [
    { id: '11111111-1111-4111-8111-111111111111', kind: 'team', name: 'Team Demo', peer: null as null | object, members: 3, read: 0, muted: false, stamp: 0, msgs: [{ id: ++n, from: 'DEMO002', text: 'Họp 14h nhé' }, { id: ++n, from: 'DEMO003', text: 'Ok anh' }] as Msg[] },
    { id: '22222222-2222-4222-8222-222222222222', kind: 'direct', name: 'Demo Hai', peer: { code: 'DEMO002', name: 'Demo Hai', title: 'Leader', working: o.working ?? true }, members: 2, read: 0, muted: false, stamp: 0, msgs: [{ id: ++n, from: 'DEMO002', text: 'Mai em đi làm chứ?' }] as Msg[] },
  ]
  const extra: Record<string, { role?: string; logo?: string; color?: string; wallpaper?: string; font?: string; people?: string[] }> = {}
  const row = (c: typeof convs[0]) => { const last = c.msgs.filter(m => !m.hidden).at(-1)
    return { id: c.id, kind: c.kind, name: c.name, peer: c.peer, members_count: c.members, muted: c.muted, stamp: String(c.stamp), mentioned: c.msgs.some(m => m.id > c.read && m.tags?.includes('DEMO001')),
      role: extra[c.id]?.role ?? 'member', can_manage: extra[c.id]?.role === 'owner', can_style: c.kind === 'direct' || c.kind === 'group', can_leave: c.kind === 'group', logo: extra[c.id]?.logo ?? '', color: extra[c.id]?.color ?? '', wallpaper: extra[c.id]?.wallpaper ?? '', font: extra[c.id]?.font ?? '', unread: c.msgs.filter(m => m.id > c.read && m.from !== 'DEMO001' && !m.recalled).length,
      last: last ? { text: last.recalled ? 'Tin nhắn đã thu hồi' : last.sticker ? 'Nhãn dán' : last.text, at: new Date(Date.UTC(2026, 11, 24, 2, last.id)).toISOString(), sender: names[last.from].split(' ').at(-1), mine: last.from === 'DEMO001' } : null } }
  const out = (c: typeof convs[0], m: Msg) => { const r = c.msgs.find(x => x.id === m.reply)
    return { id: m.id, sender: { code: m.from, name: names[m.from] }, mine: m.from === 'DEMO001', text: m.recalled ? '' : m.text, at: new Date(Date.UTC(2026, 11, 24, 2, m.id)).toISOString(), edited: false, recalled: !!m.recalled, can_recall: m.from === 'DEMO001' && !m.recalled, system: !!m.system, mentions: (m.tags ?? []).map(code => ({ code, name: names[code], me: code === 'DEMO001' })), sticker: m.sticker ?? '', forwarded: !!m.forwarded,
      reactions: [...new Set(Object.values(m.felt ?? {}))].map(emoji => { const who = Object.keys(m.felt!).filter(k => m.felt![k] === emoji); return { emoji, count: who.length, mine: who.includes('DEMO001'), names: who.map(k => names[k]) } }),
      reply_to: r ? { id: r.id, name: names[r.from], text: r.text } : null, files: (m.files ?? []).map(f => ({ ...f, size: 2048, expired: false, url: `/api/v1/chat/attachments/${f.name}/` })) } }
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), path = new URL(req.url()).pathname, post = req.method() === 'POST', json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true })
    const m = /chat\/conversations\/([\w-]+)\/(messages|read|mute|members|settings|logo|clear|leave|disband)\/(?:remove\/)?(?:(\d+)\/(recall|react|hide|forward)\/)?$/.exec(path), c = m && convs.find(x => x.id === m[1])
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
      const x = extra[c.id] ??= {}, say = (text: string) => { c.msgs.push({ id: ++n, from: 'DEMO001', text, system: true }); c.read = n; c.stamp = ++clock }
      if (m[2] === 'logo') return route.fulfill({ contentType: 'image/png', body: PIXEL })
      if (m[2] === 'settings') {
        if ((req.headers()['content-type'] ?? '').startsWith('multipart/')) { x.logo = `/api/v1/chat/conversations/${c.id}/logo/?v=${++clock}`; say('đã đổi ảnh nhóm'); return json(row(c)) }
        const { name, ...look } = req.postDataJSON(); if (name) { c.name = name; say(`đã đổi tên nhóm thành "${name}"`) } else { Object.assign(x, look); say('đã đổi giao diện cuộc trò chuyện') }
        return json(row(c))
      }
      if (m[2] === 'clear') { c.msgs = []; c.stamp = ++clock; return json({ ok: true }) }
      if (m[2] === 'leave' || m[2] === 'disband') { convs.splice(convs.indexOf(c), 1); sent.push({ url: path, type: '' }); return json({ ok: true }) }
      if (m[2] === 'members' && x.people) {
        if (post) { const b = req.postDataJSON(); if (b.code) x.people = x.people.filter(y => y !== b.code); else x.people.push(...b.member_codes); c.members = x.people.length; say('đã đổi thành viên') }
        return json(x.people.map(code => ({ code, name: names[code], title: '', role: code === 'DEMO001' ? 'owner' : 'member' })))
      }
      if (m[2] === 'members') return json(Object.entries(names).slice(0, 3).map(([code, name], i) => ({ code, name, title: '', role: i ? 'member' : 'owner' })))
      if (post) {
        const type = req.headers()['content-type'] ?? '', form = type.startsWith('multipart/'), raw = req.postData() ?? ''
        sent.push({ url: path, type })
        const x: Msg = form ? { id: ++n, from: 'DEMO001', text: /name="text"\r\n\r\n([^\r]*)/.exec(raw)?.[1] ?? '', files: [...raw.matchAll(/filename="([^"]+)"/g)].map(f => ({ name: f[1], kind: /\.png$/.test(f[1]) ? 'image' : 'file' })) }
          : { id: ++n, from: 'DEMO001', text: req.postDataJSON().text ?? '', tags: req.postDataJSON().mentions, sticker: req.postDataJSON().sticker, reply: req.postDataJSON().reply_to ?? undefined }
        c.msgs.push(x); c.read = x.id; c.stamp = ++clock
        return json(out(c, x))
      }
      return json({ has_more: false, messages: c.msgs.filter(x => !x.hidden).map(x => out(c, x)) })
    }
    if (path.endsWith('/chat/conversations/')) {
      if (post) { const b = req.postDataJSON(), made = { id: '33333333-3333-4333-8333-333333333333', kind: 'group', name: b.name, peer: null, members: b.member_codes.length + 1, read: 0, muted: false, stamp: ++clock, msgs: [] as Msg[] }; extra[made.id] = { role: 'owner', people: ['DEMO001', ...b.member_codes] }; convs.push(made); return json(row(made)) }
      return json(convs.map(row).sort((a, b) => (b.last?.at ?? '9').localeCompare(a.last?.at ?? '9')))
    }
    if (path.includes('/chat/attachments/')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="teal"/></svg>' })
    if (path.endsWith('/chat/people/')) return json([{ code: 'DEMO002', name: 'Demo Hai', title: 'Leader' }, { code: 'DEMO003', name: 'Demo Ba', title: 'Tester' }, { code: 'DEMO004', name: 'Demo Bốn', title: 'Ads' }])
    if (path.endsWith('/avatars/')) return json({ photos: [], removed_reason: '' })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  if (page.viewportSize()!.width < 768) await page.getByRole('button', { name: 'Mở menu' }).click() // a phone keeps the whole list under Thêm
  await page.getByRole('button', { name: 'Tin nhắn', exact: true }).click()
  return { sent, convs, receive: (index: number, text: string, tags?: string[]) => { convs[index].msgs.push({ id: ++n, from: 'DEMO002', text, tags }); convs[index].stamp = ++clock } }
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
  await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Giải tán nhóm' })).toHaveCount(0) // a Team group follows the ERP
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Rời nhóm' })).toHaveCount(0)
  await page.getByRole('dialog').getByRole('tab', { name: 'Thành viên 3' }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(3)
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Thêm người' })).toHaveCount(0)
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

async function makeGroup(page: Page) {
  await page.getByRole('button', { name: 'Tin mới' }).click()
  const d = page.getByRole('dialog')
  await d.getByText('Demo Hai').click(); await d.getByText('Demo Ba').click(); await d.getByLabel('Tên nhóm').fill('Nhóm thử'); await d.getByRole('button', { name: 'Tạo nhóm' }).click()
  await expect(page.locator('header b')).toHaveText('Nhóm thử')
}

test('group settings: name, picture, looks, people, clear, disband', async ({ page }) => {
  await open(page); await makeGroup(page)
  const log = page.getByRole('log'), d = page.getByRole('dialog', { name: '' }).first(), settings = page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' })
  await settings.click()
  await d.getByLabel('Tên nhóm').fill('Nhóm mới'); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect(page.locator('header b')).toHaveText('Nhóm mới'); await expect(log.getByText('Bạn đã đổi tên nhóm thành "Nhóm mới"')).toBeVisible()
  await d.getByLabel('Chọn ảnh nhóm').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PIXEL })
  await expect(page.locator('header img')).toBeVisible()
  await d.getByRole('tab', { name: 'Giao diện' }).click()
  await expect(d.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  await d.getByRole('radio', { name: 'Tím' }).click(); await d.getByRole('radio', { name: 'Chấm bi' }).click(); await d.getByRole('radio', { name: 'Có chân' }).click()
  await d.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => log.evaluate(e => { const s = getComputedStyle(e); return [s.getPropertyValue('--chat-tone').trim(), s.backgroundImage.includes('radial-gradient'), s.fontFamily.includes('Georgia')] })).toEqual(['#6938EF', true, true])
  await d.getByRole('tab', { name: 'Thành viên 3' }).click()
  await d.getByRole('button', { name: 'Thêm người' }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(1) // only who is not in yet
  await page.getByRole('dialog').getByText('Demo Bốn').click(); await page.getByRole('dialog').getByRole('button', { name: 'Thêm vào nhóm' }).click()
  await expect(d.getByRole('listitem')).toHaveCount(4)
  await d.getByRole('button', { name: 'Mời Demo Hai ra khỏi nhóm' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Mời ra' }).last().click()
  await expect(d.getByRole('listitem')).toHaveCount(3)
  await d.getByRole('tab', { name: 'Chung' }).click()
  await d.getByRole('button', { name: 'Xóa lịch sử trò chuyện' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Xóa lịch sử' }).last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(log.getByText('Nhóm mới')).toHaveCount(0)
  await settings.click(); await d.getByRole('button', { name: 'Giải tán nhóm' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Giải tán nhóm' }).last().click()
  await expect(page.getByRole('button', { name: /Nhóm mới/ })).toHaveCount(0)
})

test('naming someone with @: pick from the list, sent with their code, and mine stands out', async ({ page }) => {
  const server = await open(page), box = page.getByLabel('Soạn tin nhắn'), list = page.getByRole('listbox', { name: 'Nhắc tên' }), log = page.getByRole('log')
  await page.getByRole('button', { name: /Team Demo/ }).click()
  await box.pressSequentially('Nhờ @'); await expect(list.getByRole('option')).toHaveCount(2) // not myself
  await page.keyboard.press('ArrowDown'); await expect(list.getByRole('option', { name: 'Demo Ba' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await expect(box).toHaveValue('Nhờ @')
  await box.pressSequentially('hai'); await expect(list.getByRole('option')).toHaveCount(1); await page.keyboard.press('Enter')
  await expect(box).toHaveValue('Nhờ @Demo Hai '); await box.pressSequentially('xem giúp'); await expect(list).toHaveCount(0)
  await box.press('Enter')
  await expect(log.locator('b', { hasText: '@Demo Hai' })).toBeVisible()
  expect(server.convs[0].msgs.at(-1)!.tags).toEqual(['DEMO002'])
  server.receive(1, 'gấp nhé @Demo Một', ['DEMO001'])
  const row = page.getByRole('complementary', { name: 'Cuộc trò chuyện' }).getByRole('button', { name: /^Demo Hai/ })
  await expect(row.getByLabel('Có người nhắc đến bạn')).toBeVisible({ timeout: 8000 })
  await row.click(); await expect(log.locator('b[data-me]')).toHaveText('@Demo Một'); await expect(row.getByLabel('Có người nhắc đến bạn')).toHaveCount(0)
})

test('a photo opens on the whole screen: step, zoom, feel, reply', async ({ page }) => {
  await open(page); const log = page.getByRole('log'), view = page.getByRole('dialog', { name: 'Xem ảnh' }), img = view.locator('img')
  await page.getByRole('button', { name: /Team Demo/ }).click()
  await page.locator('footer input[type=file]').setInputFiles(['mot.png', 'hai.png'].map(name => ({ name, mimeType: 'image/png', buffer: PIXEL })))
  await page.getByRole('button', { name: 'Gửi' }).click()
  await log.getByRole('button', { name: 'Xem ảnh mot.png' }).click()
  await expect(view.getByText('Ảnh 1/2')).toBeVisible(); await expect(view.getByRole('button', { name: 'Ảnh trước' })).toHaveCount(0)
  await page.keyboard.press('ArrowRight'); await expect(img).toHaveAttribute('alt', 'hai.png')
  await view.getByRole('button', { name: 'Phóng to' }).click(); await expect(view.getByText('140%')).toBeVisible(); await expect(img).toHaveAttribute('style', /scale\(1\.4\)/)
  await view.getByRole('button', { name: 'Xoay ảnh' }).click(); await expect(img).toHaveAttribute('style', /rotate\(90deg\)/)
  await view.getByRole('button', { name: 'Ảnh trước' }).click(); await expect(view.getByText('100%')).toBeVisible() // each photo starts fresh
  await expect(view.getByRole('link', { name: 'Tải xuống' })).toHaveAttribute('download', 'mot.png')
  await view.getByRole('button', { name: 'Thả ❤️' }).click(); await expect(view.getByRole('button', { name: 'Thả ❤️' })).toHaveAttribute('aria-pressed', 'true')
  await view.getByRole('button', { name: 'Chuyển tiếp' }).click(); await expect(page.getByLabel('Tìm nơi nhận')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(page.getByLabel('Tìm nơi nhận')).toHaveCount(0); await expect(view).toBeVisible() // Escape closes what is on top first
  await view.getByRole('button', { name: 'Trả lời' }).click(); await expect(view).toHaveCount(0); await expect(page.getByRole('button', { name: 'Bỏ trả lời' })).toBeVisible()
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
    // an open conversation owns the screen: the shell's bars are gone and the composer sits at the bottom
    const box = await page.getByLabel('Soạn tin nhắn').boundingBox(), nav = page.getByRole('navigation', { name: 'Mở nhanh' })
    await expect(nav).toBeHidden(); await expect(page.locator('.dx-topbar')).toBeHidden()
    expect(box!.y + box!.height).toBeLessThanOrEqual(844); expect(box!.y).toBeGreaterThan(740)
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
