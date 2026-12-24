import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

// ADR-0093 Yêu cầu: menu item, kind-driven form, one decision per round, finance-only archive with a detail dialog.
const root = path.resolve(process.cwd(), '.impeccable/review')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
type Role = 'staff' | 'leader' | 'finance'

function detail(overrides: Record<string, unknown> = {}) {
  return {
    uuid: 'r1', code: 'YC-0001', title: 'ChatGPT × 3', kind: 'payment_request', kind_label: 'Đề nghị chi tiền', group: 'resource', group_label: 'Tài nguyên',
    resource_type: { uuid: 't', code: 'chatgpt', name: 'ChatGPT', is_active: true, sort: 60 }, quantity: 3, amount: 1500000, due_date: '2026-11-20', level: 'high',
    content: 'Gia hạn ChatGPT', requester: { uuid: 'e1', code: 'STF01', name: 'Nguyễn Minh Anh' }, team_name: 'Alpha', status: 'in_review', status_label: 'Đang duyệt',
    current_step: 0, step_label: 'Leader xác nhận', round: 1, rejected_step: null, sent_at: '2026-11-19T03:12:00Z', closed_at: null, version: 1, file_count: 1,
    files: [{ uuid: 'f1', name: 'bao-gia.png', size: 68, content_type: 'image/png', round: 1, download_url: '/api/v1/approvals/files/f1/download/', preview_url: '/api/v1/approvals/files/f1/preview/' }],
    decisions: [], actors: [{ uuid: 'l1', code: 'LDR01', name: 'Leader Demo' }], can_decide: false, can_resubmit: false, can_cancel: true,
    // Fields added by ADR-0100/0104 (purchase and payment flows); the drawer reads all of them.
    step_labels: ['Leader xác nhận', 'Thủ quỹ kiểm tra', 'CEO đồng ý', 'Kế toán trưởng duyệt cuối'], can_return: false, can_refuse: false, can_add_quote: false, can_pay: false, can_delete: false,
    category: null, parent: null, payments: [], quotes: [], max_quotes: 3, voucher_no: '', already_paid: false, signer: null,
    my_decision: null, blocked_by_other_step: false, sla_used_minutes: 10, sla_limit_minutes: 480, next_reminder_at: '2026-11-19T05:12:00Z', ...overrides,
  }
}

const ROUTE = ['Leader xác nhận', 'Thủ quỹ kiểm tra', 'CEO đồng ý', 'Kế toán trưởng duyệt cuối'].map((label, step) => ({ step, key: ['leader', 'cashier', 'ceo', 'final'][step], label, people: [], skipped: false }))
const person = (n: number) => ({ uuid: `p${n}`, code: `DEMO${n}`, name: `Người ${n}` })
const steps = (list: [string, string, number?, boolean?][]) => list.map(([key, label, people = 1, skipped = false], step) => ({ step, key, label, skipped, people: Array.from({ length: people }, (_, i) => person(step * 10 + i + 1)) }))
const BUY_MATERIAL = steps([['leader', 'Leader duyệt', 3], ['boss', 'Sếp duyệt'], ['hr_pay', 'HCNS chuyển khoản, up bill']])
const BUY_DEVICE = steps([['leader', 'Leader duyệt', 0, true], ['hr_check', 'HCNS kiểm tra'], ['boss', 'Sếp duyệt'], ['hr_pay', 'HCNS mua, up bill']])
const BUY_OTHER = steps([['hr_pay', 'HCNS chuyển khoản, up bill']])
const INTERNAL = steps([['ceo', 'CEO duyệt'], ['boss', 'Sếp duyệt']])

