import { expect, test, type Page } from '@playwright/test'

// User 03/12/2026 (ADR-0131): Bảng tin after the tz newsfeed — side column (birthdays, newcomers, star ranking),
// filters, reaction bar, collapsed comments. The server is mocked; it alone decides what each account sees.
const now = new Date().toISOString()
const summary = (counts: Partial<Record<string, number>> = {}, mine: string | null = null) => ({ counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0, ...counts }, mine })
const comment = (uuid: string, author: string, content: string) => ({ uuid, author_name: author, author_code: uuid, parent: null, content, deleted_at: null, deletion_mode: '', reaction_summary: summary(), replies: [], can_delete: false, created_at: now })
const post = (uuid: string, extra: Record<string, unknown>) => ({
  uuid, author: 'a', author_name: 'Nguyễn Minh', author_code: 'NM', content: '', company_scope: true, audience_employees: [], audience_employee_names: [],
  audience_teams: [], audience_team_names: [], is_official: false, shared_post: null, attachments: [], comments: [], reaction_summary: summary(),
  deleted_at: null, deletion_mode: '', can_delete: false, created_at: now, ...extra,
})
const posts = [
  post('p1', { content: 'Từ 05/12 áp dụng giờ vào làm mới.', is_official: true, author_name: 'Trần Thu Hà', attachments: [{ uuid: 'f1', original_name: 'Quy-dinh.pdf', content_type: 'application/pdf', size: 320000, download_url: '#' }], reaction_summary: summary({ like: 12, support: 6 }) }),
  post('p2', { content: 'Team EDU vượt 120% KPI 🎉', company_scope: false, audience_teams: ['edu'], audience_team_names: ['EDU'], reaction_summary: summary({ celebrate: 20, love: 3 }, 'celebrate'), comments: ['c1', 'c2', 'c3', 'c4'].map((id, index) => comment(id, `Người ${index + 1}`, `Bình luận số ${index + 1}`)) }),
]

async function mock(page: Page, role: 'hr' | 'staff', calls: string[]) {
  const caps = ['feed_domain.view_post', 'feed_domain.add_post', 'feed_domain.add_comment', 'feed_domain.add_postreaction', 'feed_domain.share_post',
    ...(role === 'hr' ? ['feed_domain.publish_official_post', 'feed_domain.moderate_post', 'rewards_domain.view_rewards'] : [])]
  await page.context().route('**/api/**', (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    calls.push(`${route.request().method()} ${p}${url.search}${route.request().postData() ? ' ' + route.request().postData() : ''}`)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: role, employee_uuid: 'me', display_name: 'Hà Linh', capabilities: caps, product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/posts/') {
      const filter = url.searchParams.get('filter')
      const results = filter === 'official' ? posts.filter((item) => item.is_official) : filter === 'team' ? posts.filter((item) => !item.company_scope) : posts
      return route.fulfill({ json: { count: results.length, next: null, previous: null, results } })
    }
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [{ uuid: 'e1', employee_code: 'PL', display_name: 'Phạm Lan', team_uuid: 'edu', team_name: 'EDU' }], teams: [{ uuid: 'edu', code: 'EDU', name: 'EDU' }] } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: {
      birthdays: [{ employee_uuid: 'e1', display_name: 'Phạm Lan', team_name: 'EDU', job_title: '', day: 3, month: 12, is_today: true }, { employee_uuid: 'e2', display_name: 'Vũ Tuấn', team_name: 'Ads', job_title: '', day: 11, month: 12, is_today: false }],
      newcomers: [{ employee_uuid: 'e3', display_name: 'Hoàng Quân', team_name: 'EDU', job_title: 'Ads Google', joined_on: '2026-12-01' }],
    } })
    if (p === '/api/v1/rewards/leaderboard/') return route.fulfill({ json: [{ rank: 1, employee_uuid: 'e1', display_name: 'Phạm Lan', employee_code: 'PL', team_name: 'EDU', stars: 42 }] })
    if (/\/feed\/posts\/[^/]+\/reaction\/$/.test(p)) return route.fulfill({ status: 204, body: '' })
    const one = posts.find((item) => p === `/api/v1/feed/posts/${item.uuid}/`)
    if (one) return route.fulfill({ json: one })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

