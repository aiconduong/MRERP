import { test, expect, type Page } from '@playwright/test'

// ADR-0080 phase 1: "Cấu hình kết nối" — Team list with CPQC source, API tree and source panel.
const seen = { id: 'team:qa', name: 'CRM - EDU', deleted: false, last_received_at: '2026-11-14T03:00:00Z' }
const teams = [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 3, unassigned: 1, attention: 0, last_order_at: seen.last_received_at, can_configure: true, page_search: '' },
  { uuid: 'trend', name: 'Trend', code: 'TR', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }]
const configs = [{ id: 'team:qa', name: 'CRM - EDU', scope: 'team', team_uuid: 'edu', version: 0, can_manage: true, last_seen_pages: 2 },
  { id: 'team:old', name: 'CRM - EDU (cũ)', scope: 'team', team_uuid: 'edu', version: 0, can_manage: true, last_seen_pages: 0 }]
const pages = [
  { page_id: 'p1', team_uuid: 'edu', employee_uuid: 'linh', employee_name: 'Linh QA', name: 'Feng Shui', location: 'https://hdglab1135.online/shui-home', state: 'active', pending: 0, last_received_at: seen.last_received_at, last_order_at: seen.last_received_at, last_api: seen, observed_apis: [seen] },
  { page_id: 'p2', team_uuid: 'edu', employee_uuid: 'linh', employee_name: 'Linh QA', name: 'Phong thủy 2', location: 'https://hdglab1135.online/fengshui-2', state: 'active', pending: 0, last_received_at: seen.last_received_at, last_order_at: seen.last_received_at, last_api: seen, observed_apis: [seen] },
  { page_id: 'p3', team_uuid: 'edu', employee_uuid: null, employee_name: 'Chưa phân bổ', name: 'Tiếng Anh cho bé', location: 'https://hdglab1131.online/english-kids', state: 'attention', pending: 1, last_received_at: null, last_order_at: null, last_api: null, observed_apis: [] }]
const source = {
  team: 'edu', can_refresh: true,
  source: { fingerprint: 'a1b2c3d4', checked_at: null, configured: true },
  accounts: [
    { account_id: 'act_2500020573817652', name: 'MR - EDU 110', currency: 'USD', access: 'unknown', account_status: null, business: null, last_fetched_at: '2026-11-14T02:04:00Z', error_code: '', error: '', cpqc: 'counting', shared_with: [] },
    { account_id: 'act_1831646914848749', name: 'MR - EDU 115', currency: 'USD', access: 'missing_permission', account_status: null, business: null, last_fetched_at: null, error_code: 'permission', error: 'Nguồn không có quyền đọc tài khoản này.', cpqc: 'blocked', shared_with: [] }]}
const refreshed = { ...source, source: { fingerprint: 'a1b2c3d4', checked_at: '2026-11-14T04:00:00Z', configured: true, identity: { id: '122129416923024771', name: 'EDU' }, app: { id: '1287450093312214', name: 'MRE CRM Reader' }, permissions: ['ads_read'], businesses: [{ id: '1029384756', name: 'MR ECOM BM' }] },
  accounts: [{ ...source.accounts[0], access: 'readable', business: { id: '1029384756', name: 'MR ECOM BM' }, shared_with: ['Trend'] }, source.accounts[1]] }

async function mock(page: Page, opts: { sourceStatus?: number; canConfigure?: boolean } = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = []
  await page.route('**/api/v1/crm/**', async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname
    calls.push({ method: req.method(), path, body: req.method() === 'POST' ? req.postDataJSON() : undefined })
    if (path.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: pages.length, results: pages } })
    if (path.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams, people: [{ uuid: 'linh', name: 'Linh QA', source_code: 'LINHTX', team_uuid: 'edu' }], configurations: configs, api_filters: [seen], unverified_pages: 1 } })
    if (path.endsWith('/campaigns/source/')) {
      if (opts.sourceStatus) return route.fulfill({ status: opts.sourceStatus, json: { detail: 'Không có quyền' } })
      if (req.method() === 'POST') return route.fulfill({ json: refreshed })
      if (u.searchParams.get('team')) return route.fulfill({ json: source })
      return route.fulfill({ json: { teams: [{ team: 'edu', configured: true, identity: { id: '122129416923024771', name: 'EDU' }, accounts: 2, missing_permission: 1 }, { team: 'trend', configured: false, identity: null, accounts: 0, missing_permission: 0 }] } })
    }
    if (path.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: !!opts.canConfigure } })
    return route.fulfill({ status: 404, json: {} })
  })
  return calls
}

