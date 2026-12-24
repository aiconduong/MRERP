import { devices, expect, test, type Page } from '@playwright/test'

// User 24/12/2026: the phone frame. Five places at the thumb, the rest under "Thêm" as a grouped list, the bar folds away,
// an open conversation takes the whole screen, and from 768px the menu is an icon rail at the left. The server is mocked.
const at = new Date().toISOString()
const conv = (id: string, name: string, unread: number, muted = false) => ({ id, kind: 'direct', name, peer: { code: 'DEMO002', name, title: 'Leader', working: true }, members_count: 2, last: { text: 'Mai họp nhé', at, sender: name, mine: false }, unread, muted, stamp: '1', mentioned: false, role: 'member', can_manage: false, can_style: true, can_leave: false, logo: '', color: '', wallpaper: '', font: '' })

async function open(page: Page) {
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'staff', employee_uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', capabilities: ['feed_domain.view_post'], product_entitlements: ['mrerp'] } })
    if (p.endsWith('/chat/conversations/')) return route.fulfill({ json: [conv('c1', 'Demo Hai', 2), conv('c2', 'Demo Ba', 1), conv('c3', 'Demo Bốn', 5, true)] })
    if (p.includes('/chat/conversations/') && p.endsWith('/messages/')) return route.fulfill({ json: { has_more: false, messages: [{ id: 1, sender: { code: 'DEMO002', name: 'Demo Hai' }, mine: false, text: 'Mai họp nhé', at, reply_to: null, files: [], edited: false, recalled: false, can_recall: false, sticker: '', forwarded: false, reactions: [], system: false, mentions: [] }] } })
    if (p.endsWith('/chat/people/')) return route.fulfill({ json: [] })
    if (p.endsWith('/feed/highlights/')) return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p.endsWith('/avatars/')) return route.fulfill({ json: { photos: [], removed_reason: '' } })
    if (p.endsWith('/read/')) return route.fulfill({ json: null })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [], employees: [], teams: [] } })
  })
  await page.goto('/')
  await expect(page.getByRole('tab', { name: 'Tất cả' })).toBeVisible()
}
const still = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

for (const [name, device] of [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']]] as const) test.describe(name, () => {
  test.use({ viewport: device.viewport, userAgent: device.userAgent, deviceScaleFactor: device.deviceScaleFactor, isMobile: true, hasTouch: true })
  test('bar, Thêm, a conversation on the whole screen, the bar folds', async ({ page }) => {
    await open(page)
    const bar = page.getByRole('navigation', { name: 'Mở nhanh' }), height = page.viewportSize()!.height
    await expect(bar.getByRole('button')).toHaveText(['', 'Bảng tin', /^Tin nhắn/, 'Chấm công', 'Task', 'Thêm'])
    await expect(bar.getByTitle('3 tin chưa đọc')).toHaveText('3') // the muted conversation is not counted
    // Thêm: every screen, grouped, one line each; the account card on top
    await bar.getByRole('button', { name: 'Mở menu' }).click()
    const sheet = page.getByRole('complementary', { name: 'Menu' })
    await expect(sheet.getByText('Nhân sự', { exact: true }).first()).toBeVisible()
    const row = (await sheet.getByRole('button', { name: 'Nghỉ & Công' }).boundingBox())!
    expect(row.height).toBeGreaterThanOrEqual(44); expect(row.width).toBeGreaterThan(300)
    expect((await sheet.getByRole('button', { name: /Tài khoản của/ }).boundingBox())!.y).toBeLessThan(row.y)
    await sheet.getByRole('button', { name: 'Nghỉ & Công' }).click()
    await expect(sheet).toBeHidden()
    await expect(bar.getByRole('button', { name: 'Mở menu' })).toHaveClass(/text-primary/)
    // Tin nhắn: the list keeps the bar; a conversation hides the bar and the top bar; Back closes it
    await bar.getByRole('button', { name: 'Tin nhắn' }).click()
    await page.getByRole('button', { name: /^(?!Tùy chọn).*Demo Hai/ }).click()
    await expect(page.getByRole('log')).toBeVisible()
    await expect(bar).toBeHidden(); await expect(page.locator('.dx-topbar')).toBeHidden()
    const field = (await page.getByLabel('Soạn tin nhắn').boundingBox())!
    expect(field.y + field.height).toBeLessThanOrEqual(height); expect(field.y).toBeGreaterThan(height - 110)
    await page.goBack()
    await expect(page.getByRole('log')).toHaveCount(0); await expect(bar).toBeVisible()
    // the bar folds to a handle, and this phone remembers it
    await bar.getByRole('button', { name: 'Thu gọn thanh dưới' }).click()
    await expect(bar).toBeHidden()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Mở thanh dưới' })).toBeVisible(); await expect(bar).toBeHidden()
    await page.getByRole('button', { name: 'Mở thanh dưới' }).click()
    await expect(bar).toBeVisible()
    expect(await still(page)).toBe(0)
  })
})

for (const width of [768, 900]) test(`a ${width}px window keeps the menu at the left as icons`, async ({ page }) => {
  await page.setViewportSize({ width, height: 760 })
  await open(page)
  await expect(page.getByRole('navigation', { name: 'Mở nhanh' })).toBeHidden()
  const menu = page.getByRole('complementary', { name: 'Menu' })
  expect((await menu.boundingBox())!.width).toBeLessThan(70)
  await menu.getByRole('button', { name: 'Mở rộng menu' }).click()
  await expect(menu.getByRole('button', { name: 'Tin nhắn', exact: true })).toContainText('Tin nhắn')
  await menu.getByRole('button', { name: 'Thu gọn menu' }).click()
  await menu.getByTitle('Tin nhắn', { exact: true }).click()
  await expect(page.getByRole('log')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Cuộc trò chuyện' })).toBeVisible() // two columns
  expect(await still(page)).toBe(0)
})
