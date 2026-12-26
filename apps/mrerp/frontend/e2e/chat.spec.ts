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
  const extra: Record<string, { role?: string; logo?: string; color?: string; wallpaper?: string; font?: string; people?: string[]; owners?: string[]; hidden?: number; nicks?: Record<string, string> }> = { [convs[0].id]: { people: ['DEMO001', 'DEMO002', 'DEMO003'], owners: [] } }
  const row = (c: typeof convs[0]) => { const last = c.msgs.filter(m => !m.hidden).at(-1)
    return { id: c.id, kind: c.kind, name: (c.kind === 'direct' && extra[c.id]?.nicks?.DEMO002) || c.name, can_nick: true, peer: c.peer, members_count: c.members, muted: c.muted, stamp: String(c.stamp), can_tag_all: c.kind === 'team' || c.kind === 'group', mentioned: c.msgs.some(m => m.id > c.read && (m.tags?.includes('DEMO001') || (m.tags?.includes('*') && m.from !== 'DEMO001'))),
      role: extra[c.id]?.role ?? 'member', can_manage: extra[c.id]?.role === 'owner', can_edit: c.kind === 'team' || c.kind === 'group', can_invite: c.kind === 'group', can_style: true, team_name: c.kind === 'team' ? 'Team Demo' : '', hidden: (extra[c.id]?.hidden ?? -1) >= (c.msgs.at(-1)?.id ?? 0), can_leave: c.kind === 'group', logo: extra[c.id]?.logo ?? '', color: extra[c.id]?.color ?? '', wallpaper: extra[c.id]?.wallpaper ?? '', font: extra[c.id]?.font ?? '', unread: c.msgs.filter(m => m.id > c.read && m.from !== 'DEMO001' && !m.recalled).length,
      last: last ? { text: last.recalled ? 'Tin nhắn đã thu hồi' : last.sticker ? 'Nhãn dán' : last.text, at: new Date(Date.UTC(2026, 11, 24, 2, last.id)).toISOString(), sender: names[last.from].split(' ').at(-1), mine: last.from === 'DEMO001' } : null } }
  const out = (c: typeof convs[0], m: Msg) => { const r = c.msgs.find(x => x.id === m.reply)
    return { id: m.id, sender: { code: m.from, name: names[m.from] }, mine: m.from === 'DEMO001', text: m.recalled ? '' : m.text, at: new Date(Date.UTC(2026, 11, 24, 2, m.id)).toISOString(), edited: false, recalled: !!m.recalled, can_recall: m.from === 'DEMO001' && !m.recalled, system: !!m.system, mentions: (m.tags ?? []).map(code => ({ code, name: code === '*' ? 'Tất cả' : names[code], me: code === 'DEMO001' || (code === '*' && m.from !== 'DEMO001') })), sticker: m.sticker ?? '', forwarded: !!m.forwarded,
      reactions: [...new Set(Object.values(m.felt ?? {}))].map(emoji => { const who = Object.keys(m.felt!).filter(k => m.felt![k] === emoji); return { emoji, count: who.length, mine: who.includes('DEMO001'), names: who.map(k => names[k]) } }),
      reply_to: r ? { id: r.id, name: names[r.from], text: r.text } : null, files: (m.files ?? []).map(f => ({ ...f, size: 2048, expired: false, url: `/api/v1/chat/attachments/${f.name}/` })) } }
  await page.route('**/api/**', (route: Route) => {
    const req = route.request(), path = new URL(req.url()).pathname, post = req.method() === 'POST', json = (body: unknown) => route.fulfill({ json: body })
    if (path.endsWith('/auth/session/')) return json({ authenticated: true, username: 'demo', display_name: 'Demo Một', employee_code: 'DEMO001', employee_uuid: 'e1', rank: 'staff', capabilities: [], profile_confirmed: true })
    const m = /chat\/conversations\/([\w-]+)\/(messages|read|mute|members|settings|logo|clear|leave|disband|hide|shared)\/(?:remove\/|role\/|nickname\/)?(?:(\d+)\/(recall|react|hide|forward)\/)?$/.exec(path), c = m && convs.find(x => x.id === m[1])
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
      if (c.kind === 'direct') x.people ??= ['DEMO001', 'DEMO002']
      if (m[2] === 'shared') { const kind = new URL(req.url()).searchParams.get('kind'), seen = c.msgs.filter(y => !y.hidden && !y.recalled && !y.system).reverse(), item = (y: Msg, url: string, name: string) => ({ message: y.id, at: new Date(Date.UTC(2026, 11, 24, 2, y.id)).toISOString(), sender: names[y.from], url, name, size: 2048 })
        return json({ has_more: false, next: null, items: kind === 'link' ? seen.flatMap(y => (y.text.match(/https?:\/\/\S+/g) ?? []).map(u => item(y, u, u))) : seen.flatMap(y => (y.files ?? []).filter(f => (f.kind === 'image') === (kind === 'media')).map(f => item(y, `/api/v1/chat/attachments/${f.name}/`, f.name))) }) }
      if (m[2] === 'hide') { x.hidden = req.postDataJSON().hidden ? c.msgs.at(-1)?.id ?? 0 : -1; c.read = n; return json({ ok: true }) }
      if (m[2] === 'clear') { if (req.postDataJSON().hide) x.hidden = c.msgs.at(-1)?.id ?? 0; c.msgs = []; c.stamp = ++clock; return json({ ok: true }) }
      if (m[2] === 'leave' || m[2] === 'disband') { convs.splice(convs.indexOf(c), 1); sent.push({ url: path, type: '' }); return json({ ok: true }) }
      if (m[2] === 'members' && x.people) {
        if (post) { const b = req.postDataJSON(); if (typeof b.nickname === 'string') { (x.nicks ??= {})[b.code] = b.nickname; c.msgs.push({ id: ++n, from: 'DEMO001', text: `đã đặt biệt danh cho ${names[b.code]} là "${b.nickname}"`, system: true }); c.read = n; c.stamp = ++clock; return json(x.people.map(code => ({ code, name: names[code], title: '', role: 'member', nick: x.nicks![code] ?? '' }))) }
          if (typeof b.manager === 'boolean') x.owners = b.manager ? [...x.owners ?? ['DEMO001'], b.code] : (x.owners ?? []).filter(y => y !== b.code); else if (b.code) x.people = x.people.filter(y => y !== b.code); else x.people.push(...b.member_codes); c.members = x.people.length; say('đã đổi thành viên') }
        return json(x.people.map(code => ({ code, name: names[code], title: '', role: (x.owners ?? ['DEMO001']).includes(code) ? 'owner' : 'member', nick: x.nicks?.[code] ?? '' })))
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

/** Opens a conversation from its tab: private ones under Cá nhân, the rest under Nhóm. */
async function go(page: Page, name: string, tap = false) {
  const press = (l: ReturnType<Page['locator']>) => tap ? l.tap() : l.click(), side = page.getByRole('complementary', { name: 'Cuộc trò chuyện' })
  await press(side.getByRole('button', { name: name.startsWith('Demo') ? /^Cá nhân/ : /^Nhóm/ })); await press(side.getByRole('button', { name: new RegExp(`^(?!Tùy chọn).*${name}`) }))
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
  await go(page, 'Team Demo')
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
  await go(page, 'Team Demo')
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
  await options('Ok anh').click(); await page.locator('header small').click(); await expect(menu).toHaveCount(0)
  // a scroll that is still settling when the menu opens (the list moving to a message) does not close it
  await options('Ok anh').click(); await log.evaluate(e => e.dispatchEvent(new Event('scroll'))); await page.waitForTimeout(150)
  await expect(menu).toBeVisible(); await page.keyboard.press('Escape')
  // a sticker goes at once, alone
  await page.getByRole('button', { name: 'Nhãn dán', exact: true }).click()
  await expect(page.getByRole('menu', { name: 'Nhãn dán' }).getByRole('menuitem')).toHaveCount(24)
  await page.getByRole('menuitem', { name: 'Gửi nhãn dán Yêu quá' }).click()
  await expect(log.getByRole('img', { name: 'Nhãn dán Yêu quá' })).toBeVisible()
  await page.getByRole('button', { name: 'Nhãn dán', exact: true }).click(); await page.getByRole('menuitemradio', { name: 'Biểu tượng' }).click()
  await expect(page.getByRole('menu', { name: 'Nhãn dán' }).getByRole('menuitem')).toHaveCount(24)
  await page.getByRole('menuitem', { name: 'Gửi nhãn dán Cảm ơn' }).click()
  await expect(log.getByRole('img', { name: 'Nhãn dán Cảm ơn' })).toBeVisible(); await expect(log.getByText('Cảm ơn', { exact: true })).toHaveCount(0) // no words under it
  await expect(page.locator('[data-chat-list]').getByRole('button', { name: /^(?!Tùy chọn).*Team Demo/ })).toContainText('Bạn: Nhãn dán')
  // forward to another conversation
  await options('Họp 14h nhé').click(); await menu.getByRole('menuitem', { name: 'Chuyển tiếp' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Chuyển tiếp' })).toBeDisabled()
  await dialog.getByText('Demo Hai').click()
  await dialog.getByRole('button', { name: 'Chuyển tiếp' }).click()
  await expect(page.getByText('Đã chuyển tiếp tới 1 cuộc trò chuyện')).toBeVisible()
  expect(server.sent.at(-1)).toEqual({ url: expect.stringMatching(/messages\/1\/forward\/$/), type: '{"to":["22222222-2222-4222-8222-222222222222"]}' })
  await go(page, 'Demo Hai')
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
  await d.getByRole('radio', { name: 'Tím' }).click(); await d.getByRole('radio', { name: 'Đêm sao' }).click(); await d.getByRole('radio', { name: 'Có chân' }).click()
  await d.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => log.evaluate(e => { const s = getComputedStyle(e); return [s.getPropertyValue('--chat-tone').trim(), s.backgroundImage.includes('data:image/svg+xml'), s.fontFamily.includes('Georgia')] })).toEqual(['#6938EF', true, true])
  await d.getByRole('tab', { name: 'Thành viên 3' }).click()
  await d.getByRole('button', { name: 'Thêm người' }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(1) // only who is not in yet
  await page.getByRole('dialog').getByText('Demo Bốn').click(); await page.getByRole('dialog').getByRole('button', { name: 'Thêm vào nhóm' }).click()
  await expect(d.getByRole('listitem')).toHaveCount(4)
  await d.getByRole('button', { name: 'Tùy chọn với Demo Hai' }).click(); await d.getByRole('button', { name: 'Chỉ định làm quản lý nhóm' }).click()
  await expect(d.getByText('Quản lý nhóm', { exact: true })).toHaveCount(2)
  await d.getByRole('button', { name: 'Tùy chọn với Demo Hai' }).click(); await expect(d.getByRole('button', { name: 'Gỡ quyền quản lý nhóm' })).toBeVisible()
  await d.getByRole('button', { name: 'Mời ra khỏi nhóm' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Mời ra' }).last().click()
  await expect(d.getByRole('listitem')).toHaveCount(3)
  await d.getByRole('tab', { name: 'Chung' }).click()
  await d.getByRole('button', { name: 'Xóa lịch sử trò chuyện' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Xóa lịch sử' }).last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(log.getByText('Nhóm mới')).toHaveCount(0)
  await settings.click(); await d.getByRole('button', { name: 'Giải tán nhóm' }).click(); await page.getByRole('dialog').last().getByRole('button', { name: 'Giải tán nhóm' }).last().click()
  await expect(page.getByRole('button', { name: /^(?!Tùy chọn).*Nhóm mới/ })).toHaveCount(0)
})

test('ADR-0201: a Team group is named and coloured by anyone in it, and keeps the Team name as the way back', async ({ page }) => {
  await open(page); await go(page, 'Team Demo')
  await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click(); const d = page.getByRole('dialog')
  await d.getByLabel('Tên nhóm').fill('Nhà mình'); await d.getByRole('button', { name: 'Lưu' }).click(); await expect(page.locator('header b')).toHaveText('Nhà mình')
  await d.getByLabel('Tên nhóm').fill(''); await expect(d.getByLabel('Tên nhóm')).toHaveAttribute('placeholder', 'Team Demo'); await expect(d.getByRole('button', { name: 'Lưu' })).toBeEnabled()
  await d.getByRole('tab', { name: 'Giao diện' }).click(); await d.getByRole('radio', { name: 'Đỏ' }).click(); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => page.getByRole('log').evaluate(e => getComputedStyle(e).getPropertyValue('--chat-tone').trim())).toBe('#C01048')
})

for (const width of [1440, 390]) test(`ADR-0201: the list at ${width}: long lines end in "…", and "⋯" mutes, hides, deletes`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 })
  const server = await open(page), list = page.getByRole('complementary', { name: 'Cuộc trò chuyện' }), row = list.getByRole('listitem').filter({ hasText: 'Team Demo' }), more = row.getByRole('button', { name: 'Tùy chọn với Team Demo' })
  const groups = list.getByRole('button', { name: /^Nhóm/ }); await groups.click()
  await expect(list.getByRole('listitem')).toHaveCount(1) // the first read is done: what comes next is news
  server.receive(0, 'nếu nhận được thông báo trên phone của mình thì nhắn lại cho anh biết với nhé, tin này rất dài')
  const line = row.getByText(/nếu nhận được/); await expect(line).toBeVisible({ timeout: 8000 })
  expect(await line.evaluate(e => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow === 'ellipsis')).toBe(true)
  const edge = (await list.boundingBox())!, inside = async (l: typeof line) => { const b = (await l.boundingBox())!; expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width) }
  await inside(line); await inside(row.getByLabel(/tin chưa đọc/)); await inside(row.locator('time')); await inside(more)
  await more.click(); await page.getByRole('menuitem', { name: 'Tắt thông báo' }).click(); await expect.poll(() => server.convs[0].muted).toBe(true)
  await more.click(); await page.getByRole('menuitem', { name: 'Ẩn cuộc trò chuyện' }).click(); await expect(row).toHaveCount(0)
  await list.getByRole('button', { name: 'Đã ẩn' }).click(); await expect(row).toHaveCount(1); await more.click(); await page.getByRole('menuitem', { name: 'Bỏ ẩn' }).click()
  await expect(list.getByRole('button', { name: 'Đã ẩn' })).toHaveCount(0); await groups.click(); await expect(row).toHaveCount(1) // nothing hidden: back to the private ones
  await more.click(); await page.getByRole('menuitem', { name: 'Ẩn cuộc trò chuyện' }).click(); await expect(row).toHaveCount(0)
  server.receive(0, 'có tin mới'); await expect(row).toHaveCount(1, { timeout: 8000 }) // someone writes: it comes back
  await more.click(); await page.getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click(); await expect(row).toHaveCount(1)
  await more.click(); await page.getByRole('menuitem', { name: 'Xóa cuộc trò chuyện' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Xóa', exact: true }).click()
  await expect(row).toHaveCount(0); await expect(list.getByRole('button', { name: 'Đã ẩn' })).toHaveCount(0)
  await list.getByLabel('Tìm cuộc trò chuyện').fill('team'); await expect(row).toHaveCount(1) // still found by name
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
})

test('ADR-0201: a nickname in a private chat, and the photos, files and links sent before', async ({ page }) => {
  await open(page); const log = page.getByRole('log'), box = page.getByLabel('Soạn tin nhắn')
  await expect(page.locator('header b')).toHaveText('Demo Hai')
  await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click(); const d = page.getByRole('dialog')
  await d.getByRole('tab', { name: 'Biệt danh' }).click(); await expect(d.getByRole('listitem')).toHaveCount(2)
  await expect(d.getByRole('button', { name: 'Tùy chọn với Demo Hai' })).toHaveCount(0)
  await d.getByRole('button', { name: 'Đặt biệt danh cho Demo Hai' }).click(); await d.getByLabel('Biệt danh của Demo Hai').fill('Sếp Hai'); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect(page.locator('header b')).toHaveText('Sếp Hai'); await expect(log.getByText('Bạn đã đặt biệt danh cho Demo Hai là "Sếp Hai"')).toBeVisible()
  await expect(d.getByRole('listitem').filter({ hasText: 'Sếp Hai' })).toContainText('Demo Hai'); await page.keyboard.press('Escape')
  await page.getByLabel('Tìm cuộc trò chuyện').fill('demo hai'); await expect(page.getByRole('complementary', { name: 'Cuộc trò chuyện' }).getByRole('listitem').filter({ hasText: 'Sếp Hai' })).toHaveCount(1); await page.getByLabel('Tìm cuộc trò chuyện').fill('') // still found by the real name
  // sent before
  await page.locator('input[type=file]').setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: PIXEL }); await box.fill('xem https://mrecom.vn/bang-gia nhé'); await box.press('Enter')
  await expect(log.getByText('xem https://mrecom.vn/bang-gia nhé')).toBeVisible()
  await page.getByRole('button', { name: 'Ảnh, tệp và link' }).click(); const s = page.getByRole('dialog')
  await s.getByRole('button', { name: 'Xem ảnh anh.png' }).click()
  const viewer = page.getByRole('dialog', { name: 'Xem ảnh' }); await expect(viewer.getByRole('link', { name: 'Tải xuống' })).toBeVisible(); await expect(viewer.getByRole('button', { name: 'Chuyển tiếp' })).toHaveCount(0)
  await viewer.getByRole('button', { name: 'Đóng ảnh' }).click()
  await s.getByRole('tab', { name: 'Tệp' }).click(); await expect(s.getByText('Chưa có tệp nào')).toBeVisible()
  await s.getByRole('tab', { name: 'Link' }).click(); const link = s.getByRole('link', { name: /mrecom\.vn/ })
  await expect(link).toHaveAttribute('href', 'https://mrecom.vn/bang-gia'); await expect(link).toHaveAttribute('target', '_blank'); await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
})

test('ADR-0201: the face stands beside the last bubble of a run, level with it', async ({ page }) => {
  const server = await open(page); const log = page.getByRole('log')
  await expect(page.locator('header b')).toHaveText('Demo Hai')
  server.receive(1, 'tin một'); server.receive(1, 'tin hai'); await expect(log.getByText('tin hai')).toBeVisible({ timeout: 8000 })
  const rowOf = (text: string) => log.locator('div.group').filter({ hasText: text })
  await expect(rowOf('tin một').locator('[data-chat-face]')).toHaveCount(0); await expect(rowOf('Mai em đi làm chứ?').locator('[data-chat-face]')).toHaveCount(0)
  const face = (await rowOf('tin hai').locator('[data-chat-face] > *').boundingBox())!, bubble = (await rowOf('tin hai').locator('div.rounded-2xl').boundingBox())!
  expect(Math.abs(face.y + face.height - (bubble.y + bubble.height))).toBeLessThanOrEqual(3)
  expect(face.x + face.width).toBeLessThanOrEqual(bubble.x)
})

test('naming someone with @: pick from the list, sent with their code, and mine stands out', async ({ page }) => {
  const server = await open(page), box = page.getByLabel('Soạn tin nhắn'), list = page.getByRole('listbox', { name: 'Nhắc tên' }), log = page.getByRole('log')
  await go(page, 'Team Demo')
  await box.pressSequentially('Nhờ @'); await expect(list.getByRole('option')).toHaveCount(3) // the whole group first; not myself
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await expect(list.getByRole('option', { name: 'Demo Ba' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await expect(box).toHaveValue('Nhờ @')
  await box.pressSequentially('hai'); await expect(list.getByRole('option')).toHaveCount(1); await page.keyboard.press('Enter')
  await expect(box).toHaveValue('Nhờ @Demo Hai '); await box.pressSequentially('xem giúp'); await expect(list).toHaveCount(0)
  await box.press('Enter')
  await expect(log.locator('b', { hasText: '@Demo Hai' })).toBeVisible()
  expect(server.convs[0].msgs.at(-1)!.tags).toEqual(['DEMO002'])
  server.receive(1, 'gấp nhé @Demo Một', ['DEMO001'])
  const row = page.getByRole('complementary', { name: 'Cuộc trò chuyện' }).getByRole('button', { name: /^Demo Hai/ })
  await expect(page.getByRole('button', { name: 'Cá nhân 1' })).toBeVisible({ timeout: 8000 }); await page.getByRole('button', { name: 'Cá nhân 1' }).click() // told on the tab
  await expect(row.getByLabel('Có người nhắc đến bạn')).toBeVisible()
  await row.click(); await expect(log.locator('b[data-me]')).toHaveText('@Demo Một'); await expect(row.getByLabel('Có người nhắc đến bạn')).toHaveCount(0)
})

test('naming everyone: "Tất cả" first in a group, "@all" typed means the same, never in a private chat', async ({ page }) => {
  const server = await open(page), box = page.getByLabel('Soạn tin nhắn'), list = page.getByRole('listbox', { name: 'Nhắc tên' }), log = page.getByRole('log')
  await go(page, 'Team Demo')
  await box.pressSequentially('@'); await expect(list.getByRole('option').first()).toContainText('Tất cả'); await expect(list.getByRole('option').first()).toContainText('Nhắc cả nhóm · 3 người')
  await box.pressSequentially('all'); await expect(list.getByRole('option')).toHaveCount(1); await page.keyboard.press('Enter')
  await expect(box).toHaveValue('@Tất cả '); await box.pressSequentially('họp 14h'); await box.press('Enter')
  await expect(log.locator('b', { hasText: '@Tất cả' })).toHaveCount(1); expect(server.convs[0].msgs.at(-1)).toMatchObject({ text: '@Tất cả họp 14h', tags: ['*'] })
  await box.pressSequentially('nhớ nhé @all. gửi a@all.vn'); await box.press('Enter')
  await expect(log.locator('b', { hasText: '@Tất cả' })).toHaveCount(2); expect(server.convs[0].msgs.at(-1)).toMatchObject({ text: 'nhớ nhé @Tất cả. gửi a@all.vn', tags: ['*'] })
  await box.pressSequentially('@tất cả ơi'); await box.press('Enter') // typed by hand, any case (user 24/12/2026)
  await expect(log.locator('b', { hasText: '@Tất cả' })).toHaveCount(3); expect(server.convs[0].msgs.at(-1)).toMatchObject({ text: '@Tất cả ơi', tags: ['*'] })
  await go(page, 'Demo Hai')
  await box.pressSequentially('@'); await expect(list.getByRole('option').first()).toBeVisible(); await expect(list.getByText('Tất cả')).toHaveCount(0)
  await box.pressSequentially('all x'); await box.press('Enter'); await expect.poll(() => server.convs[1].msgs.at(-1)).toMatchObject({ text: '@all x' }); expect(server.convs[1].msgs.at(-1)!.tags ?? []).toEqual([])
})

test('a photo opens on the whole screen: step, zoom, feel, reply', async ({ page }) => {
  await open(page); const log = page.getByRole('log'), view = page.getByRole('dialog', { name: 'Xem ảnh' }), img = view.locator('img')
  await go(page, 'Team Demo')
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
    await go(page, 'Team Demo')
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
    await expect(page.locator('[data-chat-list]').getByRole('button', { name: /^(?!Tùy chọn).*Team Demo/ })).toBeVisible()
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

test('typing a feeling offers stickers; picking one sends it, ignoring them sends the words', async ({ page }) => {
  await open(page)
  await go(page, 'Team Demo')
  const log = page.getByRole('log'), box = page.getByPlaceholder(/Nhập tin nhắn/), tips = page.getByRole('group', { name: 'Gợi ý nhãn dán' })
  await box.pressSequentially('hahaha'); await expect(tips.getByRole('button', { name: 'Gửi nhãn dán Ha ha' })).toBeVisible()
  await box.fill('hề'); await expect(tips.getByRole('button', { name: 'Gửi nhãn dán Chú hề' })).toBeVisible(); await box.fill('nhìn như hề'); await expect(tips).toHaveCount(0) // a meme waits for its word alone
  await box.fill('hahaha'); await box.press('Enter'); await expect(log.getByText('hahaha')).toBeVisible(); await expect(tips).toHaveCount(0) // not picked: just the words
  for (const words of ['Huhu', ':(((', 'cam on', 'OK!']) { await box.fill(words); await expect(tips).toBeVisible() }
  for (const words of ['nhà hàng', 'báo cáo tuần', 'hoki']) { await box.fill(words); await expect(tips).toHaveCount(0) }
  await box.fill('huhu'); await tips.getByRole('button', { name: 'Gửi nhãn dán Hu hu' }).click()
  await expect(log.getByRole('img', { name: 'Nhãn dán Hu hu' })).toBeVisible(); await expect(box).toHaveValue('')
  await box.fill('em đang buồn quá'); await tips.getByRole('button', { name: 'Gửi nhãn dán Hu hu' }).click()
  await expect(log.getByRole('img', { name: 'Nhãn dán Hu hu' })).toHaveCount(2); await expect(box).toHaveValue('em đang buồn quá'); await expect(tips).toHaveCount(0)
  await box.fill('haha'); await tips.getByRole('button', { name: 'Ẩn gợi ý' }).click(); await expect(tips).toHaveCount(0); await expect(box).toHaveValue('haha')
})

test('a name, a face or an @name in the conversation opens that person’s page; back returns to the same conversation and words', async ({ page }) => {
  await open(page); const asked: string[] = []
  await page.route('**/api/v1/feed/**', route => route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } }))
  await page.route('**/api/v1/feed/walls/**', route => { asked.push(new URL(route.request().url()).pathname); return route.fulfill({ json: { person: { uuid: 'p2', employee_code: 'DEMO002', display_name: 'Demo Hai', job_title: 'Leader', team_name: 'Demo', stars: 0, working: true, birthday: null }, is_me: false, can_write: true, can_message: true, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, star_gifts: [], teammates: [], results: [], next: null } }) })
  await go(page, 'Team Demo')
  const log = page.getByRole('log'), box = page.getByPlaceholder(/Nhập tin nhắn/), back = page.getByRole('button', { name: 'Quay lại' })
  await box.fill('đang gõ dở'); await log.getByRole('button', { name: 'Demo Hai', exact: true }).first().click()
  await expect(page.locator('header[aria-label="Trang của Demo Hai"]')).toBeVisible(); expect(asked[0]).toContain('/feed/walls/DEMO002/')
  await back.click(); await expect(log.getByText('Họp 14h nhé')).toBeVisible(); await expect(box).toHaveValue('đang gõ dở')
  await log.getByRole('button', { name: 'Trang cá nhân của Demo Hai' }).first().click(); await expect(page.locator('header[aria-label="Trang của Demo Hai"]')).toBeVisible()
  await back.click(); await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click(); await page.getByRole('tab', { name: /Thành viên/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Demo Hai', exact: true }).click(); await expect(page.locator('header[aria-label="Trang của Demo Hai"]')).toBeVisible()
})

test('phone: a face in a group offers the page or a private message', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await open(page)
  await go(page, 'Team Demo')
  const face = page.getByRole('log').getByRole('button', { name: 'Trang cá nhân của Demo Hai' }).first(), menu = page.getByRole('menu', { name: 'Demo Hai' })
  await face.click(); await expect(menu.getByRole('menuitem')).toHaveText(['Xem trang cá nhân', 'Nhắn tin'])
  const box = (await menu.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390)
  await menu.getByRole('menuitem', { name: 'Nhắn tin' }).click(); await expect(menu).toHaveCount(0)
  await expect(page.getByText('2 thành viên')).toBeVisible(); await expect(page.getByText('Họp 14h nhé')).toHaveCount(0) // the conversation of the two, as the mock makes it
})

test('a copied photo is pasted into the box, shown first, then sent; copied words stay words', async ({ page }) => {
  const server = await open(page)
  await go(page, 'Team Demo')
  const box = page.getByLabel('Soạn tin nhắn'), paste = (words: string) => box.evaluate((el, [b64, words]) => {
    const data = new DataTransfer(); data.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' })); if (words) data.setData('text/plain', words)
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, [PIXEL.toString('base64'), words])
  expect(await paste('ô Excel')).toBe(true); await expect(page.getByRole('button', { name: 'Bỏ image.png' })).toHaveCount(0) // a table cell also brings a picture
  expect(await paste('')).toBe(false); await expect(page.getByRole('button', { name: 'Bỏ image.png' })).toBeVisible()
  const before = server.sent.length; await page.getByRole('button', { name: 'Gửi', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Bỏ image.png' })).toHaveCount(0); expect(server.sent.length).toBeGreaterThan(before)
})

test.describe('fingers', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['clipboard-read', 'clipboard-write'] })
  test('hold for feelings and actions, swipe to answer, two taps for a heart, paste a photo', async ({ page }) => {
    const server = await open(page); const cdp = await page.context().newCDPSession(page)
    await go(page, 'Team Demo', true)
    const log = page.getByRole('log'), menu = page.getByRole('menu', { name: 'Tùy chọn tin nhắn' })
    const middle = async (words: string) => { const b = (await log.getByText(words, { exact: true }).boundingBox())!; return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } }
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] })
    await expect(log.getByRole('button', { name: 'Tùy chọn tin nhắn' }).first()).toBeHidden() // no small buttons beside messages
    let p = await middle('Họp 14h nhé'); await touch('touchStart', p); await expect(menu).toBeVisible(); await touch('touchEnd')
    await expect(menu).toBeVisible(); const bar = (await menu.getByRole('menuitem', { name: 'Trả lời' }).boundingBox())!; expect(bar.y).toBeGreaterThan(760)
    for (const x of await menu.getByRole('button').or(menu.getByRole('menuitemcheckbox')).all()) { const b = (await x.boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390) }
    await menu.getByRole('menuitemcheckbox', { name: 'Thả 👍' }).tap(); await expect(menu).toHaveCount(0); await expect(log.getByRole('group', { name: 'Cảm xúc' })).toHaveText('👍1')
    // a short swipe does nothing, a long one answers; moving up or down never does
    const swipe = async (dx: number, dy: number) => { p = await middle('Họp 14h nhé'); await touch('touchStart', p); for (let i = 1; i <= 5; i++) await touch('touchMove', { x: p.x + dx * i / 5, y: p.y + dy * i / 5 }); await touch('touchEnd') }
    await swipe(25, 0); await expect(page.getByRole('button', { name: 'Bỏ trả lời' })).toHaveCount(0)
    await swipe(4, -60); await expect(page.getByRole('button', { name: 'Bỏ trả lời' })).toHaveCount(0)
    await swipe(90, 3); await expect(page.getByRole('button', { name: 'Bỏ trả lời' })).toBeVisible(); await page.getByRole('button', { name: 'Bỏ trả lời' }).tap()
    await page.waitForTimeout(400); p = await middle('Họp 14h nhé'); await page.touchscreen.tap(p.x, p.y); await page.touchscreen.tap(p.x, p.y)
    await expect(log.getByRole('group', { name: 'Cảm xúc' })).toHaveText('❤️1')
    // Enter starts a new line; the paperclip offers the copied photo
    const box = page.getByLabel('Soạn tin nhắn'), before = server.sent.length; await box.fill('một'); await box.press('Enter'); expect(server.sent.length).toBe(before); await expect(box).toHaveValue('một\n')
    await page.evaluate(async b64 => navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/png' }) })]), PIXEL.toString('base64'))
    await page.getByRole('button', { name: 'Đính kèm ảnh hoặc tệp' }).tap(); await page.getByRole('menuitem', { name: 'Dán ảnh đã chép' }).tap()
    await expect(page.getByRole('button', { name: 'Bỏ anh-dan.png' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  })
})

test('a drawn wallpaper is chosen in the settings and stands behind the messages', async ({ page }) => {
  await open(page); await go(page, 'Demo Hai')
  await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click(); const d = page.getByRole('dialog'); await d.getByRole('tab', { name: 'Giao diện' }).click()
  for (const name of ['Đêm sao', 'Biển', 'Tết', 'Nét vẽ', 'Trơn', 'Bạc hà']) await expect(d.getByRole('radio', { name, exact: true })).toBeVisible()
  await d.getByRole('radio', { name: 'Đêm sao' }).click(); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect.poll(() => page.getByRole('log').evaluate(e => getComputedStyle(e).backgroundImage.includes('data:image/svg+xml'))).toBe(true)
  await expect(page.getByRole('log').getByText(/^\d\d:\d\d$/).first()).toHaveCSS('color', 'rgb(228, 233, 242)') // light words on a dark picture
})

test('Ctrl+C and Ctrl+V work as anywhere else: words of a message, and a photo copied from the menu', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']); await open(page)
  const photo = await page.screenshot(); await page.route('**/api/v1/chat/attachments/**', route => route.fulfill({ contentType: 'image/png', body: photo }))
  await go(page, 'Team Demo')
  const log = page.getByRole('log'), box = page.getByLabel('Soạn tin nhắn'), menu = page.getByRole('menu', { name: 'Tùy chọn tin nhắn' })
  await log.getByText('Họp 14h nhé', { exact: true }).click({ clickCount: 3 }); await page.keyboard.press('Control+c')
  await box.click(); await page.keyboard.press('Control+v'); await expect(box).toHaveValue(/Họp 14h nhé/)
  await box.press('Control+a'); await box.press('Control+x'); await expect(box).toHaveValue(''); await box.press('Control+v'); await expect(box).toHaveValue(/Họp 14h nhé/); await box.fill('')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: PIXEL }); await page.getByRole('button', { name: 'Gửi', exact: true }).click()
  await log.locator('div.group').last().hover(); await log.getByRole('button', { name: 'Tùy chọn tin nhắn' }).last().click(); await menu.getByRole('menuitem', { name: 'Sao chép ảnh' }).click()
  await expect(page.getByText('Đã sao chép ảnh')).toBeVisible(); await box.click(); await page.keyboard.press('Control+v')
  await expect(page.getByRole('button', { name: /^Bỏ .*png$/ })).toBeVisible()
})

test('a nickname can be given in a Team group too', async ({ page }) => {
  await open(page); await go(page, 'Team Demo')
  await page.getByRole('button', { name: 'Cài đặt cuộc trò chuyện' }).click(); const d = page.getByRole('dialog'); await d.getByRole('tab', { name: /Thành viên/ }).click()
  await d.getByRole('button', { name: 'Đặt biệt danh cho Demo Hai' }).click(); await d.getByLabel('Biệt danh của Demo Hai').fill('Hai Béo'); await d.getByRole('button', { name: 'Lưu' }).click()
  await expect(d.getByText('Hai Béo')).toBeVisible(); await expect(page.getByRole('log').getByText('Bạn đã đặt biệt danh cho Demo Hai là "Hai Béo"')).toBeAttached()
})

test('the answer and feeling buttons stand right beside the message, also when its photo is a big one', async ({ page }) => {
  await open(page); await page.setViewportSize({ width: 1500, height: 900 }); await go(page, 'Team Demo'); const log = page.getByRole('log')
  await page.locator('footer input[type=file]').setInputFiles({ name: 'to.png', mimeType: 'image/png', buffer: PIXEL }); await page.getByLabel('Soạn tin nhắn').fill('vé tặng'); await page.getByRole('button', { name: 'Gửi', exact: true }).click()
  const row = log.locator('div.group').last(), photo = row.getByRole('button', { name: 'Xem ảnh to.png' }); await expect(photo).toBeVisible(); await row.hover()
  await expect.poll(async () => (await photo.boundingBox())!.width).toBeGreaterThan(300)
  const pic = (await photo.boundingBox())!, first = (await row.getByRole('button', { name: 'Trả lời' }).boundingBox())!, last = (await row.getByRole('button', { name: 'Tùy chọn tin nhắn' }).boundingBox())!
  expect(pic.x - Math.max(first.x + first.width, last.x + last.width)).toBeLessThan(16)
})

test.describe('touching faces on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('beside a message (also a little off), on top of the conversation, in the list of members', async ({ page }) => {
    await open(page); const wall = page.locator('header[aria-label="Trang của Demo Hai"]'), list = page.locator('[data-chat-list]')
    await page.route('**/api/v1/feed/**', route => route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } }))
    await page.route('**/api/v1/feed/walls/**', route => route.fulfill({ json: { person: { uuid: 'p2', employee_code: 'DEMO002', display_name: 'Demo Hai', job_title: 'Leader', team_name: 'Demo', stars: 0, working: true, birthday: null }, is_me: false, can_write: true, can_message: true, counts: { wall: 0, own: 0, notes: 0, wishes: 0 }, star_gifts: [], teammates: [], results: [], next: null } }))
    await go(page, 'Demo Hai', true)
    await page.getByRole('button', { name: 'Ảnh đại diện của Demo Hai' }).tap(); await expect(wall).toBeVisible()
const back = page.getByRole('button', { name: 'Quay lại' }); await back.tap(); await back.tap() // the conversation, then the list
    await go(page, 'Team Demo', true)
    const face = (await page.getByRole('log').getByRole('button', { name: 'Trang cá nhân của Demo Hai' }).first().boundingBox())!, menu = page.getByRole('menu', { name: 'Demo Hai' })
    await page.touchscreen.tap(face.x + face.width / 2, face.y - 5); await expect(menu.getByRole('menuitem')).toHaveText(['Xem trang cá nhân', 'Nhắn tin']) // a finger is never exact
    await menu.getByRole('menuitem', { name: 'Xem trang cá nhân' }).tap(); await expect(wall).toBeVisible(); await back.tap()
    await page.getByRole('button', { name: 'Ảnh nhóm' }).tap(); const d = page.getByRole('dialog'); await d.getByRole('tab', { name: /Thành viên/ }).tap()
    await d.getByRole('button', { name: 'Ảnh đại diện của Demo Hai' }).tap(); await expect(wall).toBeVisible()
  })
})

