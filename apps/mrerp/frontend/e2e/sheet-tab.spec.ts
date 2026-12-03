import { test, expect, type Page } from '@playwright/test'

// User 02/12/2026: "Cấu hình chung" is gone; the Team tab "Sheet" keeps several Sheets (orders / costs) with Save.
// ADR-0107 (26/11): "Cấu hình chung" (CRM reads every page). ADR-0119 (user 01/12/2026): orders the CRM has no data
// for (skipped numbers, refused deliveries) left "Cần kiểm tra" for "Cấu hình chung"; the company Sheet fills them.
const teams = [{ uuid: 'trend', name: 'Trend Ads', code: 'TRENDADS', pages: 1618, unassigned: 1618, attention: 0, last_order_at: '2026-11-26T03:00:00Z', can_configure: true, page_search: '' }]
const log = {
  date: '2026-11-26', received: 267, held: 4, rejected: 1, missing: 1, recovered: 0, limit: 16384,
  webcake_total: 294, webcake_received: 267, gap_missing: 2,
  gaps: [
    { display_id: '57120', from: '2026-11-26T08:50:00Z', to: '2026-11-26T08:55:00Z', recovered_at: null, recovered_by: null, state: 'missing', state_label: 'Chưa vào CRM', note: '',
      before: { display_id: '57119', ordered_at: '2026-11-26 15:50:00', page_name: 'How to play keyboard', ads_code: 'DUONG', name: 'QA', phone: '0900•••011', product: 'Combo 2 books', amount: '1199', currency: 'PHP', state: 'accepted' },
      after: { display_id: '57123', ordered_at: '2026-11-26 16:05:00', page_name: 'How to play keyboard', ads_code: 'DUONG', name: 'QA', phone: '0900•••012', product: '1 book', amount: '899', currency: 'PHP', state: 'accepted' } },
    { display_id: '57121', from: '2026-11-26T08:55:00Z', to: '2026-11-26T09:00:00Z', recovered_at: null, recovered_by: null, state: 'pulling', state_label: 'Đang lấy', note: '' },
    { display_id: '57122', from: '2026-11-26T09:00:00Z', to: '2026-11-26T09:05:00Z', recovered_at: '2026-11-26T09:20:00Z', recovered_by: 'history', state: 'added', state_label: 'Đã bổ sung vào CRM', note: '' },
  ],
  results: [{ id: 'r1', reason: 'bad_key', status: 401, code: 'authentication_failed', size: 2, page_id: null, page_name: '', display_id: '', placed_at: '', seen_at: '2026-11-26T08:55:41Z', attempts: 1, team_known: false }],
  workspace: { organization_id: '144218', name: '' }, pull: { configured: true, active: false },
}
const TOKEN = 'synthetic-read-key-'.repeat(4)
// ADR-0126: synthetic answer of the Sheet tab's read-only check (no real customer data).
const health = {
  month: '2026-12',
  orders: {
    sheet: { read_at: '2026-12-03T03:40:00Z', error: '', error_text: '' },
    tasks: [
      { kind: 'unowned_codes', level: 'bad', title: '3 mã Ads chưa có nhân sự · 1.170 đơn chưa tính cho ai', codes: [{ code: 'BHANH', orders: 516 }, { code: 'TIENHOC', orders: 447 }, { code: 'THUYBICH', orders: 207 }],
        steps: ['Mở hồ sơ ERP của người chạy mã.', 'Điền ô Mã Ads đúng như trên form.', 'Lưu: đơn của mã đó tự chuyển sang người này.'], action: { label: 'Mở hồ sơ ERP', target: 'erp_people' } },
      { kind: 'left', level: 'warn', title: 'MANHLC: người giữ mã đã nghỉ, còn 9 đơn sau ngày nghỉ', detail: 'Mã vẫn chạy sau ngày nghỉ. Chọn người nhận các đơn này.', action: { label: 'Xem 9 đơn', target: 'review', reason: 'employee_left_before_order' } },
    ],
    compare: {
      crm_total: '412880000', sheet_total: '418960000', difference: '-6080000', crm_orders: 1204, sheet_orders: 1212, unpriced_rows: 0,
      reasons: [
        { kind: 'rate', orders: 0, amount: '0', label: 'Tỷ giá', detail: 'Không phải lý do: Sheet đơn hàng không có cột tiền, CRM tính giá từ lựa chọn trên form và quy đổi hai bên bằng cùng tỷ giá (1 THB = 735 ₫).' },
        { kind: 'sheet_only', orders: 8, amount: '-5140000', label: '8 đơn Sheet có, CRM không có', detail: 'xem danh sách bên dưới' },
        { kind: 'crm_only', orders: 2, amount: '1470000', label: '2 đơn CRM có, Sheet không có', detail: 'xem danh sách bên dưới' },
        { kind: 'price', orders: 3, amount: '-2410000', label: '3 đơn cùng đơn nhưng khác tiền', detail: '' },
      ],
      sheet_only: [{ at: '2026-12-03T07:22:00Z', phone: '09•••4471', code: 'BHANH', product: 'Combo 2 sách', option: '', amount: '1299', currency: 'THB', why: 'not_received', why_text: 'Webcake chưa gửi đơn này về CRM', note: '' }],
      sheet_only_count: 8,
      crm_only: [{ at: '2026-12-02T10:00:00Z', phone: '08•••2093', page: 'sach-th/combo-2', amount: '699', currency: 'THB' }], crm_only_count: 2,
    },
  },
  costs: {
    sheet: { read_at: '2026-12-03T03:39:00Z', error: '', error_text: '' },
    tasks: [{ kind: 'token', level: 'bad', title: 'Token 2 Facebook lỗi · 12 tài khoản không đọc được chi phí', steps: ['Lấy token mới (quyền ads_read) từ Business Manager.'], action: { label: 'Đổi token', target: 'cpqc' } }],
    missing_accounts: [{ id: 'act_1029384756123', platform: 'Facebook', why: 'not_added', why_text: 'Chưa thêm vào CRM' }, { id: '482-119-7730', platform: 'Google', why: 'not_seen', why_text: 'MCC của Team không thấy tài khoản này' }],
    compare_note: 'Chưa so tổng CPQC: cần mẫu cột của Sheet chi phí (cột ngày, tài khoản, tiền, tỷ giá).',
  },
}
const empty = { month: '2026-12', orders: { sheet: null, tasks: [], compare: null }, costs: { sheet: null, tasks: [], missing_accounts: null, compare_note: '' } }

