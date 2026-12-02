import { test, expect, type Page } from '@playwright/test'

// ADR-0090: Team list on the left, Doanh số / CPQC, one tile per source; accountants and BackOffice cannot open it.
const teams = [
  { uuid: 'edu', name: 'EDU', code: 'EDU', pages: 2, unassigned: 1, attention: 0, last_order_at: '2026-11-18T03:00:00Z', can_configure: true, page_search: '' },
  { uuid: 'trend', name: 'Trend Ads', code: 'TREND_ADS', pages: 0, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' },
]

async function mock(page: Page, ctx: Record<string, unknown>, calls: string[] = []) {
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), p = u.pathname
    calls.push(p)
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'qa', team_uuid: 'edu', team_read_access: true, teams: teams.map(({ uuid, name, code }) => ({ uuid, name, code })), employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true }, ...ctx } })
    if (p.endsWith('/webcake/manage/pages/')) return route.fulfill({ json: { count: 1, results: [{ page_id: 'p1', team_uuid: 'edu', employee_uuid: null, employee_name: '', name: 'Feng Shui', location: 'https://page.example/shui', state: 'active', pending: 0, last_received_at: null, last_order_at: null, last_api: null, observed_apis: [], today_orders: 4, today_sales: '1914206' }] } })
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams, people: [], configurations: [], api_filters: [], unverified_pages: 1 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team')
      ? { team: 'edu', can_refresh: false, source: { fingerprint: 'a1b2c3d4', checked_at: null, configured: true, kind: 'shared', shared_teams: 2, permissions: ['ads_read'], businesses: [] }, accounts: [] }
      : { teams: [{ team: 'edu', configured: true, identity: { id: '1', name: 'EDU' }, accounts: 3, missing_permission: 0 }, { team: 'trend', configured: false, identity: null, accounts: 0, missing_permission: 0 }] } })
    if (p.endsWith('/google/sources/')) return route.fulfill({ json: { teams: [] } })
    if (p.endsWith('/google/configuration/')) return route.fulfill({ json: { configured: false, can_configure: ctx.role === 'ceo', can_restore: false, mcc: null, identity: null, fingerprint: null, previous: null, accounts: [] } })
    if (p.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: false, can_create: false, source: 'shared', shared_teams: 2 } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
}

for (const width of [1280, 375]) test(`CEO at ${width}px: Team list, two screens, tiles and planned sources`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await page.setViewportSize({ width, height: 900 })
  const calls: string[] = []
  await mock(page, { role: 'ceo', can_open_connections: true }, calls)
  await page.goto('/crm/webcake?team=edu')
  const nav = page.getByRole('navigation', { name: 'Chọn Team' })
  await expect(nav.getByRole('button')).toHaveCount(3)
  await expect(nav.getByRole('button', { name: /EDU/ })).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.cx-head h1')).toHaveText('EDU')
  const sales = page.getByRole('group', { name: 'Nguồn doanh số' })
  await expect(sales.getByRole('button')).toHaveText([/Webcake.*Đang nhận đơn|Đang nhận đơn.*Webcake/, /LadiPage/, /Shopee shop/, /TikTok Shop/])  // ADR-0109: LadiPage next to Webcake
  await expect(page.locator('table.wc-tree .wc-page-row')).toContainText('Feng Shui')
  // User 28/11: orders and sales of the day per Webcake page, as in the LadiPage table.
  await expect(page.locator('table.wc-tree thead')).toContainText('Doanh số hôm nay')
  if (width > 760) await expect(page.locator('table.wc-tree .wc-page-row')).toContainText('1.914.206')
  const before = calls.length
  await sales.getByRole('button', { name: /Shopee shop/ }).click()
  await expect(page.getByRole('region', { name: 'Shopee shop' })).toContainText('Sắp có')
  expect(calls.length).toBe(before)  // a planned source makes no request
  await page.getByRole('button', { name: 'CPQC', exact: true }).click()
  await expect(page).toHaveURL(/tab=cpqc/)
  const cost = page.getByRole('group', { name: 'Nguồn CPQC' })
  await expect(cost.getByRole('button')).toHaveCount(4)
  await expect(cost.getByRole('button', { name: /Facebook Ads/ })).toContainText('Đang đọc')
  await expect(page.locator('section.cpqc-source')).toBeVisible()
  await cost.getByRole('button', { name: /Google Ads/ }).click()
  await expect(cost.getByRole('button', { name: /Google Ads/ })).toContainText('Chưa kết nối')
  await expect(page.getByRole('region', { name: 'Google Ads', exact: true }).getByLabel('Mã MCC')).toBeVisible()
  await nav.getByRole('button', { name: /Trend Ads/ }).click()
  await expect(page.locator('.cx-head h1')).toHaveText('Trend Ads')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  expect(errors).toEqual([])
})

test('accountant and BackOffice: no menu entry, the screen is refused and never requested', async ({ page }) => {
  const calls: string[] = []
  await mock(page, { role: 'accountant', can_open_connections: false }, calls)
  await page.goto('/crm/webcake?team=edu')
  await expect(page.getByRole('alert')).toContainText('Bạn không có quyền vào Cấu hình kết nối.')
  await expect(page.getByRole('link', { name: 'Cấu hình kết nối' })).toHaveCount(0)
  expect(calls.some(p => p.includes('/webcake/manage'))).toBe(false)
})
