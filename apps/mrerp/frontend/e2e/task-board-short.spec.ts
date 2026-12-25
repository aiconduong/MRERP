import { expect, test, type Page } from '@playwright/test'

// ADR-0192 (24/12/2026): one board without the To do tab, filters by role and due day, files and links in the form, the menu's edge button and the phone bar.
const people = ['Lê Minh An', 'Trần Thu Bình', 'Phạm Quốc Cường'].map((full_name, i) => ({ id: `p${i}`, full_name, username: `DEMO0${i}`, position: 'Ads', department_name: 'EDU' }))
const day = (plus: number) => new Date(Date.now() + 7 * 3600_000 + plus * 86400_000).toISOString().slice(0, 10)
const who = (...n: number[]) => n.map(i => ({ user_id: people[i].id, full_name: people[i].full_name, username: people[i].username }))
const task = (id: string, title: string, x: object = {}) => ({ id, title, description: null, status: 'todo', priority: 'normal', due_date: null, created_by: 'p0', creator_name: people[0].full_name, group_id: null, type_id: null, custom_fields: {}, steps: [],
  created_at: '2026-12-22T01:00:00Z', updated_at: '2026-12-22T01:00:00Z', comment_count: 0, attachment_count: 0, assignees: who(0), is_creator: true, is_assignee: true, awaits_me: false, ...x })
const tasks = [
  task('a', 'Việc trễ', { due_date: day(-1) }), task('b', 'Việc hôm nay', { due_date: day(0), status: 'in_progress' }), task('c', 'Giao Bình', { assignees: who(0, 1), due_date: day(3) }),
  task('d', 'Chờ tôi duyệt', { status: 'review', created_by: 'p1', creator_name: people[1].full_name, assignees: who(1), is_creator: false, is_assignee: false, awaits_me: true, group_id: 'g1' }), task('e', 'Đã xong', { status: 'done', due_date: day(-3) }),
]

async function open(page: Page, width = 1366, failFile = false) {
  const sent: { created: any[]; uploads: number } = { created: [], uploads: 0 }
  await page.setViewportSize({ width, height: 780 })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method()
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'demo', display_name: people[0].full_name, employee_code: 'DEMO00', employee_uuid: 'p0', capabilities: [] } })
    if (path === '/api/v1/taskboard/people/') return route.fulfill({ json: people })
    if (path === '/api/v1/taskboard/groups/') return route.fulfill({ json: [{ id: 'g1', name: 'App công ty', icon: '📋', color: '#3b82f6', category: 'work', my_role: 'owner', member_count: 2, task_count: 1 }] })
    if (path === '/api/v1/taskboard/groups/g1/') return route.fulfill({ json: { id: 'g1', name: 'App công ty', icon: '📋', color: '#3b82f6', category: 'work', my_role: 'owner', members: [{ user_id: 'p0', full_name: people[0].full_name, username: people[0].username, role: 'owner' }], types: [] } })
    if (path === '/api/v1/taskboard/groups/g1/members/' && method === 'POST') return route.fulfill({ json: { ok: true } })
    if (path === '/api/v1/docs/' || path.startsWith('/api/v1/docs/')) return route.fulfill({ json: [{ id: 'd1', title: 'Mẫu kịch bản' }] })
    if (path === '/api/v1/taskboard/tasks/' && method === 'POST') { sent.created.push(route.request().postDataJSON()); return route.fulfill({ json: { ...tasks[0], id: 'new', attachments: [], comments: [] } }) }
    if (path === '/api/v1/taskboard/tasks/new/attachments/') { sent.uploads++; return failFile ? route.fulfill({ status: 400, json: { detail: 'Hỏng' } }) : route.fulfill({ json: { id: 'f', original_name: 'a.pdf', url: '#' } }) }
    if (path === '/api/v1/taskboard/tasks/') return route.fulfill({ json: tasks })
    if (/\/tasks\/[a-e]\/$/.test(path)) return route.fulfill({ json: { ...tasks.find(t => path.endsWith(`/${t.id}/`))!, attachments: [], comments: [], is_subscribed: false } })
    if (path.startsWith('/api/v1/taskboard/')) return route.fulfill({ json: [] })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  return sent
}
const cards = (page: Page) => page.getByRole('button', { name: /^Mở task/ })
const names = async (page: Page) => (await cards(page).evaluateAll(l => l.map(x => x.getAttribute('aria-label')!.replace('Mở task ', '')))).sort()

