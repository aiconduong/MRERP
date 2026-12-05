import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'

// User 04/12/2026: gear → "Hiệu ứng" (winter: snow, a snowman photo behind the header, a Christmas garland on the right card) that never takes a click, and the
// redesigned "Bảng xếp hạng" whose top three are Bảng tin's "Top doanh số". The server is mocked.
const rows = [
  ['a1', 'LTH', 'Lường Tiến Học', 'Thái Lan', '920000000'],
  ['a2', 'NHD', 'Nguyễn Huy Dương', 'Trend Ads', '610000000'],
  ['me', 'HL', 'Hà Linh', 'EDU', '450000000'],
  ['a4', 'BQA', 'Bùi Quang Hoàng Anh', 'Thái Lan', '120000000'],
].map(([uuid, code, name, team, sales], index) => ({ employee_uuid: uuid, employee_code: code, display_name: name, rank: index + 1, sales, ad_cost: '100000000', profit: String(Number(sales) - 100000000), ratio: '20', complete: true, teams: [{ team_uuid: team, team_name: team, sales, ad_cost: '100000000' }] }))

async function mock(page: Page) {
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', employee_code: 'HL', display_name: 'Hà Linh', capabilities: ['feed_domain.view_post', 'rewards_domain.view_rewards'] } })
    if (p === '/api/v1/rewards/ranking-snapshot/') return route.fulfill({ json: { data: null, updated_at: null, revision: 0, pending: false, stale: false } })
    if (p === '/api/v1/crm/rewards-leaderboard/') return route.fulfill({ json: { results: rows } })
    if (p === '/api/v1/rewards/gifts/') return route.fulfill({ json: [] })
    if (p === '/api/v1/rewards/stars/me/') return route.fulfill({ json: { balance: 120, held: 20, ledger: [] } })
    if (p === '/api/v1/rewards/allowances/') return route.fulfill({ json: { teams: [], allowances: [] } })
    if (p === '/api/v1/rewards/leaderboard/') return route.fulfill({ json: [] })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [{ employee_uuid: 'b1', display_name: 'Phạm Lan', team_name: 'EDU', day: 18, month: 12, is_today: false }], newcomers: [{ employee_uuid: 'n1', display_name: 'Trần Minh Khoa', team_name: 'Thái Lan', job_title: '', joined_on: '2026-12-01' }] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

test('winter effect is on by default, click-through, and the gear switches it off for this browser', async ({ page }) => {
  await mock(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const layer = page.locator('.winter-layer')
  await expect(layer).toBeVisible()
  // The snowman is a photographed scene behind the page header (user 04/12/2026), not a corner sticker.
  expect(await page.locator('.fd-head').evaluate(el => getComputedStyle(el, '::before').backgroundImage)).toContain('snow-scene-blue')
  // The Christmas garland frames the right card and covers none of its text.
  const frame = page.locator('.fd-rail > .xmas-frame')
  await expect(frame).toBeVisible()
  expect(await frame.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none')
  await page.locator('.fd-rail img.xf').first().evaluate(img => (img as HTMLImageElement).decode())
  await page.waitForTimeout(600)
  const box = (await page.locator('.fd-rail').boundingBox())!
  await page.setViewportSize({ width: 1440, height: Math.ceil(box.y + box.height + 80) })
  await page.screenshot({ path: '.impeccable/review/winter-rail-1440.png', clip: { x: box.x - 40, y: Math.max(0, box.y - 90), width: box.width + 80, height: box.height + 160 } })
  const covered = await page.evaluate(() => [...document.querySelectorAll('.fd-rail h2, .fd-rail b, .fd-rail p')].some(el => {
    const r = el.getBoundingClientRect(); return [...document.querySelectorAll('.xf')].some(img => { const o = img.getBoundingClientRect(); const i = { left: o.left + o.width * .2, right: o.right - o.width * .2, top: o.top + o.height * .2, bottom: o.bottom - o.height * .2 }; const hit = i.left < r.right && i.right > r.left && i.top < r.bottom && i.bottom > r.top; return i.left < r.right && i.right > r.left && i.top < r.bottom && i.bottom > r.top })
  }))
  expect(covered).toBeFalsy()
  expect(await layer.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none')
  // A click in the middle of the page reaches the page, not the snow.
  const hit = await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.winter-layer'))
  expect(hit).toBeNull()
  fs.mkdirSync('.impeccable/review', { recursive: true })
  await page.waitForTimeout(800)
  await page.screenshot({ path: '.impeccable/review/winter-feed-1440.png' })
  await page.getByRole('button', { name: 'Cài đặt' }).click()
  const toggle = page.getByRole('checkbox', { name: /Hiệu ứng/ })
  await expect(toggle).toBeChecked()
  await page.locator('label.theme-toggle', { hasText: 'Hiệu ứng' }).click()
  await expect(toggle).not.toBeChecked()
  await expect(layer).toHaveCount(0)
  expect(await page.locator('.fd-head').evaluate(el => getComputedStyle(el, '::before').backgroundImage)).toBe('none')
  await expect(page.locator('.fd-rail > .xmas-frame')).toBeHidden()
  await page.reload()
  await expect(page.locator('.winter-layer')).toHaveCount(0)
})

for (const width of [1440, 390]) test(`ranking podium, search and own row at ${width}px`, async ({ page }) => {
  await mock(page)
  await page.addInitScript(() => localStorage.setItem('mrerp-effect', 'off'))
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/')
  if (width < 900) await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Đánh giá & Đổi thưởng', exact: true }).click()
  await page.getByRole('navigation', { name: 'Đánh giá và Đổi thưởng' }).getByRole('button', { name: 'Bảng xếp hạng' }).click()
  const podium = page.getByRole('list', { name: 'Top 3 doanh số' })
  await expect(podium.getByRole('listitem')).toHaveCount(3)
  await expect(podium.getByRole('listitem').first()).toContainText('Lường Tiến Học')
  await expect(podium).toContainText('Bạn')
  await expect(page.getByRole('row', { name: /Hà Linh/ })).toHaveClass(/is-mine/)
  await page.screenshot({ path: `.impeccable/review/ranking-new-${width}.png`, fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole('searchbox').fill('thái')
  await expect(page.getByRole('rowheader')).toHaveCount(2)
  await expect(podium).toHaveCount(0)
})
