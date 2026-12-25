import { test, expect, type Locator, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { pickOption } from './helpers/dropdown'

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
const ADVANCE = steps([['boss', 'Sếp duyệt']])
const INTERNAL = steps([['ceo', 'CEO duyệt'], ['boss', 'Sếp duyệt']])

async function setup(page: Page, role: Role, { request = {}, options = {}, positions = {}, decided }: { request?: Record<string, unknown>; positions?: Record<string, unknown>; options?: Record<string, unknown>; decided?: Record<string, unknown> } = {}) {
  // The fixture requests are dated 19/11/2026 and the archive opens on the current month: pin the clock to that month.
  await page.clock.install({ time: new Date('2026-11-20T09:00:00+07:00') })
  const writes: { path: string; body: unknown }[] = []
  let item = detail(role === 'leader' ? { can_decide: true, can_return: true, can_cancel: false, ...request } : request)
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: role, display_name: 'Demo', employee_code: 'DEMO01', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: {
      creatable: ['buy_material', 'buy_device', 'buy_other', 'doc_sign', 'proposal', 'general'],
      limits: { buy_material: 500000, buy_device: 500000, buy_admin: 500000, buy_other: 0 }, signer_options: ['ceo', 'director'],
      resource_types: [{ uuid: 't', code: 'chatgpt', name: 'ChatGPT', is_active: true, sort: 60 }, { uuid: 'v', code: 'via', name: 'Via', is_active: true, sort: 20 }],
      route: INTERNAL,
      routes: { buy_material: BUY_MATERIAL, buy_device: BUY_DEVICE, buy_other: BUY_OTHER, advance: ADVANCE, doc_sign: INTERNAL, proposal: INTERNAL, general: INTERNAL, purchase: ROUTE, payment: ROUTE, signature: ROUTE }, missing_by_kind: {}, missing_steps_by_kind: {}, categories: [], payable: [], pending_lock: 0, stand_in_people: [],
      me: { uuid: 'me', code: 'DEMO01', name: 'Demo' }, teams: [{ uuid: 't1', name: 'Alpha' }, { uuid: 't2', name: 'Beta' }], team_uuid: 't1',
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
      if (decided) { item = { ...item, version: 2, ...decided } as typeof item; return route.fulfill({ json: item }) }
      item = detail({ status: 'rejected', status_label: 'Bị từ chối · chờ bổ sung', rejected_step: 0, version: 2, can_cancel: false,
        my_decision: { round: 1, step: 0, step_label: 'Leader xác nhận', action: 'reject', via: 'direct', delegation_day: null, actor: { uuid: 'me', code: 'LDR01', name: 'Leader Demo' }, note: body.note, created_at: '2026-11-19T03:20:00Z' },
        decisions: [{ round: 1, step: 0, step_label: 'Leader xác nhận', action: 'reject', via: 'direct', delegation_day: null, actor: { uuid: 'me', code: 'LDR01', name: 'Leader Demo' }, note: body.note, created_at: '2026-11-19T03:20:00Z' }] })
      return route.fulfill({ json: item })
    }
    if (p === '/api/v1/approvals/requests/r1/advance/') {
      writes.push({ path: p, body: req.postDataJSON() })
      item = { ...item, advance: { uuid: 'a1', code: 'YC-0002', amount: 150000, status: 'in_review', can_open: true }, can_request_advance: false } as typeof item
      return route.fulfill({ json: item })
    }
    if (p === '/api/v1/approvals/requests/a1/') return route.fulfill({ json: detail({ uuid: 'a1', code: 'YC-0002', title: 'Tự tạo: Quỹ nguyên liệu thiếu tiền', kind: 'advance', kind_label: 'Đề nghị tạm ứng', step_key: 'boss', step_label: 'Sếp duyệt', step_labels: ['Sếp duyệt'],
      can_cancel: false, advance_for: { uuid: 'r1', code: 'YC-0001', can_open: true } }) })
    if (p === '/api/v1/approvals/requests/r1/') return route.fulfill({ json: item })
    if (p === '/api/v1/approvals/archive/') return route.fulfill({ json: {
      summary: { by_kind: [{ kind: 'payment_request', label: 'Đề nghị chi tiền', count: 1, amount: 1500000 }, { kind: 'payment_approval', label: 'Phê duyệt thanh toán', count: 0, amount: null }, { kind: 'signature', label: 'Trình ký', count: 0, amount: null }, { kind: 'other', label: 'Khác', count: 0, amount: null }],
        by_group: [{ group: 'need', label: 'Nhu yếu phẩm', count: 0, amount: null }, { group: 'device', label: 'Thiết bị', count: 0, amount: null }, { group: 'resource', label: 'Tài nguyên', count: 1, amount: 1500000 }],
        resources: [{ code: 'chatgpt', name: 'ChatGPT', quantity: 3 }], years: [2026] },
      calendar: [{ key: 19, count: 1, tone: 'open' }], results: [item], truncated: false } })
    if (p === '/api/v1/approvals/files/f1/preview/') return route.fulfill({ body: PNG, contentType: 'image/png' })
    if (p === '/api/v1/approvals/settings/positions/' && req.method() === 'PUT') {
      const body = req.postDataJSON(), who = (id: string | null) => [person(1), person(2), person(3)].find(x => x.uuid === id) ?? null
      writes.push({ path: p, body })
      positions = { ...positions, ...Object.fromEntries(Object.entries(body).map(([k, v]) => [k, Array.isArray(v) ? v.map(who) : who(v as string | null)])) }
    }
    if (p === '/api/v1/approvals/settings/positions/') return route.fulfill({ json: {
      candidates: [person(1), person(2), person(3)], accountant_candidates: [person(1), person(2)], ceo: [person(3)],
      treasurers: [], payment_accountant: null, chief_accountant: null, assistants: [], general_accountant: null,
      purchase_head: null, director: null, hr_buyer: null, delegation: null, old_flow_open: false, ...positions,
    } })
    if (p === '/api/v1/approvals/settings/resource-types/' || p === '/api/v1/approvals/settings/categories/') return route.fulfill({ json: [] })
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
/** Có hoá đơn VAT không? is never chosen beforehand. */
const vat = (page: Page, answer: 'Có' | 'Không' = 'Không') => page.getByRole('group', { name: 'Có hoá đơn VAT không?' }).getByRole('button', { name: answer, exact: true }).click()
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
  await expect(kinds).toHaveText([/^Nguyên liệu/, /^Thiết bị/, /^Khoản khác/])  // no Đồ dùng hành chính nor tạm ứng for this person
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
  await expect(panel).toContainText('Không cần duyệt. Sếp và kế toán được báo.') // the CEO
  await page.unrouteAll(); await setup(page, 'staff', { options: { signer_options: ['ceo'] } }); await openForm(page) // Sếp duyệt
  await page.getByRole('button', { name: /^Khoản khác/ }).click()
  await expect(panel).toContainText('Không cần duyệt. Kế toán được báo.')
})