async function mock(page: Page, role: string, calls: string[], answer: unknown = empty) {
  let sweep: Record<string, unknown> = { configured: false, enabled: false, webcake_org_id: '', key_hint: '', state: 'off' }
  let sheets: { service_account: string; sources: Record<string, unknown>[] } = { service_account: 'crm-reader@mre-crm.iam.gserviceaccount.com', sources: [] }
  await page.route('**/api/**', route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname
    calls.push(req.method() + ' ' + p)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'qa', team_uuid: 'trend', team_read_access: true, teams: teams.map(({ uuid, name, code }) => ({ uuid, name, code })), employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true }, can_open_connections: role !== 'ads' } })
    if (p.endsWith('/webcake/manage/sweep/')) {
      if (req.method() === 'PUT') {
        const b = req.postDataJSON(); calls.push('BODY ' + JSON.stringify(b))
        sweep = { configured: true, enabled: b.enabled, webcake_org_id: b.webcake_org_id, key_hint: b.token ? b.token.slice(-4) : sweep.key_hint, state: b.enabled ? 'ok' : 'off', pages_seen: 1618, last_ok_at: '2026-11-26T07:40:00Z', orders_added_today: 17 }
      }
      return route.fulfill({ json: sweep })
    }
    if (p.endsWith('/webcake/manage/sheets/health/')) return route.fulfill({ json: answer })
    if (p.endsWith('/webcake/manage/sheets/')) {
      if (req.method() === 'POST') {
        calls.push('SHEET ' + req.postData())
        const b = req.postDataJSON()
        sheets = { ...sheets, sources: [...sheets.sources, { uuid: 's' + (sheets.sources.length + 1), kind: b.kind, kind_label: b.kind === 'costs' ? 'Chi phí' : 'Đơn hàng', title: '12.MR_DATA SP WIN PHIL T12.2026 EDU', gid: '0', link: 'https://docs.google.com/spreadsheets/d/x/edit#gid=0', enabled: true, last_ok_at: b.kind === 'blacklist' ? '2026-12-03T07:40:00Z' : null, last_error: '', error: '', rows_seen: b.kind === 'blacklist' ? 3525 : 298, added_today: 0 }] }
        return route.fulfill({ status: 201, json: sheets })
      }
      return route.fulfill({ json: sheets })
    }
    if (p.endsWith('/webcake/manage/rejections/pull/')) { calls.push('PULL ' + req.postData()); return route.fulfill({ status: 202, json: { uuid: 'run', count: 1 } }) }
    if (p.endsWith('/webcake/manage/rejections/')) return route.fulfill({ json: log })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams, people: [], configurations: [], api_filters: [], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: { teams: [] } })
    if (p.endsWith('/webcake/review/groups/')) return route.fulfill({ json: { count: 0, order_count: 0, results: [] } })
    if (p.endsWith('/webcake/review/')) return route.fulfill({ json: { count: 0, pending_count: 0, results: [], can_manage_mapping: false } })
    return route.fulfill({ json: { count: 0, results: [], version: '1', sales: {} } })
  })
}