test('no To do tab; whose work and due day filter together, counting open work only', async ({ page }) => {
  await open(page); await page.goto('/?workspace=taskboard'); await expect(cards(page)).toHaveCount(5)
  await expect(page.getByRole('tab', { name: 'To do' })).toHaveCount(0)
  const side = page.getByRole('complementary', { name: 'Nhóm tác vụ' }), due = page.getByRole('group', { name: 'Hạn', exact: true })
  await expect(side.getByRole('button', { name: /^Tất cả/ })).toHaveText('Tất cả4')
  await expect(due.getByRole('button', { name: /^Quá hạn/ })).toHaveText('Quá hạn1')
  await side.getByRole('button', { name: /^Tôi làm/ }).click(); expect(await names(page)).toEqual(['Việc hôm nay', 'Việc trễ', 'Đã xong'].sort())
  await due.getByRole('button', { name: /^Quá hạn/ }).click(); expect(await names(page)).toEqual(['Việc trễ'])
  await side.getByRole('button', { name: /^Tôi giao/ }).click(); await expect(cards(page)).toHaveCount(0)
  await due.getByRole('button', { name: /^7 ngày/ }).click(); expect(await names(page)).toEqual(['Giao Bình'])
  await due.getByRole('button', { name: /^7 ngày/ }).click(); await side.getByRole('button', { name: /^Chờ duyệt/ }).click(); expect(await names(page)).toEqual(['Chờ tôi duyệt'])
})

test('an old To do notification opens the task', async ({ page }) => {
  await open(page); await page.goto('/?workspace=taskboard&todo=b')
  await expect(page.getByRole('complementary', { name: 'Chi tiết task' })).toContainText('Việc hôm nay')
})

for (const width of [1366, 390]) test(`the form gives the task to people, with a document, a link and a file (${width}px)`, async ({ page }) => {
  const sent = await open(page, width); await page.goto('/?workspace=taskboard'); await page.getByRole('button', { name: '+ Task' }).click()
  const form = page.getByRole('dialog'), list = page.getByRole('listbox', { name: 'Giao cho' })
  await form.getByLabel('Tiêu đề').fill('Quay video'); await form.getByRole('combobox', { name: 'Giao cho' }).click(); await expect(list.getByRole('option')).toHaveCount(2)
  await list.getByRole('option', { name: /Trần Thu Bình/ }).click()
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await expect(form.getByLabel('Tiêu đề')).toHaveValue('Quay video')
  await form.getByRole('button', { name: 'Tài liệu', exact: true }).click(); await form.getByRole('button', { name: 'Mẫu kịch bản' }).click()
  await form.getByRole('button', { name: 'Link', exact: true }).click(); const link = form.getByLabel('Link đính kèm')
  await link.fill('javascript:alert(1)'); await page.keyboard.press('Enter'); await expect(form.getByRole('button', { name: /^Gỡ / })).toHaveCount(1)
  await link.fill('drive.google.com/a'); await page.keyboard.press('Enter')
  await form.getByLabel('Chọn tệp').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }); await expect(form.getByRole('button', { name: /^Gỡ / })).toHaveCount(3)
  await form.getByRole('button', { name: 'Tạo task' }).click(); await expect(form).toHaveCount(0)
  expect(sent.created).toHaveLength(1); expect(sent.uploads).toBe(1)
  expect(sent.created[0]).toMatchObject({ title: 'Quay video', assignee_ids: ['p1'], attachments_add: [{ kind: 'doc', document_id: 'd1' }, { kind: 'link', url: 'https://drive.google.com/a' }] })
})