async function setup(page: Page, role: Role, { request = {}, options = {} }: { request?: Record<string, unknown>; options?: Record<string, unknown> } = {}) {
  // The fixture requests are dated 19/11/2026 and the archive opens on the current month: pin the clock to that month.
  await page.clock.install({ time: new Date('2026-11-20T09:00:00+07:00') })
  const writes: { path: string; body: unknown }[] = []
  let item = detail(role === 'leader' ? { can_decide: true, can_return: true, can_cancel: false, ...request } : request)
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: role, display_name: 'Demo', employee_code: 'DEMO01', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: {
      creatable: ['buy_material', 'buy_device', 'buy_other', 'advance', 'doc_sign', 'proposal', 'general'],
      limits: { buy_material: 500000, buy_device: 500000, buy_admin: 500000, buy_other: 0 }, signer_options: ['ceo', 'director'],
      resource_types: [{ uuid: 't', code: 'chatgpt', name: 'ChatGPT', is_active: true, sort: 60 }, { uuid: 'v', code: 'via', name: 'Via', is_active: true, sort: 20 }],
      route: INTERNAL,
      routes: { buy_material: BUY_MATERIAL, buy_device: BUY_DEVICE, buy_other: BUY_OTHER, doc_sign: INTERNAL, proposal: INTERNAL, general: INTERNAL, purchase: ROUTE, payment: ROUTE, signature: ROUTE }, missing_by_kind: {}, missing_steps_by_kind: {}, categories: [], payable: [], pending_lock: 0, stand_in_people: [],
      missing: [], team_name: 'Alpha', stock_connected: false, can_view_archive: role === 'finance', can_manage_settings: false, can_delegate: false,
      todo_count: role === 'leader' ? 1 : 0, sees_others: role !== 'staff', ...options } })
    if (p === '/api/v1/approvals/requests/' && req.method() === 'POST') { writes.push({ path: p, body: req.postData() }); return route.fulfill({ status: 201, json: item }) }
    if (p === '/api/v1/approvals/requests/') {
      const scope = url.searchParams.get('scope')
      const rows = scope === 'todo' ? (role === 'leader' && item.status === 'in_review' && item.current_step === 0 ? [item] : []) : [item]
      return route.fulfill({ json: { count: rows.length, next: null, results: rows } })
    }
    if (p === '/api/v1/approvals/requests/r1/decide/') {
      const body = req.headers()['content-type']?.startsWith('multipart/') ? req.postData() : req.postDataJSON(); writes.push({ path: p, body })
      item = detail({ status: 'rejected', status_label: 'Bị từ chối · chờ bổ sung', rejected_step: 0, version: 2, can_cancel: false,
        my_decision: { round: 1, step: 0, step_label: 'Leader xác nhận', action: 'reject', via: 'direct', delegation_day: null, actor: { uuid: 'me', code: 'LDR01', name: 'Leader Demo' }, note: body.note, created_at: '2026-11-19T03:20:00Z' },
        decisions: [{ round: 1, step: 0, step_label: 'Leader xác nhận', action: 'reject', via: 'direct', delegation_day: null, actor: { uuid: 'me', code: 'LDR01', name: 'Leader Demo' }, note: body.note, created_at: '2026-11-19T03:20:00Z' }] })
      return route.fulfill({ json: item })
    }
    if (p === '/api/v1/approvals/requests/r1/') return route.fulfill({ json: item })
    if (p === '/api/v1/approvals/archive/') return route.fulfill({ json: {
      summary: { by_kind: [{ kind: 'payment_request', label: 'Đề nghị chi tiền', count: 1, amount: 1500000 }, { kind: 'payment_approval', label: 'Phê duyệt thanh toán', count: 0, amount: null }, { kind: 'signature', label: 'Trình ký', count: 0, amount: null }, { kind: 'other', label: 'Khác', count: 0, amount: null }],
        by_group: [{ group: 'need', label: 'Nhu yếu phẩm', count: 0, amount: null }, { group: 'device', label: 'Thiết bị', count: 0, amount: null }, { group: 'resource', label: 'Tài nguyên', count: 1, amount: 1500000 }],
        resources: [{ code: 'chatgpt', name: 'ChatGPT', quantity: 3 }], years: [2026] },
      calendar: [{ key: 19, count: 1, tone: 'open' }], results: [item], truncated: false } })
    if (p === '/api/v1/approvals/files/f1/preview/') return route.fulfill({ body: PNG, contentType: 'image/png' })
    return route.fulfill({ status: 403, json: { detail: 'No fixture' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Yêu cầu', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Yêu cầu' })).toBeVisible()
  return writes
}

const openForm = (page: Page) => page.getByRole('button', { name: 'Tạo yêu cầu' }).click()
const routePanel = (page: Page) => page.getByRole('complementary', { name: 'Đơn này sẽ đi' })
const send = (page: Page) => page.getByRole('button', { name: 'Gửi yêu cầu' })
const attach = (page: Page, name: string) => page.locator('.rq-drop input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: PNG })
/** One field of the multipart body that was posted. */
const field = (body: unknown, name: string) => String(body).match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1]