test('Bước thiếu người chỉ chặn khi đơn thật sự đi qua bước đó', async ({ page }) => {
  await setup(page, 'staff', { options: { missing_steps_by_kind: { buy_material: [{ key: 'boss', label: 'Sếp duyệt', text: 'Chưa có Sếp duyệt.' }] } } })
  await openForm(page)
  await vat(page)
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
  await vat(page)
  await page.getByLabel('Số tiền (₫)').fill('450000')
  await expect(send(page)).toBeEnabled()
  await page.getByRole('button', { name: 'Tôi đã chi, xin trả lại' }).click()
  await expect(page.getByText('Chỉ dùng khi khẩn cấp. Phải gửi kèm bill mua. Bị từ chối thì bạn tự chịu khoản này.')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await expect(page.getByText('Thiếu bill mua.')).toBeVisible()
  await expect(routePanel(page)).toContainText('Người giữ quỹ trả lại tiền, up bill')
  await page.getByRole('button', { name: /^Thiết bị/ }).click()
  await expect(routePanel(page)).toContainText('HCNS trả lại tiền, up bill')
  await page.getByRole('button', { name: /^Nguyên liệu/ }).click()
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
  await reach('Có')
  await page.keyboard.press('Space')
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
    step_key: 'hr_pay', step_label: 'Người giữ quỹ trả lại tiền, up bill', step_labels: ['Người giữ quỹ trả lại tiền, up bill'], can_refuse: false, fund: { uuid: 'q1', name: 'Quỹ nguyên liệu', amount: 900000, root: false } } })
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  const drawer = page.getByRole('complementary', { name: 'Chi tiết YC-0001' })
  await expect(drawer.getByText('Đã chi trước')).toBeVisible()
  await expect(drawer.getByText('Ngày đã chi')).toBeVisible()
  await expect(drawer.getByText('10/11', { exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /ChatGPT × 3/ })).not.toContainText('Quá')
  await expect(drawer.getByText('Mức độ')).toHaveCount(0)
  await expect(drawer.getByText('Bill trả lại tiền')).toBeVisible()
  await expect(drawer.getByText('Chi từ: Quỹ nguyên liệu · còn 900.000 ₫')).toBeVisible()
  await expect(drawer.getByRole('combobox')).toHaveCount(0)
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
  expect(field(writes[0].body, 'fund_uuid')).toBeUndefined()
})

const FUNDS = [{ uuid: 'q1', name: 'Quỹ nguyên liệu', amount: 350000 }, { uuid: 'q2', name: 'Quỹ trà sữa', amount: null }]
const BUY = { group: null, group_label: null, resource_type: null, quantity: null, amount: 450000, level: null, can_refuse: false }
const openDrawer = async (page: Page) => { await page.getByRole('row', { name: /ChatGPT × 3/ }).click(); return page.getByRole('complementary', { name: 'Chi tiết YC-0001' }) }
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('aside:not(.dx-sidebar)')].every(el => el.scrollWidth <= el.clientWidth))
const shoot = async (page: Page, name: string) => {
  fs.mkdirSync(root, { recursive: true })
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await fits(page), `${name} ${width}`).toBeTruthy()
    await page.screenshot({ path: path.join(root, `${name}-${width}.png`), fullPage: true })
  }
}

/** Opens the fund list at both widths: these choices, the empty one selected, whole on the screen, as wide as the form. */
const checkFundList = async (page: Page, trigger: Locator, options: (string | RegExp)[], name: string) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(trigger).toHaveValue('')
    await expect(trigger).toHaveAttribute('placeholder', 'Chọn quỹ')
    const box = (await trigger.boundingBox())!, field = (await trigger.locator('xpath=ancestor::label').boundingBox())!
    expect(Math.abs(box.width - field.width), `${name} ${width}: width of the field`).toBeLessThanOrEqual(1)
    await trigger.click()
    await expect(page.getByRole('option')).toHaveText(options)
    await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 })
    expect(await fits(page), `${name} ${width}: list open`).toBeTruthy()
    fs.mkdirSync(root, { recursive: true })
    await page.screenshot({ path: path.join(root, `${name}-list-${width}.png`) })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
  }
}

test('Tạo yêu cầu: chọn quỹ chỉ khi máy chủ cho chọn', async ({ page }) => {
  const writes = await setup(page, 'staff', { options: { create_fund_choices: { buy_other: FUNDS } } })
  await openForm(page)
  await expect(page.getByLabel('Chi từ quỹ')).toHaveCount(0)
  await expect(page.getByText('HCNS sẽ chọn quỹ khi kiểm tra.')).toHaveCount(0)
  await page.getByRole('button', { name: /^Khoản khác/ }).click()
  const fund = page.getByLabel('Chi từ quỹ')
  await checkFundList(page, fund, [/Quỹ nguyên liệu.*còn 350\.000 ₫/, 'Quỹ trà sữa'], 'official-requests-form-fund')
  await page.getByLabel('Số tiền (₫)').fill('300000')
  await vat(page)
  await expect(page.getByText('Thiếu quỹ.')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await pickOption(page, fund, 'Quỹ trà sữa')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Mua quà cho khách')
  await shoot(page, 'official-requests-form-fund')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'fund_uuid')).toBe('q2')
})

test('Tạo Khoản khác khi không được chọn quỹ: chỉ có dòng báo, không gửi quỹ', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await openForm(page)
  await page.getByRole('button', { name: /^Khoản khác/ }).click()
  await expect(page.getByText('HCNS sẽ chọn quỹ khi kiểm tra.')).toBeVisible()
  await expect(page.getByLabel('Chi từ quỹ')).toHaveCount(0)
  await vat(page)
  await page.getByLabel('Số tiền (₫)').fill('300000')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Mua quà cho khách')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'fund_uuid')).toBeUndefined()
})

