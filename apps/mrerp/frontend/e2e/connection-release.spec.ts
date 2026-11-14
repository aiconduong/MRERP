import { test, expect } from '@playwright/test'

// Exact production bundle (live baseline + ADR-0080 phase 1) served from tmp; API mocked.
test('production bundle: Cấu hình kết nối menu, API tree and CPQC source', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  const seen = { id: 'team:qa', name: 'CRM - EDU', deleted: false, last_received_at: '2026-11-14T03:00:00Z' }
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), p = u.pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: 'qa', team_uuid: 'edu', team_read_access: true, teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU' }], employees: [], history_window: { min: null, max: null, current_month: '2026-11', unrestricted: true } } })
    if (p.endsWith('/webcake/manage/pages/')) { expect(u.searchParams.get('page_size')).toBe('500'); return route.fulfill({ json: { count: 1, results: [{ page_id: 'p1', team_uuid: 'edu', employee_uuid: 'linh', employee_name: 'Linh QA', name: 'Feng Shui', location: 'https://hdglab1135.online/shui-home', state: 'active', pending: 0, last_received_at: seen.last_received_at, last_order_at: seen.last_received_at, last_api: seen, observed_apis: [seen] }] } }) }
    if (p.endsWith('/webcake/manage/')) return route.fulfill({ json: { teams: [{ uuid: 'edu', name: 'EDU', code: 'EDU', pages: 1, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }], people: [], configurations: [{ id: 'team:qa', name: 'CRM - EDU', scope: 'team', team_uuid: 'edu', version: 0, can_manage: true, last_seen_pages: 1 }], api_filters: [seen], unverified_pages: 0 } })
    if (p.endsWith('/campaigns/source/')) return route.fulfill({ json: u.searchParams.get('team') ? { team: 'edu', can_refresh: true, source: { fingerprint: 'a1b2c3d4', checked_at: '2026-11-14T04:00:00Z', configured: true, identity: { id: '122129416923024771', name: 'EDU' }, app: { id: '1287450093312214', name: 'MRE CRM Reader' }, permissions: ['ads_read'], businesses: [] }, accounts: [{ account_id: 'act_1831646914848749', name: 'MR - EDU 115', currency: 'USD', access: 'missing_permission', account_status: null, business: null, last_fetched_at: null, error_code: 'permission', error: 'Nguồn không có quyền đọc tài khoản này.', cpqc: 'blocked', shared_with: [] }] } : { teams: [{ team: 'edu', configured: true, identity: { id: '1', name: 'EDU' }, accounts: 1, missing_permission: 1 }] } })
    if (p.endsWith('/facebook/configuration/')) return route.fulfill({ json: { can_configure: false } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/webcake?team=edu')
  await expect(page.getByRole('link', { name: 'Cấu hình kết nối' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: 'Kết nối Webcake' })).toHaveCount(0)
  await expect(page.locator('table.wc-tree .wc-api-row')).toContainText('CRM - EDU')
  await expect(page.locator('table.wc-tree .wc-person-row')).toContainText('Linh QA · 1 page')
  await page.getByRole('button', { name: 'CPQC', exact: true }).click()  // ADR-0080 phase 2: separate tab
  const panel = page.locator('section.cpqc-source')
  await expect(panel).toContainText('EDU · ID 122129416923024771')
  await expect(panel.getByRole('row').filter({ hasText: 'MR - EDU 115' })).toContainText('Không tính được')
  await expect(page.locator('section.cpqc-source .cpqc-tag.err').first()).toHaveCSS('color', 'rgb(161, 50, 39)')
  await page.getByRole('button', { name: 'Về danh sách Team' }).click()
  await expect(page.getByRole('columnheader', { name: 'Nguồn CPQC' })).toBeVisible()
  expect(errors).toEqual([])
})