test('Nhân sự: chỉ một danh sách, form đổi theo nhóm, trình ký gửi đúng người duyệt', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await expect(page.getByRole('tab', { name: 'Yêu cầu của tôi' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Lưu trữ' })).toHaveCount(0)
  await openForm(page)
  const kinds = page.getByRole('group', { name: 'Loại yêu cầu' }).getByRole('button')
  await expect(page.getByRole('button', { name: 'Chi tiền', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(kinds).toHaveText([/^Nguyên liệu/, /^Thiết bị/, /^Khoản khác/])  // no Đồ dùng hành chính for this person, never tạm ứng
  await expect(page.getByLabel('Ngày cần', { exact: true })).toBeVisible()
  await expect(page.getByText('Mức độ')).toHaveCount(0)

  await page.getByRole('button', { name: 'Trình ký, đề xuất' }).click()
  await expect(kinds).toHaveText([/^Ký văn bản/, /^Đề xuất chủ trương/, /^Khác/])
  await expect(page.getByLabel('Số tiền (₫)')).toHaveCount(0)
  await expect(routePanel(page).getByText('Chọn người duyệt')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await expect(page.getByText('Thiếu người duyệt, văn bản cần ký.')).toBeVisible()
  await page.getByRole('button', { name: 'Sếp duyệt' }).click()
  await expect(routePanel(page).getByRole('listitem')).toHaveText([/Sếp duyệt/])
  await page.getByRole('button', { name: 'CEO', exact: true }).click()
  await expect(routePanel(page).getByRole('listitem')).toHaveText([/CEO duyệt/])
  await page.getByRole('button', { name: 'Sếp duyệt' }).click()
  await attach(page, 'hop-dong.png')
  await send(page).click()
  await expect(page.getByText('Chọn ngày.')).toBeVisible()
  await expect(page.getByText('Ghi nội dung.')).toBeVisible()
  expect(writes).toHaveLength(0)
  await page.getByLabel('Ngày cần xử lý').fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Trình hợp đồng thuê văn phòng')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'kind')).toBe('doc_sign')
  expect(field(writes[0].body, 'signer')).toBe('director')
  expect(field(writes[0].body, 'already_paid')).toBeUndefined()
})

test('Khung đường đi đổi theo loại và số tiền', async ({ page }) => {
  await setup(page, 'staff')
  await openForm(page)
  const panel = routePanel(page), rows = panel.getByRole('listitem')
  await expect(rows).toHaveText([/Leader duyệt\s*Người 1, Người 2 \+1/, /Sếp duyệt/, /HCNS chuyển khoản, up bill/])
  await page.getByLabel('Số tiền (₫)').fill('500000')
  await expect(rows.nth(1)).toContainText('Bỏ qua: trong mốc 500.000 ₫')
  await expect(panel).toContainText('500.000 ₫ trong mốc 500.000 ₫. Sếp và kế toán được báo.')
  await page.getByLabel('Số tiền (₫)').fill('500001')
  await expect(rows.nth(1)).not.toContainText('Bỏ qua')
  await expect(panel).toContainText('500.001 ₫ vượt mốc 500.000 ₫ nên lên Sếp duyệt.')
  await page.getByRole('button', { name: /^Thiết bị/ }).click()
  await expect(rows).toHaveText([/HCNS kiểm tra/, /Sếp duyệt/, /HCNS mua, up bill/])
  await page.getByRole('button', { name: /^Khoản khác/ }).click()
  await expect(rows).toHaveText([/HCNS chuyển khoản/])
  await expect(panel).toContainText('Không cần duyệt. Kế toán được báo.')
})

test('Bước thiếu người chỉ chặn khi đơn thật sự đi qua bước đó', async ({ page }) => {
  await setup(page, 'staff', { options: { missing_steps_by_kind: { buy_material: [{ key: 'boss', label: 'Sếp duyệt', text: 'Chưa có Sếp duyệt.' }] } } })
  await openForm(page)
  await page.getByLabel('Số tiền (₫)').fill('600000')
  await expect(page.getByText('Chưa có Sếp duyệt.')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await page.getByLabel('Số tiền (₫)').fill('400000')
  await expect(page.getByText('Chưa có Sếp duyệt.')).toHaveCount(0)
  await expect(send(page)).toBeEnabled()
})

test('Đã chi: bắt buộc bill, ngày đã chi không sau hôm nay, gửi already_paid', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await openForm(page)
  await expect(send(page)).toBeDisabled()
  await page.getByLabel('Số tiền (₫)').fill('450000')
  await expect(send(page)).toBeEnabled()
  await page.getByRole('button', { name: 'Tôi đã chi, xin trả lại' }).click()
  await expect(page.getByText('Chỉ dùng khi khẩn cấp. Phải gửi kèm bill mua. Bị từ chối thì bạn tự chịu khoản này.')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await expect(page.getByText('Thiếu bill mua.')).toBeVisible()
  await expect(routePanel(page)).toContainText('HCNS trả lại tiền, up bill')
  await attach(page, 'bill.png')
  await page.getByLabel('Nội dung').fill('Mua tên miền gấp')
  const date = page.getByLabel('Ngày đã chi')
  await expect(date).toHaveAttribute('max', '2026-11-20')
  expect(await date.getAttribute('min')).toBeNull()
  await date.fill('2026-11-21')
  await send(page).click()
  await expect(page.getByText('Ngày đã chi không sau hôm nay.')).toBeVisible()
  expect(writes).toHaveLength(0)
  await date.fill('2026-11-18')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'already_paid')).toBe('true')
  expect(field(writes[0].body, 'amount')).toBe('450000')
  expect(field(writes[0].body, 'signer')).toBeUndefined()
})

test('Chỉ dùng bàn phím vẫn điền và gửi được', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await openForm(page)
  await page.getByRole('button', { name: 'Chi tiền', exact: true }).focus()
  const reach = async (name: string | RegExp, role: 'button' | 'textbox' = 'button') => {
    const target = page.getByRole(role, { name })
    for (let i = 0; i < 15 && !(await target.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await reach(/^Thiết bị/)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: /^Thiết bị/ })).toHaveAttribute('aria-pressed', 'true')
  await reach('Số tiền (₫)', 'textbox')
  await page.keyboard.type('300000')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Ngày cần', { exact: true })).toBeFocused()
  await page.keyboard.type('01102030')
  await reach('Nội dung', 'textbox')
  await page.keyboard.type('Mua chuột')
  await page.keyboard.press('Tab')
  await expect(page.locator('.rq-drop input[type=file]')).toBeFocused()
  await reach('Gửi yêu cầu')
  await page.keyboard.press('Enter')
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'due_date')).toBe('2030-01-10')
  expect(field(writes[0].body, 'already_paid')).toBe('false')
})

test('Form không cuộn ngang ở 1280px và 375px', async ({ page }) => {
  await setup(page, 'staff')
  await openForm(page)
  await page.getByLabel('Số tiền (₫)').fill('450000')
  await page.getByLabel('Nội dung').click()
  fs.mkdirSync(root, { recursive: true })
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  await page.setViewportSize({ width: 1280, height: 800 })
  const form = (await page.locator('.rq-form').boundingBox())!, side = (await routePanel(page).boundingBox())!
  expect(Math.round(side.width)).toBe(320)
  expect(side.x).toBeGreaterThan(form.x + form.width)
  await expect(page.getByText(/^Đơn này sẽ đi: /)).toBeHidden()
  expect(await fits()).toBeTruthy()
  await page.screenshot({ path: path.join(root, 'official-requests-form-1280.png') })
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, 2000)
  await expect(send(page)).toBeInViewport()
  await expect(page.getByRole('heading', { name: 'Đơn này sẽ đi' })).toBeInViewport({ ratio: 1 })  // the panel sticks while the form scrolls
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByText('Đơn này sẽ đi: Leader duyệt, rồi HCNS chuyển khoản, up bill.')).toBeVisible()
  expect((await routePanel(page).boundingBox())!.y).toBeGreaterThan((await send(page).boundingBox())!.y)
  expect(await fits()).toBeTruthy()
  await page.screenshot({ path: path.join(root, 'official-requests-form-375.png'), fullPage: true })
})

