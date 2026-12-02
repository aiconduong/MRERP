import { test, expect, type Page } from '@playwright/test'

// ADR-0092: a split Team is offered as one choice per Ads unit; an Ads Facebook employee sees only its unit.
const teams = [
  { uuid: 'trend', code: 'TREND_ADS', name: 'Trend Ads', units: ['FB', 'GG'], market: 'PH' },
  { uuid: 'edu', code: 'EDU', name: 'EDU', units: [], market: 'PH' },
  { uuid: 'test', code: 'TREND_TEST', name: 'Trend Test', units: [], market: 'PH' },
]
const employees = [
  { uuid: 'fb1', name: 'Ads FB', code: 'FB1', team_uuid: 'trend', job_title: 'Ads Facebook', rank: 'staff' },
  { uuid: 'gg1', name: 'Ads GG', code: 'GG1', team_uuid: 'trend', job_title: 'Ads Google', rank: 'staff' },
  { uuid: 'edu1', name: 'Ads EDU', code: 'EDU1', team_uuid: 'edu', job_title: 'Ads Facebook', rank: 'staff' },
]

async function mock(page: Page, extra: Record<string, unknown> = {}) {
  const queries: string[] = []
  await page.route('**/api/v1/crm/**', route => {
    const u = new URL(route.request().url()); queries.push(u.pathname + u.search)
    if (u.pathname.endsWith('/context/')) return route.fulfill({ json: { role: 'leader', employee_uuid: 'lead', team_uuid: 'trend', team_read_access: true, teams, employees, performance_employees: employees, ...extra } })
    if (u.pathname.includes('/review/')) return route.fulfill({ json: { count: 0, pending_count: 0, can_manage_mapping: false, results: [] } })
    if (u.pathname.endsWith('/version/')) return route.fulfill({ json: { version: '1' } })
    return route.fulfill({ json: { count: 0, review_count: 0, results: [], version: '1', sales: {} } })
  })
  return queries
}

test('Leader picks a unit of the split Team; orders and people follow it', async ({ page }) => {
  const queries = await mock(page)
  await page.goto('/e2e/fixtures/order-toolbar-qa.html?team=trend&from=2026-11-09&to=2026-11-09')
  const picker = page.getByRole('combobox', { name: 'Team', exact: true })
  await expect(picker.locator('option')).toHaveText(['Tất cả Team', 'Trend GG', 'Trend FB', 'EDU'])
  // An older link to the split Team opens on its first unit.
  await expect(picker).toHaveValue('trend:GG')
  await picker.selectOption('trend:FB')
  await expect.poll(() => queries.some(q => q.includes('/orders/?') && q.includes('team=trend%3AFB'))).toBe(true)
  await page.getByRole('button', { name: /Bộ lọc/ }).click()
  await expect(page.getByRole('combobox', { name: 'Nhân sự', exact: true }).locator('option')).toHaveText(['Tất cả nhân sự', 'Ads FB · FB1', 'Ads GG · GG1'])  // ADR-0094: FB is the whole Facebook source
})

test('Google unit says it has no cost source yet', async ({ page }) => {
  await mock(page)
  await page.route('**/api/v1/auth/session/', route => route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'lead', display_name: 'QA', capabilities: [] } }))
  await page.route('**/api/v1/crm/reports/**', route => route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [], employee_date: [], date: [] }, metrics: { count: 0, value: '0', ad_cost: '0' }, accounts: [] } }))
  await page.goto('/crm/ads?team=trend%3AGG&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('Khối GG:')).toHaveCount(0)  // user 19/11/2026: no explanatory banner on the GG unit
})

test('GG unit names Google campaigns whose code is not in ERP yet', async ({ page }) => {
  await mock(page)
  await page.route('**/api/v1/auth/session/', route => route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'lead', display_name: 'QA', capabilities: [] } }))
  const detail = { date: '2026-11-19', product: 'ANTI-RUST PAINT', product_uuid: null, employee_uuid: '__unassigned__', employee_code: '', employee_name: 'Chưa nhận diện · DONGNT',
    currency: 'USD', rate: '400', ad_cost: '3167.57', note: 'AGENCY', ads_spend: '7.92', account_name: 'MRE COM - TULT - PHI - B1', source_row: 'r1', unrecognized_code: 'DONGNT' }
  await page.route('**/api/v1/crm/reports/**', route => route.fulfill({ json: { source: 'facebook_sheet', cost_source: 'google', groups: { employee_uuid: [], employee_date: [], date: [] }, metrics: { count: 0, value: '0', ad_cost: '3167.57' }, accounts: [],
    product_costs: { details: [detail], rows: [], days: [], ad_cost: '3167.57', complete: false, unrecognized_codes: ['DONGNT'] } } }))
  await page.goto('/crm/ads?team=trend%3AGG&from=2026-11-01&to=2026-11-30')
  const note = page.getByRole('status').filter({ hasText: 'Mã Ads chưa gắn người đang tiêu tiền: DONGNT' })
  await expect(note).toBeVisible()
  await expect(note.getByRole('link', { name: 'Gắn mã' })).toHaveAttribute('href', '/crm/webcake?team=trend&tab=cpqc&source=google')
  await expect(page.getByRole('cell', { name: /Chưa nhận diện · DONGNT/ })).toBeVisible()
})