test('Người giữ quỹ tạo tạm ứng: chọn quỹ nhận, không có Đã chi', async ({ page }) => {
  const writes = await setup(page, 'staff', { options: { creatable: ['buy_material', 'advance', 'general'], funds: [FUNDS[0], { uuid: 'q3', name: 'Quỹ hành chính', amount: 0 }] } })
  await openForm(page)
  await page.getByRole('button', { name: 'Tôi đã chi, xin trả lại' }).click()
  await page.getByRole('button', { name: /^Đề nghị tạm ứng/ }).click()
  await expect(page.getByRole('group', { name: 'Đã chi tiền chưa?' })).toHaveCount(0)
  await expect(page.locator('.rq-drop')).toHaveCount(0)
  await expect(routePanel(page).getByRole('listitem')).toHaveText([/Sếp duyệt/])
  await expect(page.getByText('Thiếu số tiền, quỹ.')).toBeVisible()
  await pickOption(page, page.getByLabel('Quỹ nhận'), /Quỹ nguyên liệu.*còn 350\.000 ₫/)
  await page.getByLabel('Số tiền (₫)').fill('500000')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Bổ sung quỹ tuần này')
  await shoot(page, 'official-requests-form-advance')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  const body = writes[0].body
  expect([field(body, 'kind'), field(body, 'amount'), field(body, 'fund_uuid'), field(body, 'already_paid')]).toEqual(['advance', '500000', 'q1', undefined])
})

test('HCNS kiểm tra Khoản khác: phải chọn quỹ mới Đồng ý được', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: { ...BUY, kind: 'buy_other', kind_label: 'Khoản khác', step_key: 'hr_check', step_label: 'HCNS kiểm tra', can_refuse: true, fund_choices: FUNDS } })
  const drawer = await openDrawer(page), ok = drawer.getByRole('button', { name: 'Duyệt', exact: true })
  await expect(ok).toBeDisabled()
  await expect(drawer.getByRole('button', { name: 'Trả về bổ sung' })).toBeEnabled()
  await expect(drawer.getByRole('button', { name: 'Từ chối' })).toBeEnabled()
  await pickOption(page, drawer.getByLabel('Chi từ quỹ'), 'Quỹ trà sữa')
  await ok.click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].body).toMatchObject({ decision: 'approve', fund_uuid: 'q2' })
})

test('HCNS trả về Khoản khác không cần chọn quỹ', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: { ...BUY, kind: 'buy_other', kind_label: 'Khoản khác', step_key: 'hr_check', step_label: 'HCNS kiểm tra', can_refuse: true, fund_choices: FUNDS } })
  const drawer = await openDrawer(page)
  await drawer.getByLabel('Lý do / nhận xét').fill('Thiếu báo giá')
  await drawer.getByRole('button', { name: 'Trả về bổ sung' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].body).toMatchObject({ decision: 'reject', note: 'Thiếu báo giá' })
  expect(writes[0].body).not.toHaveProperty('fund_uuid')
})

test('Duyệt tạm ứng tự tạo: chọn quỹ cấp, không có nút trả về, mở được đơn đang chờ', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: { ...BUY, kind: 'advance', kind_label: 'Đề nghị tạm ứng', step_key: 'boss', step_label: 'Sếp duyệt', step_labels: ['Sếp duyệt'], can_return: false, can_refuse: true, can_cancel: false,
    fund: { uuid: 'q1', name: 'Quỹ nguyên liệu', amount: 350000, root: false }, fund_choices: [FUNDS[1]], advance_for: { uuid: 'a1', code: 'YC-0002', can_open: true } } })
  const drawer = await openDrawer(page)
  await expect(drawer.getByRole('button', { name: 'Trả về bổ sung' })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Huỷ yêu cầu' })).toHaveCount(0)
  await checkFundList(page, drawer.getByLabel('Lấy từ quỹ'), ['Quỹ trà sữa'], 'official-requests-advance-drawer')
  await expect(drawer.getByRole('button', { name: 'Duyệt', exact: true })).toBeDisabled()
  await shoot(page, 'official-requests-advance-drawer')
  await pickOption(page, drawer.getByLabel('Lấy từ quỹ'), 'Quỹ trà sữa')
  await drawer.getByRole('button', { name: 'Duyệt', exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].body).toMatchObject({ decision: 'approve', fund_uuid: 'q2' })
})

test('Quỹ thiếu: khoá Hoàn tất, xin lại tạm ứng, mở được tạm ứng', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: { ...BUY, kind: 'buy_material', kind_label: 'Nguyên liệu', step_key: 'hr_pay', step_label: 'Người giữ quỹ chuyển khoản, up bill',
    fund: { uuid: 'q1', name: 'Quỹ nguyên liệu', amount: 300000, root: false }, advance: { uuid: 'a1', code: 'YC-0002', amount: 150000, status: 'refused', can_open: true }, can_request_advance: true } })
  const drawer = await openDrawer(page), done = drawer.getByRole('button', { name: 'Hoàn tất' })
  await drawer.locator('.rq-drop input[type=file]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: PNG })
  await expect(drawer.getByText('Quỹ thiếu 150.000 ₫.')).toBeVisible()
  await expect(done).toBeDisabled()
  await expect(drawer.getByText('Sếp duyệt đã từ chối tạm ứng YC-0002.')).toBeVisible()
  await shoot(page, 'official-requests-pay-short')
  await drawer.getByLabel('Số thực chi').fill('300000')  // another amount goes to Sếp duyệt, whatever the fund holds
  await expect(done).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Gửi Sếp duyệt' })).toBeDisabled()
  await drawer.getByRole('button', { name: 'Xin tạm ứng lại' }).click()
  await expect(drawer.getByText('Đã gửi tạm ứng YC-0002 cho Sếp duyệt.')).toBeVisible()
  await expect(drawer.getByRole('button', { name: /Xin tạm ứng/ })).toHaveCount(0)
  expect(writes).toEqual([{ path: '/api/v1/approvals/requests/r1/advance/', body: { expected_version: 1 } }])
  await expect(drawer.getByLabel('Số thực chi', { exact: true })).toHaveValue('300.000')
  await drawer.getByRole('button', { name: 'YC-0002' }).click()
  const other = page.getByRole('complementary', { name: 'Chi tiết YC-0002' })
  await other.getByRole('button', { name: 'YC-0001' }).click()
  await expect(drawer).toBeVisible()
})