for (const width of [1280, 375]) test(`HR at ${width}px: side column, filters, reaction bar, collapsed comments`, async ({ page }) => {
  const calls: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'hr', calls)
  await page.goto('/')
  await expect(page.getByRole('main').getByRole('heading', { name: 'Bảng tin', exact: true })).toBeVisible()
  const birthdays = page.getByRole('region', { name: 'Sinh nhật' })
  await expect(birthdays).toContainText('Phạm Lan')
  await expect(birthdays).toContainText('03/12')
  await expect(page.getByRole('region', { name: 'Chào mừng người mới' })).toContainText('Hoàng Quân')
  await expect(page.getByRole('region', { name: 'Ngôi sao tháng' })).toContainText('42')
  const official = page.getByRole('article', { name: 'Bài của Trần Thu Hà' })
  await expect(official).toContainText('Thông báo chính thức')
  await expect(official).toContainText('Quy-dinh.pdf')

  const team = page.getByRole('article', { name: 'Bài của Nguyễn Minh' })
  await expect(team.getByText('Bình luận số 4')).toBeVisible()
  await expect(team.getByText('Bình luận số 1')).toHaveCount(0)
  await team.getByRole('button', { name: 'Xem 2 bình luận trước' }).click()
  await expect(team.getByText('Bình luận số 1')).toBeVisible()
  await expect(team.getByRole('button', { name: 'Bỏ cảm xúc Chúc mừng' })).toBeVisible()
  if (width > 400) {
    await official.getByRole('button', { name: 'Thích', exact: true }).hover()
    await official.getByRole('group', { name: 'Chọn cảm xúc' }).getByRole('button', { name: /Yêu thích/ }).click()
    await expect.poll(() => calls.find((call) => call.startsWith('PUT /api/v1/feed/posts/p1/reaction/'))).toContain('"kind":"love"')
  }
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `test-results/feed-hr-${width}.png` })

  await page.getByRole('tab', { name: 'Chính thức' }).click()
  await expect(page.getByRole('article')).toHaveCount(1)
  expect(calls.some((call) => call.includes('/api/v1/feed/posts/?page=1&filter=official'))).toBeTruthy()
  await page.getByRole('tab', { name: 'Team của tôi' }).click()
  await expect(page.getByRole('article', { name: 'Bài của Nguyễn Minh' })).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(1)

  await page.getByRole('region', { name: 'Chào mừng người mới' }).getByRole('button', { name: 'Chào' }).click()
  await expect(page.getByLabel('Nội dung bài viết')).toHaveValue('Chào mừng Hoàng Quân đến với Team EDU! 👋')
  await expect(page.getByLabel('Thông báo chính thức')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})

test('Staff: no star ranking without the capability, no official checkbox, feed works when highlights fail', async ({ page }) => {
  const calls: string[] = []
  await page.setViewportSize({ width: 1280, height: 900 })
  await mock(page, 'staff', calls)
  await page.route('**/api/v1/feed/highlights/', (route) => route.fulfill({ status: 503, json: { detail: 'down' } }))
  await page.goto('/')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('region', { name: 'Ngôi sao tháng' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Sinh nhật' })).toContainText('Tháng này chưa có sinh nhật.')
  expect(calls.some((call) => call.includes('/rewards/leaderboard/'))).toBeFalsy()
  await page.getByRole('button', { name: 'Bạn muốn chia sẻ gì với mọi người?' }).click()
  await expect(page.getByLabel('Nội dung bài viết')).toBeVisible()
  await expect(page.getByLabel('Thông báo chính thức')).toHaveCount(0)
})
