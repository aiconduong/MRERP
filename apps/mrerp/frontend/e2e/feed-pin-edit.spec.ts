import { expect, test, type Page } from '@playwright/test'

// User 03/12/2026 (ADR-0132): the "⋯" menu pins (HR/CEO) and edits (author); delete asks in an in-app dialog instead
// of the browser's confirm box. The server is mocked; it alone decides can_pin / can_edit / can_delete.
const now = new Date().toISOString()
const summary = { counts: { like: 0, love: 0, celebrate: 0, support: 0, insightful: 0 }, mine: null }
const base = { author: 'a', author_code: 'AD', company_scope: true, audience_employees: [], audience_employee_names: [], audience_teams: [], audience_team_names: [], is_official: false, shared_post: null, attachments: [], comments: [], reaction_summary: summary, deleted_at: null, deletion_mode: '', edited_at: null, created_at: now }

async function mock(page: Page, calls: string[]) {
  const state = {
    mine: { ...base, uuid: 'p1', author_name: 'Administrator', content: 'xin chào', pinned: false, can_pin: true, can_edit: true, can_delete: true } as Record<string, unknown>,
    other: { ...base, uuid: 'p2', author_name: 'Trần Thu Hà', content: 'Bài của người khác', pinned: true, can_pin: true, can_edit: false, can_delete: true } as Record<string, unknown>,
  }
  await page.context().route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    const method = route.request().method()
    const body = route.request().postData()
    calls.push(`${method} ${p}${body ? ' ' + body : ''}`)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'hr', employee_uuid: 'me', display_name: 'Administrator', capabilities: ['feed_domain.view_post', 'feed_domain.add_post', 'feed_domain.publish_official_post', 'feed_domain.moderate_post'], product_entitlements: ['mrerp'] } })
    if (p === '/api/v1/feed/posts/') {
      const results = [state.other, state.mine].filter((item) => !item.deleted_at).sort((a, b) => Number(b.pinned) - Number(a.pinned))
      return route.fulfill({ json: { count: results.length, next: null, previous: null, results } })
    }
    if (p === '/api/v1/feed/posts/p1/pin/') { state.mine.pinned = method === 'PUT'; return route.fulfill({ json: state.mine }) }
    if (p === '/api/v1/feed/posts/p1/' && method === 'PATCH') { state.mine = { ...state.mine, content: JSON.parse(body || '{}').content.trim(), edited_at: now }; return route.fulfill({ json: state.mine }) }
    if (p === '/api/v1/feed/posts/p1/' && method === 'DELETE') { state.mine.deleted_at = now; return route.fulfill({ status: 204, body: '' }) }
    if (p === '/api/v1/feed/posts/p1/') return state.mine.deleted_at ? route.fulfill({ status: 404, json: { detail: 'Không tìm thấy.' } }) : route.fulfill({ json: state.mine })
    if (p === '/api/v1/feed/highlights/') return route.fulfill({ json: { birthdays: [], newcomers: [] } })
    if (p === '/api/v1/feed/audience-options/') return route.fulfill({ json: { employees: [], teams: [] } })
    return route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } })
  })
}

test('menu pins, edits, and deletes through the in-app dialog', async ({ page }) => {
  const calls: string[] = []
  page.on('dialog', () => { throw new Error('browser dialog must not appear') })
  await page.setViewportSize({ width: 1280, height: 900 })
  await mock(page, calls)
  await page.goto('/')
  const other = page.getByRole('article', { name: 'Bài của Trần Thu Hà' })
  await expect(other).toContainText('Bài được ghim')
  await other.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await expect(other.getByRole('menuitem', { name: 'Bỏ ghim' })).toBeVisible()
  await expect(other.getByRole('menuitem', { name: 'Chỉnh sửa bài viết' })).toHaveCount(0)
  await page.mouse.click(5, 5)
  await expect(other.getByRole('menu')).toHaveCount(0)

  const mine = page.getByRole('article', { name: 'Bài của Administrator' })
  await mine.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await page.screenshot({ path: 'test-results/feed-menu.png' })
  await mine.getByRole('menuitem', { name: 'Ghim bài viết' }).click()
  await expect(page.getByRole('article').first()).toContainText('Bài được ghim')
  expect(calls).toContain('PUT /api/v1/feed/posts/p1/pin/')

  const pinnedMine = page.getByRole('article', { name: 'Bài của Administrator' })
  await pinnedMine.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await pinnedMine.getByRole('menuitem', { name: 'Chỉnh sửa bài viết' }).click()
  const box = pinnedMine.getByLabel('Sửa nội dung bài viết')
  await expect(box).toHaveValue('xin chào')
  await box.fill('xin chào cả nhà')
  await pinnedMine.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(pinnedMine).toContainText('xin chào cả nhà')
  await expect(pinnedMine).toContainText('Đã chỉnh sửa')

  await pinnedMine.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await pinnedMine.getByRole('menuitem', { name: 'Xóa bài viết' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Xóa bài viết?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeFocused()
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/feed-delete-dialog.png' })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(calls.some((call) => call.startsWith('DELETE /api/v1/feed/posts/p1/'))).toBeFalsy()

  await pinnedMine.getByRole('button', { name: 'Tùy chọn bài viết' }).click()
  await pinnedMine.getByRole('menuitem', { name: 'Xóa bài viết' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa bài viết' }).click()
  await expect(page.getByRole('article', { name: 'Bài của Administrator' })).toHaveCount(0)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
})
