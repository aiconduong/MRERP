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

async function mock(page: Page, role: string, calls: string[]) {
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
    if (p.endsWith('/webcake/manage/sheets/')) {
      if (req.method() === 'POST') {
        calls.push('SHEET ' + req.postData())
        const b = req.postDataJSON()
        sheets = { ...sheets, sources: [...sheets.sources, { uuid: 's' + (sheets.sources.length + 1), kind: b.kind, kind_label: b.kind === 'costs' ? 'Chi phí' : 'Đơn hàng', title: '12.MR_DATA SP WIN PHIL T12.2026 EDU', gid: '0', link: 'https://docs.google.com/spreadsheets/d/x/edit#gid=0', enabled: true, last_ok_at: null, last_error: '', error: '', rows_seen: 298, added_today: 0 }] }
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
  await expect(box.getByText('Chưa có Sheet nào.')).toBeVisible()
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
  const save = box.getByRole('button', { name: 'Lưu' })
  await expect(save).toBeDisabled()
  await box.getByRole('textbox', { name: 'Link Sheet' }).fill('https://docs.google.com/spreadsheets/d/' + 'a'.repeat(30) + '/edit#gid=0')
  await save.click()
  await box.getByRole('combobox', { name: 'Loại Sheet' }).selectOption('costs')
  await box.getByRole('textbox', { name: 'Link Sheet' }).fill('https://docs.google.com/spreadsheets/d/' + 'b'.repeat(30) + '/edit#gid=7')
  await box.getByRole('textbox', { name: 'Link Sheet' }).press('Enter')
  const rows = box.getByRole('table', { name: 'Sheet đã lưu' }).locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Sheet đơn hàng')
  await expect(rows.nth(1)).toContainText('Sheet chi phí')
  const posts = calls.filter(c => c.startsWith('SHEET ')).map(c => JSON.parse(c.slice(6)).kind)
  expect(posts).toEqual(['orders', 'costs'])
  expect(calls.some(c => c.includes('/webcake/manage/sweep/'))).toBe(false)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/sheet-tab-${width}.png`, fullPage: false })
})
