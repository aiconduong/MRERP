import { test, expect, type Page } from '@playwright/test'

// User 27/11/2026: instead of "Chưa có … Liên hệ CEO hoặc Admin", every creator picks who handles a step nobody can
// decide; the route then follows Cài đặt.
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const people = [{ uuid: 'p1', code: 'HRA01', name: 'Hà HR' }, { uuid: 'p2', code: 'OTH01', name: 'Oanh' }]
const step = (key: string, label: string, i: number, skipped = false) => ({ step: i, key, label, skipped, people: [] })
const routes = {
  other: [step('leader', 'Leader xác nhận', 0), step('treasurer', 'Thủ quỹ kiểm tra', 1), step('ceo', 'CEO đồng ý', 2), step('chief', 'Kế toán trưởng duyệt cuối', 3)],
  signature: [step('leader', 'Leader xác nhận', 0), step('treasurer', 'Thủ quỹ kiểm tra', 1), step('ceo', 'CEO đồng ý', 2), step('chief', 'Kế toán trưởng duyệt cuối', 3)],
  purchase: [step('leader', 'Leader nhận xét', 0), step('buyer', 'Bộ phận mua gửi báo giá', 1), step('leader_quote', 'Leader xác nhận báo giá', 2),
    step('purchase_head', 'Trưởng bộ phận mua xác nhận', 3), step('ceo', 'CEO duyệt chủ trương', 4), step('receive', 'Kế toán nhận, chuẩn bị nguồn tiền', 5)],
  payment: [],
}
const missing_steps_by_kind = {
  other: [{ key: 'leader', label: 'Leader xác nhận', text: 'Team của bạn chưa có Leader.' }],
  signature: [{ key: 'leader', label: 'Leader xác nhận', text: 'Team của bạn chưa có Leader.' }],
  purchase: [{ key: 'leader', label: 'Leader nhận xét', text: '' }, { key: 'purchase_head', label: 'Trưởng bộ phận mua xác nhận', text: '' },
    { key: 'receive', label: 'Kế toán nhận, chuẩn bị nguồn tiền', text: '' }],
  payment: [], purchase_no_buyer: [{ key: 'buyer', label: 'Bộ phận mua gửi báo giá', text: '' }],
}

async function setup(page: Page) {
  const posts: string[] = []
  await page.route('**/api/**', async route => {
    const req = route.request(), p = new URL(req.url()).pathname
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'other', display_name: 'Oanh', employee_code: 'OTH01', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: {
      resource_types: [], route: routes.other, missing: ['Team của bạn chưa có Leader.'], routes, missing_by_kind: {}, missing_steps_by_kind,
      stand_in_people: people, categories: [], payable: [], pending_lock: 0, team_name: 'Beta', stock_connected: false,
      can_view_archive: false, can_manage_settings: false, can_delegate: false, todo_count: 0, sees_others: false } })
    if (p === '/api/v1/approvals/requests/' && req.method() === 'POST') { posts.push(req.postData() ?? ''); return route.fulfill({ status: 400, json: { detail: 'stop', errors: {} } }) }
    if (p === '/api/v1/approvals/requests/') return route.fulfill({ json: { count: 0, next: null, results: [] } })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  // Phones: the sidebar is behind the menu button (UI overhaul 02/12/2026).
  if (await page.getByRole('button', { name: 'Mở menu' }).isVisible()) await page.getByRole('button', { name: 'Mở menu' }).click()
  await page.getByRole('button', { name: 'Yêu cầu', exact: true }).click()
  await page.getByRole('button', { name: 'Tạo yêu cầu' }).click()
  return posts
}

for (const width of [1280, 375]) test(`at ${width}px: one picker covers every empty step, not "Liên hệ CEO hoặc Admin"`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  const posts = await setup(page)
  await page.getByRole('button', { name: /Duyệt chủ trương/ }).click()
  await expect(page.getByText('Liên hệ CEO hoặc Admin')).toHaveCount(0)
  await expect(page.getByText('Chưa có nhóm hàng')).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveCount(1)  // one box only
  await expect(page.locator('.rq-standins')).toContainText('Leader nhận xét, Bộ phận mua gửi báo giá, Trưởng bộ phận mua xác nhận, Kế toán nhận, chuẩn bị nguồn tiền')
  await expect(page.getByRole('button', { name: 'Gửi yêu cầu' })).toBeDisabled()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `../../../output/mockups/yeu-cau-chon-nguoi-${width}.png`, fullPage: true })

  // Prod 27/11: no item group → the form must not send category="" ("Must be a valid UUID.").
  await page.getByLabel('Người xử lý thay').selectOption('p1')
  await page.getByLabel('Ngày cần hàng').fill('2030-01-10')
  await page.getByRole('button', { name: 'Bình thường' }).click()
  await page.getByLabel('Nội dung').fill('Mua màn hình')
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).not.toMatch(/name="category"/)
  expect(posts[0]).toMatch(/name="stand_in"\s+p1/)
  posts.length = 0

  await page.getByRole('button', { name: /^Khác/ }).click()
  await page.getByLabel('Người xử lý thay').selectOption('p1')
  await page.getByLabel('Ngày cần xử lý').fill('2030-01-10')
  await page.getByRole('button', { name: 'Bình thường' }).click()
  await page.getByLabel('Nội dung').fill('Gia hạn ChatGPT')
  await page.locator('.rq-drop input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toMatch(/name="stand_in"\s+p1/)
})