test('private messages and groups are apart, each tab with its unread; what is opened is in sight', async ({ page }) => {
  const server = await open(page), side = page.getByRole('complementary', { name: 'Cuộc trò chuyện' }), tabs = side.getByRole('group', { name: 'Lọc cuộc trò chuyện' }).getByRole('button'), rows = side.locator('[data-chat-list] li')
  await expect(page.locator('header b')).toHaveText('Demo Hai') // the newest private one, though a group is newer
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('Demo Hai'); await expect(tabs).toHaveText(['Cá nhân', 'Chưa đọc1', 'Nhóm1'])
  await tabs.nth(2).click(); await expect(rows).toHaveCount(1); await expect(rows).toContainText('Team Demo')
  await tabs.nth(1).click(); await expect(rows).toHaveCount(1); await tabs.nth(0).click(); await expect(rows).toContainText('Demo Hai')
  await side.getByPlaceholder('Tìm người, nhóm, tin nhắn').fill('demo'); await expect(rows).toHaveCount(2) // a search looks everywhere
  await rows.filter({ hasText: 'Team Demo' }).getByRole('button').first().click(); await side.getByPlaceholder('Tìm người, nhóm, tin nhắn').fill('')
  await expect(tabs.nth(2)).toHaveAttribute('aria-pressed', 'true'); await expect(rows).toContainText('Team Demo'); expect(server.convs).toHaveLength(2)
})

