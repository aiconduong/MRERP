import { expect, test, type Page } from '@playwright/test'

// ADR-0198: @names in comments, polls, stickers, saved posts, "đã xem", folded long posts. The server is mocked.
const now = new Date().toISOString()
const summary = (names: string[] = []) => ({ counts: { like: names.length, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null, names })
const LAN = { uuid: 'e1', employee_code: 'PL', display_name: 'Phạm Lan', team_uuid: 'edu', team_name: 'EDU' }
const MINH = { uuid: 'e2', employee_code: 'NM', display_name: 'Nguyễn Minh', team_uuid: 'ads', team_name: 'Ads' }
const base = { author: 'e2', author_name: 'Nguyễn Minh', author_code: 'NM', audience_employees: [], audience_employee_names: [], audience_teams: [], audience_team_names: [], company_scope: true, is_official: false,
  shared_post: null, attachments: [], reaction_summary: summary(['Phạm Lan']), deleted_at: null, deletion_mode: '', can_delete: false, created_at: now, saved: false, seen: null, unseen: false, poll: null, mentions: [], comments: [] }

async function open(page: Page, width: number) {
  const calls: { call: string; body: any }[] = []
  const posts: any[] = [
    { ...base, uuid: 'p1', content: Array.from({ length: 9 }, (_, i) => `Dòng ${i + 1}`).join('\n'), is_official: true, unseen: true, seen: { count: 1, total: 3 },
      comments: [{ uuid: 'c1', author_name: 'Phạm Lan', author_code: 'PL', parent: null, content: 'Cảm ơn @Nguyễn Minh', mentions: [{ name: 'Nguyễn Minh', code: 'NM' }], sticker: '', photo_url: null, deleted_at: null, deletion_mode: '', reaction_summary: summary(), replies: [], can_delete: false, created_at: now }] },
    { ...base, uuid: 'p2', content: 'Chỉ Team EDU', company_scope: false, audience_teams: ['edu'], audience_team_names: ['EDU'], poll: { multiple: false, closes_at: new Date(Date.now() + 9e7).toISOString(), voters: 1, options: [{ uuid: 'o1', text: 'Lẩu', votes: 1, mine: false }, { uuid: 'o2', text: 'Nướng', votes: 0, mine: false }] } },
  ]
  await page.setViewportSize({ width, height: 900 })
  await page.context().route('**/api/**', (route) => {
    const p = new URL(route.request().url()).pathname, method = route.request().method()
    let body: any = null; try { body = route.request().postDataJSON() } catch { /* form */ }
    calls.push({ call: `${method} ${p}`, body })
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', display_name: 'Hà Linh', capabilities: ['feed_domain.view_post', 'feed_domain.add_post', 'feed_domain.publish_official_post'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/posts/') return route.fulfill({ json: { count: 2, next: null, previous: null, results: posts } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [LAN, MINH], teams: [{ uuid: 'edu', code: 'EDU', name: 'EDU' }] } })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/fresh/') return route.fulfill({ json: { count: 0 } })
    if (p === '/api/v1/feed/posts/p1/seen/' && method === 'GET') return route.fulfill({ json: { seen: [LAN], waiting: [MINH] } })
    if (p.endsWith('/remind/')) return route.fulfill({ json: { sent: 1 } })
    const one = posts.find((item) => p === `/api/v1/feed/posts/${item.uuid}/`)
    if (one) return route.fulfill({ json: one })
    if (/\/(vote|save|seen|reaction)\/$/.test(p)) { if (p.endsWith('/save/')) posts[1].saved = method === 'PUT'; return route.fulfill({ status: 204, body: '' }) }
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
  await page.goto('/')
  await expect(page.getByRole('article')).toHaveCount(2)
  return { calls, sent: (call: string) => calls.find((item) => item.call === call) }
}

for (const width of [1440, 390]) test(`comment tags a colleague, long post folds, seen is reported at ${width}px`, async ({ page }) => {
  const { sent, calls } = await open(page, width)
  const [official, team] = [page.getByRole('article').nth(0), page.getByRole('article').nth(1)]
  // Folded text opens and folds again.
  await expect(official.getByRole('button', { name: 'Xem thêm' })).toBeVisible()
  await official.getByRole('button', { name: 'Xem thêm' }).click()
  await official.getByRole('button', { name: 'Thu gọn' }).click()
  // "@" in a comment: pick by an unaccented part of the name; the uuid goes with the text.
  const field = official.getByLabel('Viết bình luận')
  await field.click(); await field.pressSequentially('Chào @lan')
  await page.getByRole('option', { name: /Phạm Lan/ }).click()
  await expect(field).toHaveValue('Chào @Phạm Lan ')
  await official.getByRole('button', { name: 'Gửi', exact: true }).click()
  await expect.poll(() => sent('POST /api/v1/feed/posts/p1/comments/')?.body).toMatchObject({ content: 'Chào @Phạm Lan', mentions: ['e1'] })
  await expect(field).toHaveValue('')
  await expect(official.getByRole('button', { name: 'Nguyễn Minh', exact: true }).last()).toBeVisible()
  // Replying offers "@" as well.
  await official.getByRole('button', { name: 'Trả lời' }).click()
  await official.getByLabel('Viết trả lời').pressSequentially('@min')
  await expect(page.getByRole('option', { name: /Nguyễn Minh/ })).toBeVisible()
  await page.keyboard.press('Escape')
  // A Team post offers only those who can read it (and its author).
  await team.getByRole('button', { name: 'Bình luận' }).click()
  await team.getByLabel('Viết bình luận').pressSequentially('@')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect.poll(() => !!sent('POST /api/v1/feed/posts/p1/seen/')).toBeTruthy()
  // One card changes: only that post is read again.
  const lists = () => calls.filter((item) => item.call === 'GET /api/v1/feed/posts/').length, before = lists()
  await team.getByRole('button', { name: 'Lẩu' }).click()
  await expect.poll(() => sent('PUT /api/v1/feed/posts/p2/vote/')?.body).toEqual({ option: 'o1' })
  await team.getByRole('button', { name: 'Lưu bài' }).click()
  await expect(team.getByRole('button', { name: 'Bỏ lưu' })).toBeVisible()
  expect(lists()).toBe(before)
  await official.getByRole('button', { name: '1 trên 3 người đã xem' }).click()
  await page.getByRole('button', { name: 'Nhắc 1 người' }).click()
  await expect(page.getByRole('button', { name: 'Đã nhắc' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  if (width > 1000) expect((await official.boundingBox())!.width).toBeLessThanOrEqual(680)
})
