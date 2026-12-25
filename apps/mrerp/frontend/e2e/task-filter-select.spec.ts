import { expect, test, type Page } from '@playwright/test'

// TASK-CT-020: the lists of Bộ lọc are drawn outside the panel (portal); a mouse pick in them must reach the filter. The server is mocked.
const people = [['me', 'Demo Một'], ['p2', 'Demo Hai']].map(([id, full_name]) => ({ id, full_name, username: id.toUpperCase(), position: 'Ads', department_name: 'Demo' }))
const who = (...ids: string[]) => people.filter(p => ids.includes(p.id)).map(p => ({ user_id: p.id, full_name: p.full_name, username: p.username }))
const task = (id: string, title: string, x: object = {}) => ({ id, title, description: null, status: 'todo', priority: 'normal', due_date: null, created_by: 'me', creator_name: 'Demo Một', group_id: null, type_id: null, custom_fields: {}, steps: [],
  created_at: '2026-12-22T01:00:00Z', updated_at: '2026-12-22T01:00:00Z', comment_count: 0, attachment_count: 0, assignees: who('me'), is_creator: true, is_assignee: true, awaits_me: false, ...x })
const tasks = [
  task('a', 'Hạn gần', { due_date: '2099-01-01' }), task('b', 'Mới nhất', { created_at: '2026-12-24T01:00:00Z', priority: 'urgent' }),
  task('c', 'Đang làm', { status: 'in_progress' }), task('d', 'Của Hai', { assignees: who('p2'), created_by: 'p2', creator_name: 'Demo Hai' }),
]

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await page.route('**/api/**', route => {
    const p = new URL(route.request().url()).pathname, json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (p.endsWith('/auth/session/')) return json({ authenticated: true, username: 'me', employee_uuid: 'me', employee_code: 'DEMO001', display_name: 'Demo Một', rank: 'staff', profile_confirmed: true, capabilities: [] })
    if (p === '/api/v1/taskboard/people/') return json(people)
    if (p === '/api/v1/taskboard/tasks/') return json(tasks)
    if (p.startsWith('/api/v1/taskboard/')) return json([])
    return json({ detail: 'No fixture' }, 403)
  })
  await page.goto('/?workspace=taskboard')
  if (width >= 768) await page.getByRole('button', { name: 'Xem danh sách' }).click()
  await expect(rows(page)).toHaveCount(4)
  await page.getByRole('button', { name: 'Bộ lọc' }).click()
  await expect(panel(page)).toBeVisible()
}
const rows = (page: Page) => page.locator('section[aria-label="Tất cả"] li')
const panel = (page: Page) => page.locator('[role=group][aria-label="Bộ lọc"]') // not by role: an open Select hides the rest from the accessibility tree
const list = (page: Page, name: string) => panel(page).getByRole('combobox', { name, exact: true })
const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true })

for (const width of [1280, 390]) test.describe(`${width}px`, () => {
  test('bấm chuột chọn được Ưu tiên, Trạng thái, Sắp xếp; khung còn mở', async ({ page }) => {
    await open(page, width)
    await expect(rows(page).first()).toContainText('Hạn gần')
    for (const [name, pick] of [['Sắp xếp', 'Mới tạo trước'], ['Ưu tiên', 'Khẩn']]) {
      await list(page, name).click(); await option(page, pick).click()
      await expect(panel(page)).toBeVisible(); await expect(list(page, name)).toHaveText(pick)
      await expect(rows(page).first()).toContainText('Mới nhất')
    }
    await expect(rows(page)).toHaveCount(1)
    await panel(page).getByRole('button', { name: 'Xóa lọc' }).click(); await expect(rows(page)).toHaveCount(4)
    await list(page, 'Trạng thái').click(); await option(page, 'Đang làm').click()
    await expect(panel(page)).toBeVisible(); await expect(list(page, 'Trạng thái')).toHaveText('Đang làm')
    await expect(rows(page)).toHaveCount(1); await expect(rows(page)).toContainText('Đang làm')
  })

  test('ô tìm kiếm Người làm, Người tạo vẫn chọn được', async ({ page }) => {
    await open(page, width)
    for (const name of ['Người làm', 'Người tạo']) {
      await list(page, name).click(); await option(page, 'Demo Hai').click()
      await expect(panel(page)).toBeVisible(); await expect(list(page, name)).toHaveValue('Demo Hai')
      await expect(rows(page)).toHaveCount(1); await expect(rows(page)).toContainText('Của Hai')
    }
  })

  test('Esc đóng danh sách trước, khung sau', async ({ page }) => {
    await open(page, width)
    await list(page, 'Ưu tiên').click(); await expect(option(page, 'Khẩn')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(option(page, 'Khẩn')).toHaveCount(0); await expect(panel(page)).toBeVisible()
    await page.keyboard.press('Escape'); await expect(panel(page)).toHaveCount(0)
  })

  test('bấm trong khung chỉ đóng danh sách; bấm ngoài cả hai thì đóng khung', async ({ page }) => {
    await open(page, width)
    await list(page, 'Ưu tiên').click(); await expect(option(page, 'Khẩn')).toBeVisible()
    const box = (await panel(page).boundingBox())!
    await page.mouse.click(box.x + 5, box.y + 5)
    await expect(option(page, 'Khẩn')).toHaveCount(0); await expect(panel(page)).toBeVisible()
    await list(page, 'Ưu tiên').click(); await expect(option(page, 'Khẩn')).toBeVisible()
    await page.mouse.click(width / 2, 820)
    await expect(option(page, 'Khẩn')).toHaveCount(0); await expect(panel(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Bộ lọc' }).click(); await expect(panel(page)).toBeVisible()
    await page.mouse.click(width / 2, 820); await expect(panel(page)).toHaveCount(0)
  })
})