test('Không xem được đơn kia thì mã tạm ứng chỉ là chữ', async ({ page }) => {
  const pay = { ...BUY, kind: 'buy_material', kind_label: 'Nguyên liệu', step_key: 'hr_pay', step_label: 'Người giữ quỹ chuyển khoản, up bill', can_decide: false, can_return: false }
  for (const [status, text] of [['in_review', 'Đã gửi tạm ứng YC-0002 cho Sếp duyệt.'], ['refused', 'Sếp duyệt đã từ chối tạm ứng YC-0002.']]) {
    await page.unrouteAll()
    await setup(page, 'leader', { request: { ...pay, advance: { uuid: 'a1', code: 'YC-0002', amount: 150000, status, can_open: false } } })
    const drawer = await openDrawer(page)
    await expect(drawer.getByText(text)).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'YC-0002' })).toHaveCount(0)
  }
  await page.unrouteAll()
  await setup(page, 'leader', { request: { ...BUY, kind: 'advance', kind_label: 'Đề nghị tạm ứng', step_key: 'boss', step_label: 'Sếp duyệt', advance_for: { uuid: 'a1', code: 'YC-0002', can_open: false } } })
  const drawer = await openDrawer(page)
  await expect(drawer.getByText('YC-0002', { exact: true })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'YC-0002' })).toHaveCount(0)
})

for (const [name, fund] of [['quỹ gốc', { uuid: 'q0', name: 'Quỹ gốc', amount: -5000, root: true }], ['người không xem được số dư', { uuid: 'q1', name: 'Quỹ nguyên liệu', amount: null, root: false }]] as const) {
  test(`Bước chi không khoá vì thiếu tiền: ${name}`, async ({ page }) => {
    await setup(page, 'leader', { request: { ...BUY, kind: 'buy_device', kind_label: 'Thiết bị', step_key: 'hr_pay', step_label: 'HCNS mua, up bill', fund } })
    const drawer = await openDrawer(page)
    await drawer.locator('.rq-drop input[type=file]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: PNG })
    await expect(drawer.getByRole('button', { name: 'Hoàn tất' })).toBeEnabled()
    await expect(drawer.getByText(fund.amount == null ? /^Chi từ: Quỹ nguyên liệu$/ : 'Chi từ: Quỹ gốc · còn -5.000 ₫')).toBeVisible()
    await expect(drawer.getByText(/Quỹ thiếu/)).toHaveCount(0)
  })
}

for (const paid of [true, false]) {
  test(`Ngày hôm qua: đơn ${paid ? 'đã chi không tính là quá ngày' : 'chưa chi vẫn tính là quá ngày'}`, async ({ page }) => {
    await setup(page, 'leader', { request: { already_paid: paid, due_date: '2026-11-19' } })
    await expect(page.getByRole('row', { name: /ChatGPT × 3/ })).toBeVisible()
    const card = page.locator('div').filter({ hasText: paid ? /^Quá ngày0Không có yêu cầu trễ$/ : /^Quá ngày1Đang duyệt mà đã qua ngày cần$/ })
    await expect(card).toHaveCount(1)
    await expect(page.getByText(/yêu cầu cần xử lý hôm nay hoặc đã quá ngày/)).toHaveCount(paid ? 0 : 1)
  })
}

test('Đơn mua: bắt buộc người nhận, Team thụ hưởng, VAT và gửi đúng ba trường', async ({ page }) => {
  const writes = await setup(page, 'staff', { options: { stand_in_people: [person(1), person(2)] } })
  await openForm(page)
  const to = page.getByLabel('Người nhận'), team = page.getByLabel('Team thụ hưởng')
  await expect(to).toHaveValue('Bạn (Demo)')
  await expect(team).toHaveValue('Alpha')
  await page.getByLabel('Số tiền (₫)').fill('450000')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Hai màn hình thay màn hỏng')
  await expect(page.getByText('Thiếu VAT.')).toBeVisible()
  await expect(send(page)).toBeDisabled()
  await vat(page, 'Có')
  await expect(send(page)).toBeEnabled()
  await pickOption(page, to, /Người 2.*DEMO2/)
  await pickOption(page, team, 'Toàn công ty')
  await vat(page, 'Không')
  await shoot(page, 'official-requests-form-purchase')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  const body = writes[0].body
  expect([field(body, 'recipient'), field(body, 'beneficiary'), field(body, 'has_vat')]).toEqual(['p2', 'company', 'false'])
})

test('Đơn mua: Team của mình không còn dùng thì phải chọn Team', async ({ page }) => {
  const writes = await setup(page, 'staff', { options: { team_uuid: 't9' } })
  await openForm(page)
  await expect(page.getByLabel('Team thụ hưởng')).toHaveValue('')
  await expect(page.getByLabel('Team thụ hưởng')).toHaveAttribute('placeholder', 'Chọn Team')
  await expect(page.getByText('Thiếu số tiền, Team thụ hưởng, VAT.')).toBeVisible()
  await page.getByLabel('Số tiền (₫)').fill('450000')
  await vat(page, 'Có')
  await expect(send(page)).toBeDisabled()
  await pickOption(page, page.getByLabel('Team thụ hưởng'), 'Beta')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Mua chuột')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect([field(writes[0].body, 'recipient'), field(writes[0].body, 'beneficiary'), field(writes[0].body, 'has_vat')]).toEqual(['me', 't2', 'true'])
})

test('Khoản định kỳ: chỉ Nguyên liệu và Khoản khác chưa chi, gửi đúng repeat', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await openForm(page)
  const repeat = page.getByRole('group', { name: 'Lặp lại' }), note = page.getByText('Duyệt một lần. 5 ngày trước hạn mỗi kỳ, app tự tạo đơn ở bước chi.')
  await expect(repeat.getByRole('button', { name: 'Không' })).toHaveAttribute('aria-pressed', 'true')
  await expect(note).toHaveCount(0)
  await repeat.getByRole('button', { name: 'Hằng tháng' }).click()
  await expect(note).toBeVisible()
  await page.getByRole('button', { name: /^Thiết bị/ }).click()
  await expect(repeat).toHaveCount(0)
  await page.getByRole('button', { name: /^Khoản khác/ }).click()
  await expect(repeat).toBeVisible()
  await page.getByRole('button', { name: 'Tôi đã chi, xin trả lại' }).click()
  await expect(repeat).toHaveCount(0)
  await page.getByRole('button', { name: 'Chưa chi' }).click()
  await repeat.getByRole('button', { name: 'Hằng năm' }).click()
  await page.getByLabel('Số tiền (₫)').fill('520000')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await vat(page)
  await page.getByLabel('Nội dung').fill('Domain landing page')
  await shoot(page, 'official-requests-form-repeat')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'repeat')).toBe('year')
})

