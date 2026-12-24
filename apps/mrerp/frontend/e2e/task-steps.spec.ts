import { expect, test, type Page } from '@playwright/test'

// ADR-0185 (23/12/2026): a Task has steps; ticking one moves the progress by itself.
type Step = { id: string; title: string; done: boolean }
const shot = (page: Page, name: string) => process.env.SHOTS ? page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })) : null

async function openBoard(page: Page, titles: string[], assignee = true) {
  const task = { id: 't1', title: 'Làm video sản phẩm mới', description: null, status: 'in_progress', priority: 'normal', due_date: null, created_by: 'e2', creator_name: 'Leader Demo', group_id: null, type_id: null, custom_fields: {},
    created_at: '2026-12-22T01:00:00Z', updated_at: '2026-12-22T01:00:00Z', comment_count: 0, attachment_count: 0, assignees: assignee ? [{ user_id: 'e1', full_name: 'Nhân sự Demo', username: 'DEMO001' }] : [],
    steps: titles.map((title, i): Step => ({ id: `s${i}`, title, done: false })) }
  const created: Record<string, unknown>[] = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname, method = route.request().method()
    const detail = () => ({ ...task, attachments: [], comments: [], is_subscribed: false })
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: 'Nhân sự Demo', employee_code: 'DEMO001', employee_uuid: 'e1', capabilities: [] } })
    if (path === '/api/v1/taskboard/tasks/t1/steps/') {
      const s = route.request().postDataJSON()
      const old = task.steps.find(x => x.id === s.id)
      if (s.remove) task.steps = task.steps.filter(x => x.id !== s.id)
      else if (old) task.steps = task.steps.map(x => x.id === s.id ? { ...x, ...s } : x)
      else task.steps = [...task.steps, { done: false, ...s }]
      return route.fulfill({ json: detail() })
    }
    if (path === '/api/v1/taskboard/tasks/t1/') return route.fulfill({ json: detail() })
    if (path === '/api/v1/taskboard/tasks/') { if (method === 'POST') created.push(route.request().postDataJSON()); return route.fulfill({ json: method === 'POST' ? detail() : [task] }) }
    if (path.startsWith('/api/v1/taskboard/')) return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  const menu = page.getByRole('button', { name: 'Mở menu' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: 'Quản lý Task', exact: true }).click()
  return created
}
const card = (page: Page) => page.getByRole('button', { name: /^Mở task/ })
const bar = (page: Page) => page.getByRole('complementary', { name: 'Chi tiết task' }).getByRole('progressbar', { name: 'Tiến độ' })

test('four steps, one done: 25% in the task and on its card', async ({ page }) => {
  await openBoard(page, ['Viết kịch bản', 'Quay', 'Dựng', 'Đăng'])
  await expect(card(page)).toContainText('0%')
  await card(page).click()
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '0')
  await expect(page.getByTitle('Bước này chiếm 25%')).toHaveText(['25%', '25%', '25%', '25%'])
  await page.getByRole('checkbox', { name: 'Bước 1: Viết kịch bản' }).click()
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '25')
  await shot(page, 'task-1-chi-tiet')
  await page.getByRole('button', { name: 'Đóng', exact: true }).click()
  await expect(card(page)).toContainText('25%')
  await shot(page, 'task-2-the')
})

test('ticked one after another quickly, unticked, added and taken out', async ({ page }) => {
  await openBoard(page, ['A', 'B', 'C'])
  await card(page).click()
  for (const n of ['1: A', '2: B', '3: C']) await page.getByRole('checkbox', { name: `Bước ${n}` }).click()
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '100')
  await page.getByPlaceholder('Thêm bước 4').fill('D')
  await page.keyboard.press('Enter')
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '75')
  await expect(page.getByTitle('Bước này chiếm 25%')).toHaveCount(4)
  await page.getByRole('checkbox', { name: 'Bước 1: A' }).click()
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '50')
  await page.getByRole('button', { name: 'Xóa bước 1' }).click()
  await expect(bar(page)).toHaveAttribute('aria-valuenow', '67')
  await expect(page.getByRole('checkbox', { name: 'Bước 1: B' })).toBeChecked()
})

test('who does not work on the task reads the steps only; no steps, no progress', async ({ page }) => {
  await openBoard(page, ['A', 'B'], false)
  await card(page).click()
  await expect(page.getByRole('checkbox', { name: 'Bước 1: A' })).toBeDisabled()
  await expect(page.getByPlaceholder('Thêm bước 3')).toHaveCount(0)
})

test('steps are written while the task is created', async ({ page }) => {
  const created = await openBoard(page, [])
  await expect(card(page).getByRole('progressbar')).toHaveCount(0)
  await page.getByRole('button', { name: '+ Task' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Tiêu đề').fill('Task mới')
  await form.getByPlaceholder('Thêm bước 1').fill('Chuẩn bị')
  await page.keyboard.press('Enter')
  await form.getByPlaceholder('Thêm bước 2').fill('Làm')
  await shot(page, 'task-3-tao')
  await form.getByRole('button', { name: 'Tạo task' }).click()
  await expect.poll(() => created.length).toBe(1)
  expect(created[0]).toMatchObject({ title: 'Task mới', steps: ['Chuẩn bị', 'Làm'] })
})