test('faces go into the message where the writing is; faces alone are shown big; the meme packs send', async ({ page }) => {
  await open(page); await go(page, 'Team Demo'); const log = page.getByRole('log'), box = page.getByLabel('Soạn tin nhắn'), menu = page.getByRole('menu', { name: 'Biểu tượng cảm xúc' })
  await box.fill('chào nhé'); await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 4)); await page.getByRole('button', { name: 'Biểu tượng cảm xúc' }).click()
  await menu.getByRole('menuitem', { name: 'Chèn 😂' }).click(); await menu.getByRole('menuitem', { name: 'Chèn 😍' }).click(); await expect(box).toHaveValue('chào😂😍 nhé') // it stays open for more
  await menu.getByRole('menuitemradio', { name: 'Đồ ăn' }).click(); await menu.getByRole('menuitem', { name: 'Chèn 🍜' }).click(); await expect(box).toHaveValue('chào😂😍🍜 nhé')
  await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await box.press('Enter'); await expect(log.getByText('chào😂😍🍜 nhé')).toHaveCSS('font-size', '14px')
  await page.getByRole('button', { name: 'Biểu tượng cảm xúc' }).click(); await expect(menu.getByRole('menuitem').first()).toHaveAccessibleName('Chèn 🍜') // the last used first
  await menu.getByRole('menuitem', { name: 'Chèn 😍' }).click(); await box.press('Enter'); await expect(log.getByText('😍', { exact: true })).toHaveCSS('font-size', '44px')
  await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Nhãn dán', exact: true }).click(); const packs = page.getByRole('menu', { name: 'Nhãn dán' })
  for (const [name, count] of [['Mặt meme', 16], ['Ếch Cốm', 10]] as const) { await packs.getByRole('menuitemradio', { name }).click(); await expect(packs.getByRole('menuitem')).toHaveCount(count) }
  await packs.getByRole('menuitem', { name: 'Gửi nhãn dán Ếch uống trà' }).click(); await expect(log.getByRole('img', { name: 'Nhãn dán Ếch uống trà' })).toBeVisible()
})
