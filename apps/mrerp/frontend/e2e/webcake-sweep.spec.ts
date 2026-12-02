import { test, expect, type Page } from '@playwright/test'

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
        sheets = { ...sheets, sources: [{ uuid: 's1', title: '12.MR_DATA SP WIN PHIL T12.2026 EDU', gid: '0', link: 'https://docs.google.com/spreadsheets/d/x/edit#gid=0', enabled: true, last_ok_at: null, last_error: '', error: '', rows_seen: 298, added_today: 0 }] }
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

for (const width of [1280, 375]) test(`Leader at ${width}px: Cấu hình chung saves workspace and key, key never shown again`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls: string[] = []
  await page.setViewportSize({ width, height: 900 })
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=trend')
  const tab = page.getByRole('group', { name: 'Cấu hình Team' }).getByRole('button', { name: /Cấu hình chung/ })
  await tab.click()
  await expect(page).toHaveURL(/tab=general/)
  const box = page.getByRole('region', { name: 'Cấu hình chung' })
  await expect(box).toContainText('Chưa bật')
  await box.getByLabel('Workspace Webcake').fill('102285')
  await box.getByLabel('Khóa đọc').fill(TOKEN)
  await box.getByRole('button', { name: 'Lưu' }).click()
  await expect(box.getByLabel('Khóa đọc')).toHaveValue('')
  await expect(box.getByLabel('Khóa đọc')).toHaveAttribute('placeholder', `Đã lưu · …${TOKEN.slice(-4)}`)
  await box.getByRole('switch').check({ force: true })
  await expect(box).toContainText('Đang chạy')
  await expect(box).toContainText('1.618 page')
  await expect(box).toContainText('hôm nay tự lấy 17 đơn')
  expect(calls.filter(c => c.startsWith('BODY'))[0]).toContain('"webcake_org_id":"102285"')
  await expect(page.locator('body')).not.toContainText(TOKEN)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

test('Cần kiểm tra no longer lists orders the CRM has no data for', async ({ page }) => {
  const calls: string[] = []
  await mock(page, 'leader', calls)
  await page.goto('/crm/orders?team=trend')
  await page.getByRole('button', { name: /Cần kiểm tra/ }).click()
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('region', { name: 'Đơn chưa về CRM' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Lượt gửi bị từ chối' })).toHaveCount(0)
  expect(calls.some(c => c.includes('/rejections/'))).toBe(false)
})

test('Leader: the delivery log sits in Cấu hình chung and pulls a chosen order', async ({ page }) => {
  const calls: string[] = []
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=trend&tab=general')
  const review = page.locator('body')
  const missing = review.getByRole('region', { name: 'Đơn chưa về CRM' })
  await expect(missing.locator('.rr-count')).toContainText('2 đơn')
  await expect(missing.locator('tbody')).toContainText('#57120')
  await expect(missing.locator('tbody')).not.toContainText('#57122')  // already added: not a problem any more
  await expect(missing.getByRole('checkbox', { name: 'Chọn đơn #57121' })).toHaveCount(0)  // already being pulled
  await missing.getByRole('checkbox', { name: 'Chọn đơn #57120' }).check()
  await missing.getByRole('button', { name: 'Lấy về CRM (1)' }).click()
  await expect.poll(() => calls.find(c => c.startsWith('PULL'))).toContain('"display_ids":["57120"]')
  const refused = review.getByRole('region', { name: 'Lượt gửi bị từ chối' })
  await expect(refused).toContainText('Sai khóa API')
  await expect(refused).toContainText('Bỏ qua được')
})

test('Ads staff: no Cấu hình chung tab and no delivery log requests', async ({ page }) => {
  const calls: string[] = []
  await mock(page, 'ads', calls)
  await page.goto('/crm/orders?team=trend')
  await page.waitForLoadState('networkidle')
  expect(calls.some(c => c.includes('/rejections/'))).toBe(false)
  expect(calls.some(c => c.includes('/sweep/'))).toBe(false)
})

test('Leader: a delivery row opens short facts on click and closes on a second click', async ({ page }) => {
  await mock(page, 'leader', [])
  await page.goto('/crm/webcake?team=trend&tab=general')
  const missing = page.getByRole('region', { name: 'Đơn chưa về CRM' })
  const row = missing.locator('tr.rv-row', { hasText: '#57120' })
  await row.click()
  const facts = missing.locator('.rd')
  await expect(facts).toContainText('Webcake #57120 · CRM chưa có dữ liệu đơn này')
  await expect(facts).toContainText('Đơn liền trước')
  await expect(facts).toContainText('#57119 · 15:50 · How to play keyboard · DUONG · 0900•••011 · Combo 2 books')
  await expect(facts).toContainText('#57123 · 16:05')
  await expect(facts).toContainText('(đã có trong CRM)')
  await page.screenshot({ path: '../../../tmp/review-detail/delivery-open.png' })
  await expect(missing.getByText(/Webcake có đơn nhưng không gửi sang/)).toHaveCount(0)  // no explanation text
  await missing.getByRole('checkbox', { name: 'Chọn đơn #57120' }).check()  // ticking does not fold the row
  await expect(facts).toBeVisible()
  await row.click()
  await expect(missing.locator('.rd')).toHaveCount(0)
  const refused = page.getByRole('region', { name: 'Lượt gửi bị từ chối' })
  await refused.locator('tr.rv-row').first().click()
  await expect(refused.locator('.rd')).toContainText('không có số đơn')
  await expect(refused.locator('.rd')).toContainText('2 byte')
})

test('Leader pastes the company Sheet link, Enter adds it, and sees whom to share it with', async ({ page }) => {
  const calls: string[] = []
  await mock(page, 'leader', calls)
  await page.goto('/crm/webcake?team=trend&tab=general')
  const box = page.getByRole('region', { name: 'Sheet data công ty' })
  await expect(box).toContainText('crm-reader@mre-crm.iam.gserviceaccount.com')
  const input = box.getByLabel('Link Sheet data')
  await input.fill('https://docs.google.com/spreadsheets/d/1dSvudM6wxB7I5IcKQElebYa4TQE7De39hWU2JkgBbA8/edit?pli=1&gid=0#gid=0')
  await input.press('Enter')
  await expect(box).toContainText('12.MR_DATA SP WIN PHIL T12.2026 EDU')
  await expect(input).toHaveValue('')
  expect(calls.find(c => c.startsWith('SHEET'))).toContain('"team":"trend"')
})