test('HCNS chi: không bill thì không Hoàn tất được, đơn đã chi ghi rõ', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: {
    kind: 'buy_material', kind_label: 'Nguyên liệu', group: null, group_label: null, resource_type: null, quantity: null, amount: 450000, level: null, already_paid: true, due_date: '2026-11-10',
    step_key: 'hr_pay', step_label: 'HCNS trả lại tiền, up bill', step_labels: ['HCNS trả lại tiền, up bill'], can_refuse: false, fund_choices: [{ uuid: 'q1', name: 'Quỹ HCNS', amount: 300000 }] } })
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  const drawer = page.getByRole('complementary', { name: 'Chi tiết YC-0001' })
  await expect(drawer.getByText('Đã chi trước')).toBeVisible()
  await expect(drawer.getByText('Ngày đã chi')).toBeVisible()
  await expect(drawer.getByText('10/11', { exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /ChatGPT × 3/ })).not.toContainText('Quá')
  await expect(drawer.getByText('Mức độ')).toHaveCount(0)
  await expect(drawer.getByText('Bill trả lại tiền')).toBeVisible()
  const done = drawer.getByRole('button', { name: 'Hoàn tất' })
  await expect(done).toBeDisabled()
  await expect(drawer.getByText('Cần bill mới hoàn tất được.')).toBeVisible()
  await drawer.locator('.rq-drop input[type=file]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: PNG })
  await expect(drawer.getByText('Cần bill mới hoàn tất được.')).toHaveCount(0)
  fs.mkdirSync(root, { recursive: true })
  await page.screenshot({ path: path.join(root, 'official-requests-pay-drawer.png') })
  await done.click()
  await expect.poll(() => writes.length).toBe(1)
  expect(field(writes[0].body, 'paid_amount')).toBe('450000')
  expect(field(writes[0].body, 'fund_uuid')).toBe('q1')
})