for (const width of [1280, 375]) test(`Leader at ${width}px: Sheet tab saves an order Sheet and a cost Sheet`, async ({ page }) => {
  const calls: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=trend')
  const tab = page.getByRole('group', { name: 'Cấu hình Team' }).getByRole('button', { name: 'Sheet' })
  await tab.click()
  const box = page.getByRole('region', { name: 'Sheet của Team' })
  await expect(box).toBeVisible()
  await expect(page.getByText('Workspace Webcake')).toHaveCount(0)
  await expect(page.getByText('Khóa đọc')).toHaveCount(0)
  await expect(page.getByText('Tự đọc đơn')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Lấy về CRM/ })).toHaveCount(0)
  await expect(box.getByText('Chưa dán Sheet')).toHaveCount(3)
  // User 02/12/2026: the steps sit behind one row (closed by default) instead of fine print under the form.
  const guide = box.locator('details.sh-guide')
  await expect(guide).not.toHaveAttribute('open', '')
  await expect(box.getByText('crm-reader@mre-crm.iam.gserviceaccount.com')).toBeHidden()
  await box.getByText('Hướng dẫn đối chiếu với Sheet').click()
  await expect(box.getByText('crm-reader@mre-crm.iam.gserviceaccount.com')).toBeVisible()
  await expect(box.getByRole('link', { name: 'trang Google Sheets API' })).toHaveAttribute('href', /sheets\.googleapis\.com\?project=mre-crm$/)
  await page.screenshot({ path: `test-results/sheet-guide-open-${width}.png`, fullPage: false })
  await box.getByText('Hướng dẫn đối chiếu với Sheet').click()
  await expect(box.getByText('crm-reader@mre-crm.iam.gserviceaccount.com')).toBeHidden()
  const orders = box.locator('details.shp', { hasText: 'Sheet đơn hàng' })
  const save = orders.getByRole('button', { name: 'Lưu' })
  await expect(save).toBeDisabled()
  await orders.getByRole('textbox', { name: 'Link Sheet đơn hàng' }).fill('https://docs.google.com/spreadsheets/d/' + 'a'.repeat(30) + '/edit#gid=0')
  await save.click()
  await expect(orders.getByRole('list', { name: 'Sheet đơn hàng đã lưu' }).getByRole('listitem')).toHaveCount(1)
  const costs = box.locator('details.shp', { hasText: 'Sheet chi phí' })
  await costs.locator('summary').click()
  await costs.getByRole('textbox', { name: 'Link Sheet chi phí' }).fill('https://docs.google.com/spreadsheets/d/' + 'b'.repeat(30) + '/edit#gid=7')
  await costs.getByRole('textbox', { name: 'Link Sheet chi phí' }).press('Enter')
  await expect(costs.getByRole('list', { name: 'Sheet chi phí đã lưu' }).getByRole('listitem')).toHaveCount(1)
  const posts = calls.filter(c => c.startsWith('SHEET ')).map(c => JSON.parse(c.slice(6)).kind)
  expect(posts).toEqual(['orders', 'costs'])
  expect(calls.some(c => c.includes('/webcake/manage/sweep/'))).toBe(false)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/sheet-tab-${width}.png`, fullPage: false })
})

// ADR-0125 (user 03/12/2026): the Team's `sdt` tab is saved as "Danh sách đen"; it is read at once (the CRM mirrors it
// every 10 minutes) and the row says how many numbers block this Team's orders.
for (const width of [1280, 375]) test(`Leader at ${width}px: Sheet tab saves the Team blacklist tab`, async ({ page }) => {
  const calls: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=trend')
  await page.getByRole('group', { name: 'Cấu hình Team' }).getByRole('button', { name: 'Sheet' }).click()
  const box = page.getByRole('region', { name: 'Sheet của Team' })
  const black = box.locator('details.shp', { hasText: 'Danh sách đen' })
  await black.locator('summary').click()
  await black.getByRole('textbox', { name: 'Link Danh sách đen' }).fill('https://docs.google.com/spreadsheets/d/' + 'c'.repeat(30) + '/edit#gid=9')
  await black.getByRole('button', { name: 'Lưu' }).click()
  const row = black.getByRole('list', { name: 'Danh sách đen đã lưu' }).getByRole('listitem')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('đang chặn 3.525 số của Team')
  expect(calls.filter(c => c.startsWith('SHEET ')).map(c => JSON.parse(c.slice(6)).kind)).toEqual(['blacklist'])
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/sheet-blacklist-${width}.png`, fullPage: false })
})