test('Ads Facebook employee sees only its unit', async ({ page }) => {
  await mock(page, { role: 'ads', employee_uuid: 'fb1', unit_scope: { trend: 'FB' }, teams: teams.slice(0, 1) })
  await page.goto('/e2e/fixtures/order-toolbar-qa.html?team=trend&from=2026-11-09&to=2026-11-09')
  const picker = page.getByRole('combobox', { name: 'Team', exact: true })
  await expect(picker.locator('option')).toHaveText(['Trend FB'])
  await expect(picker).toHaveValue('trend')
})

test('GG unit shows each unmapped Ads code as a new person row and maps it to an ERP person on the spot', async ({ page }) => {
  await mock(page)
  await page.route('**/api/v1/auth/session/', route => route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'lead', display_name: 'QA', capabilities: [] } }))
  const row = (code: string) => ({ key: `trend/__unassigned__:${code}`, team_uuid: 'trend', employee_uuid: null, name: `Nhân sự mới · ${code}`, employee_code: '', new_code: code, new_since: '2026-11-24', ad_cost: '703000', value: null, count: null })
  const day = (code: string) => ({ ...row(code), date: '2026-11-24', ad_cost: '703000' })
  await page.route('**/api/v1/crm/reports/**', route => route.fulfill({ json: { source: 'facebook_sheet', cost_source: 'google', groups: { employee_uuid: [row('THANHNN')], employee_date: [day('THANHNN')], date: [] }, metrics: { count: 0, value: '0', ad_cost: '703000' }, accounts: [] } }))
  const posts: string[] = []
  await page.route('**/api/v1/crm/google/ads-codes/**', route => {
    if (route.request().method() === 'POST') { posts.push(route.request().postData() || ''); return route.fulfill({ status: 201, json: { codes: [] } }) }
    return route.fulfill({ json: { codes: [], suggested: ['THANHNN'], people: [{ uuid: 'gg1', name: 'Ads GG', code: 'GG1' }, { uuid: 'old', name: 'Người cũ', code: 'X', former: true }] } })
  })
  await page.goto('/crm/reports?tab=sales&team=trend%3AGG&from=2026-11-01&to=2026-11-30')
  const cell = page.locator('th.ads-new-person')
  await expect(cell).toContainText('Nhân sự mới')
  await expect(cell).toContainText('THANHNN')
  await expect(cell).toContainText('chạy từ 24/11')
  await page.screenshot({ path: '../../../tmp/review-detail/gg-new-person.png' })
  const select = cell.getByRole('combobox', { name: 'Nhân sự ERP cho mã THANHNN' })
  await expect(select.locator('option')).toHaveText(['Chọn người…', 'Ads GG · GG1'])  // people who left are not offered
  await select.selectOption('gg1')
  await cell.getByRole('button', { name: 'Gắn' }).click()
  await expect.poll(() => posts[0]).toBe(JSON.stringify({ team: 'trend', code: 'THANHNN', employee: 'gg1' }))
})

test('A new Ads code with no ERP profile yet says so instead of offering a choice', async ({ page }) => {
  await mock(page)
  await page.route('**/api/v1/auth/session/', route => route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'lead', display_name: 'QA', capabilities: [] } }))
  const row = { key: 'trend/__unassigned__:THANHTT', team_uuid: 'trend', employee_uuid: null, name: 'Nhân sự mới · THANHTT', employee_code: '', new_code: 'THANHTT', new_since: '2026-11-24', ad_cost: '160000', value: null, count: null }
  await page.route('**/api/v1/crm/reports/**', route => route.fulfill({ json: { source: 'facebook_sheet', cost_source: 'google', groups: { employee_uuid: [row], employee_date: [{ ...row, date: '2026-11-24' }], date: [] }, metrics: { count: 0, value: '0', ad_cost: '160000' }, accounts: [] } }))
  await page.route('**/api/v1/crm/google/ads-codes/**', route => route.fulfill({ json: { codes: [], suggested: [], people: [] } }))
  await page.goto('/crm/reports?tab=sales&team=trend%3AGG&from=2026-11-01&to=2026-11-30')
  const cell = page.locator('th.ads-new-person')
  await expect(cell.getByRole('combobox')).toBeDisabled()
  await expect(cell).toContainText('Nhờ HCNS tạo hồ sơ có chức danh Ads trong Team')
})