for (const paid of [true, false]) {
  test(`Ngày hôm qua: đơn ${paid ? 'đã chi không tính là quá ngày' : 'chưa chi vẫn tính là quá ngày'}`, async ({ page }) => {
    await setup(page, 'leader', { request: { already_paid: paid, due_date: '2026-11-19' } })
    await expect(page.getByRole('row', { name: /ChatGPT × 3/ })).toBeVisible()
    const card = page.locator('div').filter({ hasText: paid ? /^Quá ngày0Không có yêu cầu trễ$/ : /^Quá ngày1Đang duyệt mà đã qua ngày cần$/ })
    await expect(card).toHaveCount(1)
    await expect(page.getByText(/yêu cầu cần xử lý hôm nay hoặc đã quá ngày/)).toHaveCount(paid ? 0 : 1)
  })
}

test('Đề nghị thanh toán theo chủ trương vẫn gửi như cũ', async ({ page }) => {
  const writes = await setup(page, 'staff', {
    request: { kind: 'purchase', kind_label: 'Duyệt chủ trương', status: 'approved', status_label: 'Đã duyệt', can_pay: true, can_cancel: false },
    options: { payable: [{ uuid: 'r1', code: 'YC-0001', title: 'ChatGPT × 3', amount: 1500000, status: 'approved', status_label: 'Đã duyệt' }],
      stand_in_people: [person(1), person(2)], payment_rows: [{ row: 'chief', label: 'Kế toán trưởng', skipped: false, most: 1, people: [person(1)] }] } })
  await page.getByRole('tab', { name: 'Yêu cầu của tôi' }).click()
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  await page.getByRole('button', { name: 'Tạo đề nghị thanh toán' }).click()
  await expect(page.getByLabel('Theo chủ trương')).toHaveValue('r1')
  await expect(page.getByLabel(/^Số tiền/)).toHaveValue('1.500.000')
  await page.getByLabel('Ngày cần thanh toán').fill('2030-01-10')
  await page.getByRole('button', { name: 'Bình thường' }).click()
  await page.getByLabel('Nội dung').fill('Thanh toán gói tháng 11')
  await page.getByLabel('Kế toán trưởng').selectOption('p2')
  await attach(page, 'hoa-don.png')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  const body = writes[0].body
  expect([field(body, 'kind'), field(body, 'parent'), field(body, 'amount'), field(body, 'level')]).toEqual(['payment', 'r1', '1500000', 'low'])
  expect(JSON.parse(field(body, 'handlers')!)).toEqual({ chief: ['p2'] })
  expect(field(body, 'already_paid')).toBeUndefined()
})

test('Leader: quyết một lần, từ chối phải có lý do', async ({ page }) => {
  const writes = await setup(page, 'leader')
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  await page.getByRole('button', { name: 'Từ chối' }).click()
  await expect(page.getByText('Ghi lý do để người tạo biết cần bổ sung gì.')).toBeVisible()
  expect(writes).toHaveLength(0)
  await page.getByLabel('Lý do').fill('Thiếu báo giá có VAT')
  await page.getByRole('button', { name: 'Từ chối' }).click()
  await expect(page.getByText('đã trả về người tạo kèm lý do')).toBeVisible()
  expect(writes[0].body).toMatchObject({ decision: 'reject', note: 'Thiếu báo giá có VAT', expected_version: 1 })
})

test('Kế toán: Lưu trữ theo lịch, popup chi tiết có ảnh bằng chứng', async ({ page }) => {
  await setup(page, 'finance')
  await page.getByRole('tab', { name: 'Lưu trữ' }).click()
  await expect(page.getByRole('button', { name: /Đề nghị chi tiền\s*1/ })).toBeVisible()
  await page.getByRole('button', { name: 'Ngày 19: 1 yêu cầu' }).click()  // the archive is a calendar: open the day first
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  const dialog = page.locator('dialog.rq-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Nhân sự đã điền')).toBeVisible()
  await expect(dialog.locator('.rq-shot img')).toHaveCount(1)
  fs.mkdirSync(root, { recursive: true })
  await page.setViewportSize({ width: 1440, height: 980 })
  await page.screenshot({ path: path.join(root, 'official-requests-archive-desktop.png') })
  await dialog.getByRole('button', { name: 'Đóng' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(root, 'official-requests-archive-mobile.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})