test('team list shows CPQC source; team shows API tree and source panel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const calls = await mock(page)
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await page.getByRole('button', { name: 'Về danh sách Team' }).click()
  await expect(page.locator('.wc-heading h1')).toHaveText('Cấu hình kết nối')
  const edu = page.getByRole('row').filter({ hasText: 'EDU' }).first()
  await expect(edu).toContainText('EDU')
  await expect(edu).toContainText('1 thiếu quyền')
  await expect(page.getByRole('row').filter({ hasText: 'Trend' })).toContainText('Chưa có')
  await edu.getByRole('button', { name: 'Xem page' }).click()

  // Tree: API → nhân sự → page, including an API with no pages and the unverified bucket.
  const tree = page.locator('table.wc-tree')
  await expect(tree.locator('.wc-api-row')).toHaveText([/CRM - EDU2 nhân sự|CRM - EDU1 nhân sự · 2 page/, /CRM - EDU \(cũ\)0 nhân sự · 0 page/, /Chưa xác minh API1 nhân sự · 1 page/])
  await expect(tree.locator('.wc-person-row')).toHaveText([/Linh QA · 2 page/, /Chưa phân bổ nhân sự · 1 page/])
  await expect(tree.getByText('Chưa có page nào gửi đơn qua API này')).toBeVisible()
  await tree.getByRole('button', { name: 'CRM - EDU', exact: true }).click()
  await expect(tree.getByText('Feng Shui', { exact: true })).toBeHidden()
  await tree.getByRole('button', { name: 'CRM - EDU', exact: true }).click()
  await expect(tree.getByText('Feng Shui', { exact: true })).toBeVisible()
  await expect(tree.getByRole('button', { name: 'Phân bổ', exact: true })).toBeVisible()

  // CPQC source: no identity until checked; token never shown; refresh fills identity and BM.
  const panel = page.locator('section.cpqc-source')
  await expect(panel.getByText('Chưa kiểm tra', { exact: true }).first()).toBeVisible()
  await expect(panel.locator('code.cpqc-secret')).toHaveText('••••••••••••••••')
  await panel.getByRole('button', { name: 'Hiện' }).click()
  await expect(panel.locator('code.cpqc-secret')).toHaveText('•••• mã nhận diện a1b2c3d4')
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 115' })).toContainText('Thiếu quyền')
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 115' })).toContainText('Không tính được')
  await panel.getByRole('button', { name: 'Kiểm tra lại' }).click()
  await expect(panel).toContainText('EDU · ID 122129416923024771')
  await expect(panel).toContainText('MR ECOM BM · ID 1029384756')
  await expect(panel).toContainText('MRE CRM Reader · App ID 1287450093312214')
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 110' })).toContainText('Chung với Trend')
  expect(calls.filter(c => c.method === 'POST' && c.path.endsWith('/campaigns/source/'))).toEqual([{ method: 'POST', path: '/api/v1/crm/campaigns/source/', body: { team: 'edu', action: 'refresh' } }])

  // Đổi token: the form stays hidden for anyone the server does not designate.
  await panel.getByRole('button', { name: 'Đổi token' }).click()
  await expect(panel.getByText('Chỉ người được chỉ định mới thấy ô nhập token.')).toBeVisible()
  await expect(panel.locator('input[type=password], textarea')).toHaveCount(0)

  for (const width of [1360, 390]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy(); if (process.env.CONNECTION_SHOTS) await page.screenshot({ path: `${process.env.CONNECTION_SHOTS}/team-${width}.png`, fullPage: true }) }
  expect(errors).toEqual([])
})

test('roles without CPQC access keep the Webcake tree and hide the source panel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await mock(page, { sourceStatus: 403 })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  await expect(page.locator('table.wc-tree .wc-api-row').first()).toBeVisible()
  await expect(page.locator('section.cpqc-source')).toHaveCount(0)
  await page.getByRole('button', { name: 'Về danh sách Team' }).click()
  await expect(page.getByRole('columnheader', { name: 'Nguồn CPQC' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('designated operator sees the token form inside the source panel', async ({ page }) => {
  await mock(page, { canConfigure: true })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  const panel = page.locator('section.cpqc-source')
  await panel.getByRole('button', { name: 'Đổi token' }).click()
  await expect(panel.locator('input[type=password], textarea').first()).toBeVisible()
})