test('Không chọn lặp lại thì không gửi repeat', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await openForm(page)
  await page.getByRole('group', { name: 'Lặp lại' }).getByRole('button', { name: 'Hằng tháng' }).click()
  await page.getByRole('button', { name: /^Thiết bị/ }).click()
  await page.getByLabel('Số tiền (₫)').fill('520000')
  await page.getByLabel('Ngày cần', { exact: true }).fill('2030-01-10')
  await vat(page)
  await page.getByLabel('Nội dung').fill('Màn hình')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(field(writes[0].body, 'repeat')).toBeUndefined()
})

test('Danh sách khoản định kỳ: Dừng phải xác nhận, chỉ người được dừng thấy nút', async ({ page }) => {
  await setup(page, 'staff', { request: { repeat: 'month' } })
  const stopped: string[] = []
  let refuse = true
  const rows = [{ uuid: 'c1', title: 'Gói AI cho Team', period: 'month', amount: 520000, next_due: '2027-01-28', requester: person(1), can_stop: true },
    { uuid: 'c2', title: 'Domain landing page', period: 'year', amount: 350000, next_due: '2027-12-12', requester: person(2), can_stop: false }]
  await page.route('**/api/v1/approvals/recurring/**', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { results: rows } })
    stopped.push(new URL(route.request().url()).pathname)
    return refuse ? route.fulfill({ status: 409, json: { detail: 'Khoản này đã dừng.' } }) : route.fulfill({ status: 204 })
  })
  await page.getByRole('tab', { name: 'Khoản định kỳ' }).click()
  const ai = page.getByRole('row', { name: /Gói AI cho Team/ }), domain = page.getByRole('row', { name: /Domain landing page/ })
  await expect(ai.getByRole('cell')).toHaveText(['Gói AI cho Team', 'Tháng', '520.000 ₫', '28/01', 'Người 1', 'Dừng'])
  await expect(domain.getByRole('cell')).toHaveText(['Domain landing page', 'Năm', '350.000 ₫', '12/12/2027', 'Người 2', ''])
  await shoot(page, 'official-requests-recurring')
  const dialog = page.getByRole('alertdialog', { name: 'Dừng khoản này?' })
  await ai.getByRole('button', { name: 'Dừng Gói AI cho Team' }).click()
  await dialog.getByRole('button', { name: 'Hủy' }).click()
  expect(stopped).toEqual([])
  await ai.getByRole('button').click()
  await dialog.getByRole('button', { name: 'Dừng' }).click()
  await expect(page.getByText('Khoản này đã dừng.')).toBeVisible()
  await expect(ai).toBeVisible()
  refuse = false
  await ai.getByRole('button').click()
  await dialog.getByRole('button', { name: 'Dừng' }).click()
  await expect(ai).toHaveCount(0)
  await expect(domain).toBeVisible()
  expect(stopped).toEqual(Array(2).fill('/api/v1/approvals/recurring/c1/stop/'))
  await page.getByRole('tab', { name: 'Yêu cầu của tôi' }).click()
  await openDrawer(page)
  await expect(page.getByText('Lặp hằng tháng')).toBeVisible()
})

const spentGroup = (label: string, count: number, total: number, prepaid = 0, mismatched = 0) => ({ key: label, label, count, total, prepaid, mismatched })
const spending = async (page: Page) => {
  const asked: string[] = []
  await page.route('**/api/v1/approvals/report/**', route => {
    const url = new URL(route.request().url())
    asked.push(url.pathname.split('/report/')[1] + url.search)
    if (url.pathname.endsWith('/week.xlsx')) return route.fulfill({ body: 'PK', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'content-disposition': 'attachment; filename="chi-tuan-2026-W46.xlsx"' } })
    if (url.pathname.endsWith('/totals/')) {
      const month = url.searchParams.get('month')
      return route.fulfill({ json: month === '2026-10' ? { month, count: 0, total: 0, by_requester: [], by_kind: [], by_beneficiary: [] } : { month, count: 14, total: 10250000,
        by_requester: [spentGroup('Người 1', 9, 6200000, 4, 1), spentGroup('Người 2', 5, 4050000)], by_kind: [spentGroup('Thiết bị', 2, 8000000), spentGroup('Nguyên liệu', 12, 2250000, 4, 1)],
        by_beneficiary: [spentGroup('Toàn công ty', 13, 10000000, 4, 1), spentGroup('Chưa ghi', 1, 250000)] } })
    }
    const week = url.searchParams.get('week')
    if (week === '2026-W40') return route.fulfill({ json: { week, from: '2026-09-28', to: '2026-10-04', total: 0, results: [] } })
    return route.fulfill({ json: { week: '2026-W46', from: '2026-11-09', to: '2026-11-15', total: 4720000, results: [
      { uuid: 's1', date: '2026-11-10', code: 'YC-0131', kind_label: 'Nguyên liệu', requester: 'Người 1', team: 'Alpha', fund: 'Quỹ nguyên liệu', has_vat: false, amount: 520000 },
      { uuid: 's2', date: '2026-11-15', code: 'YC-0134', kind_label: 'Thiết bị', requester: 'Người 2', team: null, fund: null, has_vat: null, amount: 4200000 }] } })
  })
  return asked
}

test('Tổng chi: chọn tháng, xem theo người, loại, Team thụ hưởng', async ({ page }) => {
  await setup(page, 'finance', { options: { can_view_report: true } })
  const asked = await spending(page)
  await page.getByRole('tab', { name: 'Tổng chi' }).click()
  const row = (name: string) => page.getByRole('row', { name: new RegExp(`^${name}`) }).getByRole('cell')
  await expect(row('Người 1')).toHaveText(['Người 1', '9', '6.200.000 ₫', '4', '1'])
  await expect(page.getByText('10.250.000 ₫')).toBeVisible()
  await shoot(page, 'official-requests-totals')
  await page.getByRole('tab', { name: 'Theo loại' }).click()
  await expect(row('Thiết bị')).toHaveText(['Thiết bị', '2', '8.000.000 ₫', '0', '0'])
  await page.getByRole('tab', { name: 'Theo Team thụ hưởng' }).click()
  await expect(row('Chưa ghi')).toHaveText(['Chưa ghi', '1', '250.000 ₫', '0', '0'])
  await expect(page.getByRole('columnheader')).toHaveText(['Team thụ hưởng', 'Số đơn', 'Tổng chi', 'Chi trước', 'Bill lệch'])
  await page.getByLabel('Tháng', { exact: true }).fill('2026-10')
  await expect(page.getByText('Chưa có khoản chi nào trong tháng này')).toBeVisible()
  expect([...new Set(asked)]).toEqual(['totals/?month=2026-11', 'totals/?month=2026-10'])
})