test('a file that fails is named and the task is not made twice', async ({ page }) => {
  const sent = await open(page, 1366, true); await page.goto('/?workspace=taskboard'); await page.getByRole('button', { name: '+ Task' }).click()
  const form = page.getByRole('dialog'); await form.getByLabel('Tiêu đề').fill('X'); await form.getByLabel('Chọn tệp').setInputFiles({ name: 'hong.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
  await form.getByRole('button', { name: 'Tạo task' }).click(); await expect(page.getByText('Chưa tải được: hong.pdf')).toBeVisible(); await expect(form).toHaveCount(0); expect(sent.created).toHaveLength(1)
})

test('the menu folds via its middle-edge button and stays folded under the mouse', async ({ page }) => {
  await open(page); await page.goto('/?workspace=taskboard'); const menu = page.locator('#erp-sidebar'), width = async () => Math.round((await menu.boundingBox())!.width)
  const checkCentered = async (btnName: string) => {
    const m = (await menu.boundingBox())!, b = (await page.getByRole('button', { name: btnName, exact: true }).boundingBox())!
    expect(Math.abs((b.y + b.height / 2) - (m.y + m.height / 2))).toBeLessThanOrEqual(2)
  }
  await checkCentered('Thu gọn menu')
  await page.getByRole('button', { name: 'Thu gọn menu', exact: true }).click(); await page.mouse.move(800, 600); await expect.poll(width).toBe(56)
  await checkCentered('Mở rộng menu')
  await page.mouse.move(40, 300); await page.waitForTimeout(400); expect(await width()).toBe(56)
  await page.reload(); await expect.poll(width).toBe(56)
  await page.getByRole('button', { name: 'Mở rộng menu', exact: true }).click(); await page.mouse.move(800, 600); await page.waitForTimeout(400); expect(await width()).toBe(242)
})

for (const width of [360, 390, 600]) test(`the phone bar and the menu sheet (${width}px)`, async ({ page }) => {
  await open(page, width); await page.goto('/?workspace=taskboard'); const bar = page.getByRole('navigation', { name: 'Mở nhanh' }), menu = page.locator('#erp-sidebar'), title = page.locator('header h1')
  await expect(bar.getByRole('button', { name: 'Task' })).toHaveAttribute('aria-current', 'page'); await expect(menu).toBeHidden()
  await bar.getByRole('button', { name: 'Mở menu' }).click(); await expect(menu).toBeInViewport({ ratio: 1 }); await page.keyboard.press('Escape'); await expect(menu).toBeHidden()
  await bar.getByRole('button', { name: 'Mở menu' }).click(); await menu.getByRole('button', { name: 'Lịch', exact: true }).click(); await expect(title).toHaveText('Lịch'); await expect(menu).toBeHidden()
  await bar.getByRole('button', { name: 'Task' }).click(); await expect(title).toHaveText('Quản lý Task')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('filter combobox keeps panel open and assignee combobox searches without diacritics', async ({ page }) => {
  await open(page); await page.goto('/?workspace=taskboard')
  await page.getByRole('button', { name: 'Bộ lọc' }).click()
  const panel = page.getByRole('group', { name: 'Bộ lọc' })
  const workerInput = panel.getByRole('combobox', { name: 'Người làm' })
  await workerInput.click()
  await page.getByRole('listbox', { name: 'Người làm' }).getByRole('option', { name: 'Trần Thu Bình' }).click()
  await expect(panel).toBeVisible()
  expect(await names(page)).toEqual(['Chờ tôi duyệt', 'Giao Bình'])
  await workerInput.pressSequentially('an')
  await expect(workerInput).toHaveValue('an')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '+ Task' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Giao cho' }).fill('binh')
  await expect(page.getByRole('listbox', { name: 'Giao cho' }).getByRole('option', { name: /Trần Thu Bình/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await form.getByRole('button', { name: 'Hủy' }).click()

  await page.getByRole('button', { name: /App công ty/ }).click()
  await page.getByRole('button', { name: 'Nhóm này' }).click()
  await page.getByRole('button', { name: 'Thành viên' }).click()
  const addInput = page.getByRole('dialog').getByRole('combobox', { name: 'Thêm thành viên' })
  await addInput.click()
  await page.getByRole('listbox', { name: 'Thêm thành viên' }).getByRole('option', { name: /Trần Thu Bình/ }).click()
  await expect(addInput).toBeFocused()
})

test('editing task keeps extra assignee without duplicating when adding more', async ({ page }) => {
  await open(page)
  await page.route('**/api/v1/taskboard/tasks/b/', route => route.fulfill({ json: { ...tasks[1], assignees: [{ user_id: 'old-1', full_name: 'Người Cũ', username: 'OLD1' }], attachments: [], comments: [], is_subscribed: false } }))
  await page.goto('/?workspace=taskboard&todo=b')
  await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: 'Giao cho' }).click()
  const list = page.getByRole('listbox', { name: 'Giao cho' })
  await list.getByRole('option', { name: /Trần Thu Bình/ }).click()
  await list.getByRole('option', { name: /Phạm Quốc Cường/ }).click()
  await page.keyboard.press('Escape')
  await expect(form.getByRole('button', { name: 'Bỏ Người Cũ' })).toHaveCount(1)
  await expect(form.getByRole('button', { name: 'Bỏ Trần Thu Bình' })).toHaveCount(1)
  await expect(form.getByRole('button', { name: 'Bỏ Phạm Quốc Cường' })).toHaveCount(1)
})

test('add-member combobox stays in place when adding in task detail and members modal', async ({ page }) => {
  await open(page)
  await page.route('**/api/v1/taskboard/tasks/b/assignees/', route => {
    const { user_id } = route.request().postDataJSON() as { user_id: string }
    const p = people.find(x => x.id === user_id)!
    return route.fulfill({ json: { ...tasks[1], assignees: [...tasks[1].assignees, { user_id: p.id, full_name: p.full_name, username: p.username }], attachments: [], comments: [], is_subscribed: false } })
  })
  await page.goto('/?workspace=taskboard&todo=b')
  const detail = page.getByRole('complementary', { name: 'Chi tiết task' })
  const detailInput = detail.getByRole('combobox', { name: 'Thêm thành viên' })
  await detailInput.click()
  const detailBeforeY = (await detailInput.boundingBox())!.y
  await page.getByRole('listbox', { name: 'Thêm thành viên' }).getByRole('option', { name: /Trần Thu Bình/ }).click()
  await expect(detail.getByText('Người thực hiện (2)')).toBeVisible()
  const detailAfterY = (await detailInput.boundingBox())!.y
  expect(Math.abs(detailAfterY - detailBeforeY)).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: /App công ty/ }).click()
  await page.getByRole('button', { name: 'Nhóm này' }).click()
  await page.getByRole('button', { name: 'Thành viên' }).click()
  const modal = page.getByRole('dialog')
  const modalInput = modal.getByRole('combobox', { name: 'Thêm thành viên' })
  await modalInput.click()
  const modalBeforeY = (await modalInput.boundingBox())!.y
  await page.getByRole('listbox', { name: 'Thêm thành viên' }).getByRole('option', { name: /Trần Thu Bình/ }).click()
  await expect(modal.getByText('App công ty · 2 thành viên')).toBeVisible()
  const modalAfterY = (await modalInput.boundingBox())!.y
  expect(Math.abs(modalAfterY - modalBeforeY)).toBeLessThanOrEqual(2)
})
