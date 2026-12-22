import { expect, test } from '@playwright/test'

// User 22/12/2026: "phải xem được những ai react". The server is mocked.
const now = new Date().toISOString()
const none = { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }
const comment = { uuid: 'c1', author_name: 'Lê Minh An', author_code: 'MRE009', parent: null, content: 'Quá đã!', deleted_at: null, deletion_mode: '', reaction_summary: { counts: { ...none, like: 1 }, mine: null }, replies: [], can_delete: false, created_at: now }
const post = { uuid: 'p1', author: 'a', author_code: 'MRE054', author_name: 'Nguyễn Thị Huyền Trang', content: 'Chào mừng cả nhà MR ECOM chính thức dọn về MRERP!', company_scope: true, audience_employees: [], audience_employee_names: [], audience_teams: [], audience_team_names: [], is_official: false, shared_post: null, attachments: [], comments: [comment], reaction_summary: { counts: { ...none, love: 2, like: 1, celebrate: 1 }, mine: null }, deleted_at: null, deletion_mode: '', edited_at: null, created_at: now, pinned: false, can_pin: true, can_edit: false, can_delete: true }
const person = (kind: string, employee_code: string, display_name: string, team_name: string | null) => ({ kind, employee_code, display_name, team_name })
const people = [person('love', 'MRE015', 'Trần Văn Hưng', 'EDU'), person('like', 'MRE020', 'Phạm Thu Hà', 'Thái Lan'), person('love', 'MRE031', 'Đỗ Quốc Bảo', 'Malaysia'), person('celebrate', 'MRE062', 'Vũ Ngọc Mai', null)]

for (const [name, width, height] of [['máy tính', 1280, 800], ['điện thoại', 390, 844]] as const) test(`xem ai đã thả cảm xúc (${name})`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  const writes: string[] = []
  await page.context().route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname
    if (p.startsWith('/api/v1/feed/') && route.request().method() !== 'GET') writes.push(p)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', display_name: 'Administrator', capabilities: ['feed_domain.view_post', 'feed_domain.add_post'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: 1, next: null, previous: null, results: [post] } })
    if (p === '/api/v1/feed/posts/p1/reaction/') return route.fulfill({ json: { results: people } })
    if (p === '/api/v1/feed/comments/c1/reaction/') return route.fulfill({ json: { results: [people[1]] } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Xem 4 người đã thả cảm xúc' }).click()
  const box = page.getByRole('dialog', { name: 'Người đã thả cảm xúc' })
  await expect(box.getByRole('listitem')).toHaveCount(4)
  await expect(box.getByRole('listitem').first()).toContainText('Trần Văn Hưng')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `test-results/reactions-${width}.png` })
  await box.getByRole('button', { name: 'Yêu thích 2' }).click()
  await expect(box.getByRole('listitem')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await page.getByRole('button', { name: 'Xem 1 người đã thả cảm xúc' }).click()
  await expect(box.getByRole('listitem')).toHaveText([/Phạm Thu Hà/])
  await box.getByRole('button', { name: 'Đóng' }).click()
  await expect(box).toHaveCount(0)
  expect(writes).toEqual([])
})