test('Chi trong tuần: mặc định theo máy chủ, tải Excel đúng tuần, chọn tuần khác', async ({ page }) => {
  await setup(page, 'finance', { options: { can_view_report: true } })
  const asked = await spending(page)
  await page.getByRole('tab', { name: 'Chi trong tuần' }).click()
  await expect(page.getByLabel('Tuần', { exact: true })).toHaveValue('2026-W46')
  await expect(page.getByText('Thứ Hai 09/11/2026 đến Chủ nhật 15/11/2026')).toBeVisible()
  await expect(page.getByRole('row', { name: /YC-0131/ }).getByRole('cell')).toHaveText(['10/11', 'YC-0131', 'Nguyên liệu', 'Người 1', 'Alpha', 'Quỹ nguyên liệu', 'Không', '520.000 ₫'])
  await expect(page.getByRole('row', { name: /YC-0134/ }).getByRole('cell')).toHaveText(['15/11', 'YC-0134', 'Thiết bị', 'Người 2', '—', '—', 'Chưa ghi', '4.200.000 ₫'])
  await expect(page.getByRole('row', { name: /^Tổng/ })).toContainText('4.720.000 ₫')
  await shoot(page, 'official-requests-week')
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Tải Excel' }).click()
  expect((await download).suggestedFilename()).toBe('chi-tuan-2026-W46.xlsx')
  expect(new URL((await download).url()).search).toBe('?week=2026-W46')
  await page.getByLabel('Tuần', { exact: true }).fill('2026-W40')
  await expect(page.getByText('Tuần này không có khoản chi nào')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Tải Excel' })).toHaveCount(0)
  expect(asked).toContain('week/?week=2026-W40')
})

test('Báo cáo chi: không có quyền thì không có menu; lỗi máy chủ hiện nguyên câu', async ({ page }) => {
  await setup(page, 'leader')
  await expect(page.getByRole('tab', { name: 'Khoản định kỳ' })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Tổng chi|Chi trong tuần/ })).toHaveCount(0)
  await page.unrouteAll()
  await setup(page, 'finance', { options: { can_view_report: true } })
  await page.route('**/api/v1/approvals/report/**', route => route.fulfill({ status: 403, json: { detail: 'Chỉ Sếp duyệt, CEO và Kế toán xem được báo cáo chi.' } }))
  await page.getByRole('tab', { name: 'Tổng chi' }).click()
  await expect(page.getByText('Chỉ Sếp duyệt, CEO và Kế toán xem được báo cáo chi.')).toBeVisible()
})

test('Trình ký và tạm ứng không có, không gửi người nhận, Team thụ hưởng, VAT', async ({ page }) => {
  const writes = await setup(page, 'staff', { options: { creatable: ['buy_material', 'advance', 'proposal'], funds: [FUNDS[0]] } })
  await openForm(page)
  await vat(page, 'Có')
  const none = async () => { for (const label of ['Người nhận', 'Team thụ hưởng', 'Có hoá đơn VAT không?']) await expect(page.getByLabel(label)).toHaveCount(0) }
  await page.getByRole('button', { name: /^Đề nghị tạm ứng/ }).click()
  await none()
  await page.getByRole('button', { name: 'Trình ký, đề xuất' }).click()
  await none()
  await page.getByRole('button', { name: 'CEO', exact: true }).click()
  await page.getByLabel('Ngày cần xử lý').fill('2030-01-10')
  await page.getByLabel('Nội dung').fill('Đổi văn phòng')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  for (const name of ['recipient', 'beneficiary', 'has_vat']) expect(field(writes[0].body, name), name).toBeUndefined()
})

const ME = { uuid: 'me', code: 'DEMO01', name: 'Demo' }
const PAY = { ...BUY, kind: 'buy_material', kind_label: 'Nguyên liệu', step_key: 'hr_pay', step_label: 'Người giữ quỹ chuyển khoản, up bill', step_labels: ['Người giữ quỹ chuyển khoản, up bill'],
  fund: { uuid: 'q1', name: 'Quỹ nguyên liệu', amount: 450000, root: false }, recipient: person(2), beneficiary_name: 'Alpha', has_vat: true }
const LABEL = 'Chờ Sếp duyệt xử bill lệch'
const MISMATCH = { pending: true, reason: 'Cửa hàng tính thêm phí giao', difference: 50000, by: ME }
const PENDING = { ...PAY, step_label: LABEL, step_labels: [LABEL], paid_amount: 500000, mismatch: MISMATCH, can_cancel: false }
const bill = (drawer: Locator) => drawer.locator('.rq-drop input[type=file]').setInputFiles({ name: 'bill.png', mimeType: 'image/png', buffer: PNG })

test('Chi lệch: ghi lý do rồi gửi Sếp duyệt, kể cả khi quỹ con không đủ', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: PAY, decided: { ...PENDING, can_decide: false, can_return: false } })
  const drawer = await openDrawer(page), amount = drawer.getByLabel('Số thực chi'), reason = drawer.getByLabel('Lý do lệch (bắt buộc)')
  await expect(drawer.getByText('Người 2', { exact: true })).toBeVisible()
  await expect(drawer.getByText('Có', { exact: true })).toBeVisible()
  await bill(drawer)
  await expect(drawer.getByRole('button', { name: 'Hoàn tất' })).toBeEnabled()
  await expect(reason).toHaveCount(0)
  await amount.fill('400000')
  await expect(drawer.getByText('Thấp hơn 50.000 ₫ so với số đã duyệt. Đơn sẽ chờ Sếp duyệt đồng ý.')).toBeVisible()
  await amount.fill('500000')
  await expect(drawer.getByText('Cao hơn 50.000 ₫ so với số đã duyệt. Đơn sẽ chờ Sếp duyệt đồng ý.')).toBeVisible()
  await expect(drawer.getByText('Quỹ thiếu 50.000 ₫.')).toBeVisible()
  const go = drawer.getByRole('button', { name: 'Gửi Sếp duyệt' })
  await expect(go).toBeDisabled()
  await reason.fill('Cửa hàng tính thêm phí giao')
  await shoot(page, 'official-requests-pay-mismatch')
  await go.click()
  await expect(page.getByText('YC-0001: đã gửi Sếp duyệt xử bill lệch.')).toBeVisible()
  const body = writes[0].body
  expect([field(body, 'decision'), field(body, 'paid_amount'), field(body, 'mismatch_reason')]).toEqual(['approve', '500000', 'Cửa hàng tính thêm phí giao'])
  // The payer now only reads it.
  await expect(drawer.getByRole('region', { name: 'Bill lệch số đã duyệt' })).toContainText('Cao hơn 50.000 ₫')
  for (const name of ['Gửi Sếp duyệt', 'Đồng ý số này', 'Huỷ yêu cầu']) await expect(drawer.getByRole('button', { name })).toHaveCount(0)
})

