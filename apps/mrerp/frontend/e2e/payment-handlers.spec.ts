import { test, expect, type Page } from '@playwright/test'

// User 01/12/2026: "ở yêu cầu đề nghị thanh toán thay vì chỉ chọn 1 người để xử lý, hãy cho chọn y hệt như trong phần
// cài đặt này … ngoại trừ leader và CEO". Every position of Cài đặt, filled with its holders; empty ones must be picked.
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const P = (uuid: string, code: string, name: string) => ({ uuid, code, name })
const tpm = P('tpm', 'MRE010', 'Trưởng Mua'), kttt = P('kttt', 'MRE011', 'KT Thanh Toán'), ktt = P('ktt', 'MRE012', 'KT Trưởng')
const tl = P('tl', 'MRE013', 'Trợ Lý'), tq = P('tq', 'MRE002', 'Lê Thu Hương'), hoa = P('hoa', 'MRE020', 'Hoa'), tq2 = P('tq2', 'MRE021', 'Thủ Quỹ Hai')
const people = [tq, tpm, kttt, ktt, tl, hoa, tq2]
const step = (key: string, label: string, i: number, who: typeof people = [], skipped = false) => ({ step: i, key, label, skipped, people: who })
const payment = [step('leader', 'Leader bộ phận', 0, [P('ld', 'MRE005', 'Leader Lan')]), step('purchase_head', 'Trưởng bộ phận mua xác nhận', 1, [tpm]),
  step('payment_acc', 'Kế toán thanh toán kiểm chứng từ', 2, [kttt]), step('general_acc', 'Kế toán tổng hợp kiểm tra', 3),
  step('chief', 'Kế toán trưởng duyệt', 4, [ktt]), step('assistant', 'Trợ lý kiểm tra', 5, [tl]), step('ceo', 'CEO duyệt thanh toán', 6, [P('ceo', 'MRE001', 'Lưu Hữu Quý')]),
  step('cashier', 'Thủ quỹ chi tiền', 7, [tq]), step('lock', 'Kế toán trưởng khoá hoàn tất', 8, [ktt])]
const row = (r: string, label: string, who: typeof people, most = 1) => ({ row: r, label, skipped: false, most, people: who })
const payment_rows = [row('purchase_head', 'Trưởng bộ phận mua xác nhận', [tpm]), row('payment_acc', 'Kế toán thanh toán kiểm chứng từ', [kttt]),
  row('general_acc', 'Kế toán tổng hợp kiểm tra', []), row('chief', 'Kế toán trưởng duyệt', [ktt]), row('assistant', 'Trợ lý kiểm tra', [tl], 5),
  row('cashier', 'Thủ quỹ chi tiền', [tq], 2)]

async function setup(page: Page) {
  const posts: string[] = []
  await page.route('**/api/**', async route => {
    const req = route.request(), p = new URL(req.url()).pathname
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'staff', display_name: 'Nhân viên', employee_code: 'MRE030', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: {
      resource_types: [], route: [], missing: [], routes: { payment, other: [], signature: [], purchase: [] }, missing_by_kind: {},
      missing_steps_by_kind: { payment: [{ key: 'general_acc', label: 'Kế toán tổng hợp kiểm tra', text: '' }] }, stand_in_people: people, payment_rows,
      categories: [], payable: [], pending_lock: 0, team_name: 'Alpha', stock_connected: false,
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
  await page.getByRole('button', { name: /Đề nghị thanh toán/ }).click()
  return posts
}

for (const width of [1280, 375]) test(`at ${width}px: every position like Cài đặt, filled; empty ones block sending`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 })
  const posts = await setup(page)
  const box = page.getByRole('region', { name: 'Người xử lý' })
  await expect(box.locator('.rq-line > strong')).toHaveText(['Leader', 'Trưởng bộ phận mua', 'Kế toán thanh toán', 'Kế toán tổng hợp', 'Kế toán trưởng', 'Trợ lý', 'CEO', 'Thủ quỹ'])
  await expect(box).toContainText('Leader Lan · MRE005')        // the creator's Leader, fixed
  await expect(box).toContainText('Lưu Hữu Quý · MRE001')       // CEO, fixed
  await expect(box.getByLabel('Trưởng bộ phận mua')).toHaveValue('tpm')  // filled from Cài đặt
  await expect(box.getByLabel('Kế toán tổng hợp')).toHaveValue('')
  await expect(box).toContainText('Lê Thu Hương · MRE002')
  await expect(page.locator('.rq-standins')).toHaveCount(0)      // no single "Người xử lý thay" box any more
  await expect(page.getByRole('button', { name: 'Gửi yêu cầu' })).toBeDisabled()
  await expect(box).toContainText('Chọn người cho: Kế toán tổng hợp')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)

  await box.getByLabel('Kế toán tổng hợp').selectOption('hoa')
  await box.getByLabel('Trưởng bộ phận mua').selectOption('hoa')
  await box.getByLabel('Thêm Thủ quỹ').selectOption('tq2')
  await page.getByPlaceholder('0 ₫').fill('1500000')
  await page.getByLabel('Ngày cần thanh toán').fill('2030-01-10')
  await page.getByRole('button', { name: 'Bình thường' }).click()
  await page.getByLabel('Nội dung').fill('Thanh toán mực in')
  await page.locator('.rq-drop input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  if (width === 1280) await page.screenshot({ path: '../../../output/mockups/de-nghi-thanh-toan-chon-nguoi.png', fullPage: true })
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect.poll(() => posts.length).toBe(1)
  const sent = posts[0].match(/name="handlers"\r?\n\r?\n(.*)\r?\n/)?.[1] ?? ''
  expect(JSON.parse(sent)).toEqual({ purchase_head: ['hoa'], payment_acc: ['kttt'], general_acc: ['hoa'], chief: ['ktt'], assistant: ['tl'], cashier: ['tq', 'tq2'] })
  expect(posts[0]).not.toMatch(/name="stand_in"/)
})
