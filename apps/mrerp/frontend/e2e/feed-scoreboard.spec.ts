import { expect, test, type Page } from '@playwright/test'

// User 04/12/2026 (ADR-0135): Bảng tin "Bảng điểm" — full width, a "Top doanh số" block from the company Ads ranking
// (names and Teams only), and the ERP menu with the account card at its foot. The server is mocked.
const highlights = { birthdays: [{ employee_uuid: 'b1', display_name: 'Phạm Lan', team_name: 'EDU', day: 4, month: 12, is_today: true }], newcomers: [] }
const stars = [{ employee_uuid: 's1', employee_code: 'PL', display_name: 'Phạm Lan', team_name: 'EDU', stars: 42, rank: 1 }]
const top = [
  { employee_uuid: 'a1', employee_code: 'LB', display_name: 'Lý Gia Bảo', team_name: 'Trend Ads', rank: 1 },
  { employee_uuid: 'a2', employee_code: 'TD', display_name: 'Tạ Minh Đức', team_name: 'EDU', rank: 2 },
  { employee_uuid: 'a3', employee_code: 'DV', display_name: 'Đỗ Khánh Vy', team_name: 'Sàn', rank: 3 },
]
const post = { uuid: 'p1', author_name: 'Trần Thu Hà', author_code: 'TH', content: 'Từ 05/12 công ty áp dụng giờ vào làm mới 8h30.', created_at: new Date().toISOString(), edited_at: null, company_scope: true, audience_team_names: [], audience_employee_names: [], audience_teams: [], audience_employees: [], is_official: true, pinned: true, can_pin: true, can_edit: true, can_delete: true, attachments: [], shared_post: null, comments: [], reaction_summary: { counts: { like: 3 }, mine: 'like' } }

async function mock(page: Page, crm: { calls: number; fail?: boolean }) {
  await page.context().route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', employee_code: 'HL', display_name: 'Hà Linh', capabilities: ['feed_domain.view_post', 'feed_domain.add_post', 'rewards_domain.view_rewards'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: highlights })
    if (p === '/api/v1/rewards/leaderboard/') return route.fulfill({ json: stars })
    if (p === '/api/v1/rewards/ranking-snapshot/') return route.fulfill({ json: { data: null, updated_at: null, revision: 0, pending: false, stale: false } })
    if (p === '/api/v1/crm/rewards-leaderboard/') {
      crm.calls += 1
      expect(url.searchParams.get('top')).toBe('3')
      return crm.fail ? route.fulfill({ status: 503, json: { detail: 'CRM tạm lỗi' } }) : route.fulfill({ json: { month: '2026-12', source: 'facebook_sheet', results: top } })
    }
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: 1, next: null, previous: null, results: [post] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const [width, height] of [[1920, 1080], [1366, 768], [375, 812]] as const) test(`scoreboard and menu at ${width}px`, async ({ page }) => {
  const crm = { calls: 0 }
  await page.setViewportSize({ width, height })
  await mock(page, crm)
  await page.goto('/')
  const board = page.getByRole('region', { name: 'Top doanh số' })
  await expect(board.getByText('Lý Gia Bảo')).toBeVisible()
  await expect(board).toContainText('Team Trend Ads')
  await expect(board).not.toContainText('₫')
  await expect(page.getByRole('region', { name: 'Ngôi sao tháng' })).toContainText('42')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  if (width > 900) {
    // ADR-0198: a narrower column of posts with the scoreboard right beside it
    const box = await page.getByRole('complementary', { name: 'Tin nhanh' }).boundingBox()
    const post = await page.getByRole('article').first().boundingBox()
    expect(box!.x - (post!.x + post!.width)).toBeLessThan(40)
    expect(post!.width).toBeLessThanOrEqual(680)
    await page.getByRole('button', { name: 'Tài khoản của Hà Linh' }).click()
    await expect(page.getByRole('menuitem', { name: 'Đăng xuất' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Hồ sơ của tôi' })).toBeInViewport()
    await page.keyboard.press('Escape')
  }
  await page.waitForTimeout(300)
  await page.screenshot({ path: `test-results/feed-scoreboard-${width}.png`, fullPage: width <= 900 })
  // a reload within the hour does not ask CRM again
  await page.reload()
  await expect(board.getByText('Lý Gia Bảo')).toBeVisible()
  expect(crm.calls).toBe(1)
})

test('a CRM failure hides Top doanh số and leaves the feed', async ({ page }) => {
  const crm = { calls: 0, fail: true }
  await mock(page, crm)
  await page.goto('/')
  await expect(page.getByRole('article', { name: 'Bài của Trần Thu Hà' })).toBeVisible()
  await expect.poll(() => crm.calls).toBe(1)
  await expect(page.getByRole('region', { name: 'Top doanh số' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Ngôi sao tháng' })).toBeVisible()
})