test('Chi đúng số sau khi gõ nhầm: không gửi lý do lệch', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: PAY, decided: { status: 'approved', status_label: 'Đã hoàn tất', can_decide: false } })
  const drawer = await openDrawer(page)
  await bill(drawer)
  await drawer.getByLabel('Số thực chi').fill('460000')
  await drawer.getByLabel('Lý do lệch (bắt buộc)').fill('Nhầm')
  await drawer.getByLabel('Số thực chi').fill('450000')
  await drawer.getByRole('button', { name: 'Hoàn tất' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(field(writes[0].body, 'paid_amount')).toBe('450000')
  expect(field(writes[0].body, 'mismatch_reason')).toBeUndefined()
})

test('Sếp duyệt xử bill lệch: hai nút, đồng ý không cần bill hay số tiền', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: PENDING, decided: { status: 'approved', status_label: 'Đã hoàn tất', can_decide: false, step_label: PAY.step_label, step_labels: PAY.step_labels, mismatch: { ...MISMATCH, pending: false } } })
  const drawer = await openDrawer(page), box = drawer.getByRole('region', { name: 'Bill lệch số đã duyệt' })
  for (const text of ['450.000 ₫', '500.000 ₫', 'Cao hơn 50.000 ₫', 'Cửa hàng tính thêm phí giao', 'Demo']) await expect(box.getByText(text, { exact: true })).toBeVisible()
  await expect(drawer.getByLabel('Số thực chi')).toHaveCount(0)
  await expect(drawer.locator('.rq-drop')).toHaveCount(0)
  for (const name of ['Hoàn tất', 'Từ chối', 'Trả về bổ sung', 'Huỷ yêu cầu', /Xin tạm ứng/]) await expect(drawer.getByRole('button', { name })).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Trả lại người chi' })).toBeEnabled()
  await shoot(page, 'official-requests-settle-mismatch')
  await drawer.getByRole('button', { name: 'Đồng ý số này' }).click()
  await expect(page.getByText('YC-0001: đã hoàn tất.')).toBeVisible()
  expect(writes[0].body).toEqual({ decision: 'approve', note: '', expected_version: 1 })
  // Decided, so it left Cần tôi xử lý: read it in the full list.
  await page.getByRole('tab', { name: /^Yêu cầu/ }).click()
  await openDrawer(page)
  await expect(drawer.getByText('Lệch 50.000 ₫: Cửa hàng tính thêm phí giao')).toBeVisible()
  await expect(box).toHaveCount(0)
})

test('Sếp duyệt trả lại người chi: bắt buộc nhận xét, không báo là chuyển bước', async ({ page }) => {
  const writes = await setup(page, 'leader', { request: PENDING, decided: { ...PAY, paid_amount: null, mismatch: null, mismatch_return_note: 'Sai số', can_decide: false, can_return: false } })
  const drawer = await openDrawer(page), back = drawer.getByRole('button', { name: 'Trả lại người chi' })
  await back.click()
  await expect(drawer.getByText('Ghi lý do để người chi biết cần sửa gì.')).toBeVisible()
  expect(writes).toHaveLength(0)
  await drawer.getByLabel('Nhận xét').fill('Sai số')
  await back.click()
  await expect(page.getByText('YC-0001 đã trả lại người chi kèm lý do.')).toBeVisible()
  await expect(page.getByText(/chuyển tới/)).toHaveCount(0)
  expect(writes[0].body).toEqual({ decision: 'reject', note: 'Sai số', expected_version: 1 })
})

test('Người chi thấy lý do bị trả lại; bill trùng hiện nguyên câu của máy chủ', async ({ page }) => {
  await setup(page, 'leader', { request: { ...PAY, mismatch_return_note: 'Bill mờ, chụp lại' } })
  await page.route('**/requests/r1/decide/', route => route.fulfill({ status: 400, json: { detail: 'x', errors: { files: ['Ảnh bill này đã dùng ở yêu cầu YC-0128.'] } } }))
  const drawer = await openDrawer(page)
  await expect(drawer.getByText('Sếp duyệt trả lại: Bill mờ, chụp lại')).toBeVisible()
  await bill(drawer)
  await drawer.getByRole('button', { name: 'Hoàn tất' }).click()
  await expect(drawer.getByRole('alert')).toHaveText('Ảnh bill này đã dùng ở yêu cầu YC-0128.')
})

test('Đơn cũ không có người nhận thì không hiện ba mục mới', async ({ page }) => {
  await setup(page, 'leader', { request: { ...PAY, recipient: null, beneficiary_name: null, has_vat: null } })
  const drawer = await openDrawer(page)
  await expect(drawer.getByText('Chi từ: Quỹ nguyên liệu')).toBeVisible()
  for (const text of ['Người nhận', 'Team thụ hưởng', 'VAT']) await expect(drawer.getByText(text, { exact: true })).toHaveCount(0)
})