// ADR-0126 (user 03/12/2026): each Sheet opens to its problems: tasks with steps, why the sales differ (rate first),
// orders on one side only, and ad accounts the Sheet has that the CRM does not read.
for (const width of [1440, 375]) test(`Leader at ${width}px: Sheet tab lists the problems of each Sheet`, async ({ page }) => {
  const calls: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'leader', calls, health)
  await page.goto('/crm/webcake?team=trend')
  await page.getByRole('group', { name: 'Cấu hình Team' }).getByRole('button', { name: 'Sheet' }).click()
  const box = page.getByRole('region', { name: 'Sheet của Team' })
  const orders = box.locator('details.shp', { hasText: 'Sheet đơn hàng' })
  await expect(orders).toHaveAttribute('open', '')
  await expect(orders.locator('summary')).toContainText('lệch −6.080.000 ₫ · 2 việc')
  await expect(orders.getByText('Doanh số tháng 12 lệch −6.080.000 ₫ · vì sao')).toBeVisible()
  await expect(orders.locator('.shp-why tbody tr').nth(1)).toContainText(/^Tỷ giáKhông phải lý do/)
  await expect(orders.locator('tr.tot')).toContainText('−6.080.000')
  const tasks = orders.getByRole('list', { name: 'Việc cần làm' }).locator(':scope > li')
  await expect(tasks).toHaveCount(2)
  await expect(tasks.nth(0)).toContainText('BHANH 516 đơn')
  await expect(orders.getByRole('table', { name: 'Đơn Sheet có, CRM chưa cộng' })).toContainText('Webcake chưa gửi đơn này về CRM')
  await orders.getByRole('tab', { name: /CRM có, Sheet không/ }).click()
  await expect(orders.getByRole('table', { name: 'Đơn CRM có, Sheet không' })).toContainText('sach-th/combo-2')
  const costs = box.locator('details.shp', { hasText: 'Sheet chi phí' })
  await expect(costs).toHaveAttribute('open', '')
  await expect(costs.locator('summary')).toContainText('thiếu 2 tài khoản · 1 việc')
  await expect(costs.getByRole('table', { name: 'Tài khoản có trong Sheet, CRM chưa đọc' }).locator('tbody tr')).toHaveCount(2)
  await expect(costs.getByText(/Chưa so tổng CPQC/)).toHaveCount(0)  // no cost Sheet saved in this mock
  expect(calls.some(c => c.includes('/sheets/health/'))).toBe(true)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/sheet-health-${width}.png`, fullPage: true })
  await costs.getByRole('button', { name: 'Đổi token' }).click()
  await expect(page.getByRole('group', { name: 'Cấu hình Team' }).getByRole('button', { name: 'CPQC' })).toHaveAttribute('aria-pressed', 'true')
})
