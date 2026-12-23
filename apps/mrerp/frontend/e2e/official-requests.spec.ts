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
    category: null, parent: null, payments: [], quotes: [], max_quotes: 3, voucher_no: '',
    my_decision: null, blocked_by_other_step: false, sla_used_minutes: 10, sla_limit_minutes: 480, next_reminder_at: '2026-11-19T05:12:00Z', ...overrides,
  }
}

const ROUTE = ['Leader xác nhận', 'Thủ quỹ kiểm tra', 'CEO đồng ý', 'Kế toán trưởng duyệt cuối'].map((label, step) => ({ step, key: ['leader', 'cashier', 'ceo', 'final'][step], label, people: [], skipped: false }))
const BUY_GOODS = [['leader', 'Leader duyệt'], ['boss', 'Sếp duyệt'], ['hr_pay', 'HCNS chuyển khoản, up bill']].map(([key, label], step) => ({ step, key, label, people: [], skipped: false }))
const BUY_DEVICE = [['hr_check', 'HCNS kiểm tra'], ['boss', 'Sếp duyệt'], ['hr_pay', 'HCNS mua, up bill']].map(([key, label], step) => ({ step, key, label, people: [], skipped: false }))
const INTERNAL = [['ceo', 'CEO duyệt'], ['boss', 'Sếp duyệt']].map(([key, label], step) => ({ step, key, label, people: [], skipped: false }))

async function setup(page: Page, role: Role) {
  // The fixture requests are dated 19/11/2026 and the archive opens on the current month: pin the clock to that month.
  await page.clock.install({ time: new Date('2026-11-20T09:00:00+07:00') })
  const writes: { path: string; body: unknown }[] = []
  let item = detail(role === 'leader' ? { can_decide: true, can_return: true, can_cancel: false } : {})
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname
    if (p === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: role, display_name: 'Demo', employee_code: 'DEMO01', employee_uuid: 'me', capabilities: [] } })
    if (p === '/api/v1/approvals/form-options/') return route.fulfill({ json: {
      creatable: ['buy_digital', 'buy_hard', 'buy_device', 'doc_sign', 'proposal', 'general'],
      limits: { buy_digital: 500000, buy_hard: 500000, buy_device: 500000, buy_admin: 500000 },
      resource_types: [{ uuid: 't', code: 'chatgpt', name: 'ChatGPT', is_active: true, sort: 60 }, { uuid: 'v', code: 'via', name: 'Via', is_active: true, sort: 20 }],
      route: INTERNAL,
      routes: { buy_digital: BUY_GOODS, buy_hard: BUY_GOODS, buy_device: BUY_DEVICE, doc_sign: INTERNAL, proposal: INTERNAL, general: INTERNAL, purchase: ROUTE, payment: ROUTE, signature: ROUTE }, missing_by_kind: {}, missing_steps_by_kind: {}, categories: [], payable: [], pending_lock: 0, stand_in_people: [],
      missing: [], team_name: 'Alpha', stock_connected: false, can_view_archive: role === 'finance', can_manage_settings: false, can_delegate: false,
      todo_count: role === 'leader' ? 1 : 0, sees_others: role !== 'staff' } })
    if (p === '/api/v1/approvals/requests/' && req.method() === 'POST') { writes.push({ path: p, body: req.postData() }); return route.fulfill({ status: 201, json: item }) }
    if (p === '/api/v1/approvals/requests/') {
      const scope = url.searchParams.get('scope')
      const rows = scope === 'todo' ? (role === 'leader' && item.status === 'in_review' && item.current_step === 0 ? [item] : []) : [item]
      return route.fulfill({ json: { count: rows.length, next: null, results: rows } })
    }
    if (p === '/api/v1/approvals/requests/r1/decide/') {
      const body = req.postDataJSON(); writes.push({ path: p, body })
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

test('Nhân sự: chỉ một danh sách, form đổi theo loại, không có Lưu trữ', async ({ page }) => {
  const writes = await setup(page, 'staff')
  await expect(page.getByRole('tab', { name: 'Yêu cầu của tôi' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Lưu trữ' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Tạo yêu cầu' }).click()
  await expect(page.getByText('Liên quan tiền', { exact: true })).toBeVisible()
  await expect(page.getByText('Không liên quan tiền', { exact: true })).toBeVisible()
  for (const kind of ['Mua nguyên liệu số', 'Mua nguyên liệu cứng', 'Mua trang thiết bị', 'Ký văn bản', 'Đề xuất chủ trương', 'Khác']) {
    await expect(page.getByRole('button', { name: kind })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Mua đồ hành chính' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Mua nguyên liệu số' }).click()
  await expect(page.getByLabel('Số tiền')).toBeVisible()
  await expect(page.getByText('Ngày cần')).toBeVisible()
  await expect(page.getByText('Ngày cần xử lý')).toHaveCount(0)
  await page.getByRole('button', { name: 'Ký văn bản' }).click()
  await expect(page.getByLabel('Số tiền')).toHaveCount(0)
  await expect(page.getByText('Ngày cần xử lý')).toBeVisible()
  await expect(page.getByText('Mức độ')).toBeVisible()
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect(page.getByText('Cần ít nhất 1 tệp.')).toBeVisible()
  expect(writes).toHaveLength(0)
  await page.getByLabel('Ngày cần xử lý').fill('2030-01-10')
  await page.getByRole('button', { name: 'Quan trọng' }).click()
  await page.getByLabel('Nội dung').fill('Trình hợp đồng thuê văn phòng')
  await page.locator('.rq-drop input[type=file]').setInputFiles({ name: 'hop-dong.png', mimeType: 'image/png', buffer: PNG })
  await page.getByRole('button', { name: 'Gửi yêu cầu' }).click()
  await expect(page.getByText('YC-0001 đã gửi.')).toBeVisible()
  expect(String(writes[0].body)).toContain('doc_sign')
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