test('Đề nghị thanh toán theo chủ trương vẫn gửi như cũ', async ({ page }) => {
  const writes = await setup(page, 'staff', {
    request: { kind: 'purchase', kind_label: 'Duyệt chủ trương', status: 'approved', status_label: 'Đã duyệt', can_pay: true, can_cancel: false },
    options: { payable: [{ uuid: 'r1', code: 'YC-0001', title: 'ChatGPT × 3', amount: 1500000, status: 'approved', status_label: 'Đã duyệt' }],
      stand_in_people: [person(1), person(2)], payment_rows: [{ row: 'chief', label: 'Kế toán trưởng', skipped: false, most: 1, people: [person(1)] }] } })
  await page.getByRole('tab', { name: 'Yêu cầu của tôi' }).click()
  await page.getByRole('row', { name: /ChatGPT × 3/ }).click()
  await page.getByRole('button', { name: 'Tạo đề nghị thanh toán' }).click()
  await expect(page.getByRole('combobox', { name: 'Theo chủ trương' })).toHaveValue('YC-0001 · ChatGPT × 3')
  await expect(page.getByLabel(/^Số tiền/)).toHaveValue('1.500.000')
  await page.getByLabel('Ngày cần thanh toán').fill('2030-01-10')
  await page.getByRole('button', { name: 'Bình thường' }).click()
  await page.getByLabel('Nội dung').fill('Thanh toán gói tháng 11')
  await pickOption(page, page.getByRole('combobox', { name: 'Kế toán trưởng' }), /Người 2.*DEMO2/)
  await attach(page, 'hoa-don.png')
  await send(page).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  const body = writes[0].body
  expect([field(body, 'kind'), field(body, 'parent'), field(body, 'amount'), field(body, 'level')]).toEqual(['payment', 'r1', '1500000', 'low'])
  expect(JSON.parse(field(body, 'handlers')!)).toEqual({ chief: ['p2'] })
  expect(field(body, 'already_paid')).toBeUndefined()
})

test('Đường duyệt ghi rõ ai duyệt thay', async ({ page }) => {
  const by = (step: number, via: string, n: number) => ({ round: 1, step, step_label: '', action: 'approve', via, delegation_day: null, actor: person(n), note: '', created_at: '2026-11-19T03:20:00Z' })
  await setup(page, 'leader', { request: { ...PAY, current_step: 2, step_labels: ['Leader duyệt', 'Sếp duyệt', PAY.step_label], decisions: [by(0, 'stand_in', 1), by(1, 'direct', 2)] } })
  await page.getByRole('tab', { name: 'Yêu cầu', exact: true }).click()
  const drawer = await openDrawer(page)
  await expect(drawer.getByText('Người 1 · duyệt thay', { exact: true })).toBeVisible()
  await expect(drawer.getByText(/Người 2 · duyệt thay/)).toHaveCount(0)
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
  const archiveMonth = (month: string) => page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/v1/approvals/archive/' && url.searchParams.get('month') === month
  })
  for (const month of ['10', '11']) {
    const requested = archiveMonth(month)
    await pickOption(page, 'Tháng', `Tháng ${month}`)
    await requested
  }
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

test('Cài đặt: thêm 2 Trợ lý liên tiếp không xê dịch ô', async ({ page }) => {
  await setup(page, 'leader', { options: { can_manage_settings: true } })
  await page.getByRole('tab', { name: 'Cài đặt' }).click()
  const assistant = page.getByRole('combobox', { name: 'Thêm Trợ lý' })
  await assistant.click()
  const list = page.getByRole('listbox', { name: 'Thêm Trợ lý' })
  await expect(list).toBeVisible()
  const before = (await assistant.boundingBox())!
  await list.getByRole('option', { name: /Người 1/ }).click()
  await expect(list).toBeVisible()
  await list.getByRole('option', { name: /Người 2/ }).click()
  const after = (await assistant.boundingBox())!
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2)
  await expect(page.getByRole('button', { name: 'Bỏ Người 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bỏ Người 2' })).toBeVisible()
})

const OLD_ROWS = ['Trưởng bộ phận mua', 'Kế toán thanh toán', 'Kế toán tổng hợp', 'Kế toán trưởng']
const KEPT_ROWS = ['Người tạo', 'Leader', 'Trợ lý', 'CEO', 'Sếp duyệt', 'HCNS mua hàng', 'Thủ quỹ']
const settingRows = (page: Page) => page.locator('.rq-line > strong')
async function openSettings(page: Page, positions: Record<string, unknown> = {}) {
  const writes = await setup(page, 'leader', { options: { can_manage_settings: true }, positions })
  await page.getByRole('tab', { name: 'Cài đặt' }).click()
  await expect(page.getByRole('heading', { name: 'Người duyệt' })).toBeVisible()
  return writes
}

test('Cài đặt: hết đơn cũ thì ẩn phần của quy trình cũ, Lưu vẫn gửi đủ', async ({ page }) => {
  const writes = await openSettings(page, { director: person(3) })
  await expect(settingRows(page)).toHaveText(KEPT_ROWS)
  for (const name of ['Nhóm hàng và người mua', 'Loại tài nguyên']) await expect(page.getByRole('heading', { name })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Uỷ quyền hôm nay' })).toBeVisible()
  if (process.env.SHOTS) for (const [name, width, height] of [['desktop', 1280, 800], ['dien-thoai', 390, 844]] as const) {
    await page.setViewportSize({ width, height }); await page.screenshot({ path: `${process.env.SHOTS}/cai-dat-da-an-${name}.png`, fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Lưu', exact: true }).click()
  await expect(page.getByText('Đã lưu người duyệt.')).toBeVisible()
  expect(writes[0].body).toEqual({ treasurers: [], payment_accountant: null, chief_accountant: null, assistants: [], general_accountant: null, purchase_head: null, director: 'p3', hr_buyer: null })
})

test('Cài đặt: còn đơn cũ thì hiện đủ như trước', async ({ page }) => {
  await openSettings(page, { old_flow_open: true })
  await expect(settingRows(page)).toHaveText([...KEPT_ROWS.slice(0, 2), ...OLD_ROWS, ...KEPT_ROWS.slice(2), 'Kho Team từ ASSETCONTROL'])
  for (const name of ['Nhóm hàng và người mua', 'Loại tài nguyên']) await expect(page.getByRole('heading', { name })).toBeVisible()
})

test('Cài đặt: dòng cũ đang có người vẫn hiện, Lưu giữ người đó, gỡ rồi Lưu mới ẩn', async ({ page }) => {
  const writes = await openSettings(page, { chief_accountant: person(2) })
  await expect(settingRows(page)).toHaveText([...KEPT_ROWS.slice(0, 2), 'Kế toán trưởng', ...KEPT_ROWS.slice(2)])
  const save = page.getByRole('button', { name: 'Lưu', exact: true })
  await save.click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].body).toMatchObject({ chief_accountant: 'p2', purchase_head: null })
  await expect(save).toBeEnabled()
  await pickOption(page, page.getByRole('combobox', { name: 'Kế toán trưởng' }), /Chưa gán/)
  await expect(settingRows(page).filter({ hasText: 'Kế toán trưởng' })).toBeVisible() // not saved yet
  await save.click()
  await expect(settingRows(page)).toHaveText(KEPT_ROWS)
  expect(writes[1].body).toMatchObject({ chief_accountant: null })
})
