import { test, expect, type Page } from '@playwright/test'

// User 28/11/2026: "TRÊN CÁI THANH NÀY NÊN CÓ THÊM TÌM KIẾM" (Quảng cáo filter bar). The box filters the rows already
// loaded (product, person, note, account, "nhập tay"), no accents needed, all words must match; the total follows.
const row = (i: number, product: string, code: string, account: string, cost: number, extra = {}) => ({ source_row: String(i), date: `2026-11-${String(10 + (i % 5)).padStart(2, '0')}`,
  product, employee_uuid: 'e' + code, employee_code: code, employee_name: '', currency: 'USD', rate: '26250', ad_cost: String(cost), ads_spend: '1',
  account_name: account, note: 'AGENCY', ...extra })
const details = [
  row(1, 'ALFREDS ADULT ALL IN ONE PIANO COURSE', 'TRUNGHM', 'MR - EDU 115', 647850),
  row(2, 'ALFREDS ADULT ALL IN ONE PIANO COURSE', 'LINHTX', 'MR - EDU 105', 2306850),
  row(3, 'COMPUTER REPAIR TECHNIQUES', 'TRUNGHM', 'MR - EDU 109', 919800),
  row(4, 'KEYBOARD', 'TRUNGHM', 'MR - EDU 109', 338940),
  row(5, 'Hạt điều rang', 'DIEPEDU', 'Agency A', 1500000, { note: 'TIKTOK', manual: true, manual_uuid: 'm1', created_by: 'x', version: 1, source_row: 'manual:m1', currency: 'VND', rate: '1' }),
  ...Array.from({ length: 60 }, (_, i) => row(10 + i, 'COFFEE SHOP AT HOME', 'VIETEDU', 'MR - EDU 92', 1000)),
]

async function open(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'me', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'me', role: 'leader', team_uuid: 'edu', team_read_access: false, teams: [{ uuid: 'edu', code: 'EDU', name: 'EDU' }], employees: [] } })
    if (path.endsWith('/reports/freshness/')) return route.fulfill({ json: { version: '1', enabled: true, fetched_at: null, state: 'scheduled' } })
    if (path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [], employee_date: [], date: [] }, metrics: { count: 0, value: '0', ad_cost: '0' }, accounts: [],
      product_costs: { details, rows: [...new Set(details.map(d => d.product))].map(name => ({ name, ad_cost: '1', days: [] })), days: [], ad_cost: '5773440', complete: true } } })
    if (path.endsWith('/schedule/')) return route.fulfill({ json: { enabled: true, mode: 'selective', state: 'scheduled', version: 1 } })
    if (path.endsWith('/collections/')) return route.fulfill({ json: { collection: null } })
    if (path === '/api/v1/crm/ads/manual-costs/') return route.fulfill({ json: { can_add: true, level: 'manage', notes: ['AGENCY', 'TIKTOK'], currencies: ['VND'], people: [] } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/crm/ads?team=edu&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('65 dòng', { exact: true })).toBeVisible()
  return page.getByRole('textbox', { name: 'Tìm trong bảng' })
}

const total = (page: Page) => page.locator('.product-period-total')

test('search filters loaded rows by product, person, account, note and "nhập tay"; total follows', async ({ page }) => {
  const box = await open(page)
  await expect(total(page)).toContainText('Tổng kỳ')
  await box.click()
  await box.fill('piano')
  await expect(page.getByText('2/65 dòng khớp')).toBeVisible()
  await expect(total(page)).toContainText('Tổng tìm thấy')
  await expect(total(page)).toContainText('2.954.700')
  await expect(page.locator('.product-detail-table mark').first()).toHaveText('PIANO')
  await box.fill('trunghm edu 109')  // every word must match
  await expect(page.getByText('2/65 dòng khớp')).toBeVisible()
  await expect(total(page)).toContainText('1.258.740')
  await box.fill('dieu')  // no accents needed
  await expect(page.getByText('1/65 dòng khớp')).toBeVisible()
  await box.fill('nhap tay')
  await expect(page.getByText('1/65 dòng khớp')).toBeVisible()
  await box.fill('tiktok')
  await expect(page.getByText('1/65 dòng khớp')).toBeVisible()
  await box.fill('coffee')  // 60 rows: paging still works on the result
  await expect(page.getByText('60/65 dòng khớp')).toBeVisible()
  await expect(page.getByText('1/2', { exact: true })).toBeVisible()
  await page.screenshot({ path: '../../../output/mockups/quang-cao-tim-that-1440.png' })
  await box.fill('xyz')
  await expect(page.getByText('Không có dòng nào khớp "xyz".')).toBeVisible()
  await box.press('Escape')
  await expect(box).toHaveValue('')
  await expect(page.getByText('65 dòng', { exact: true })).toBeVisible()
  await expect(total(page)).toContainText('Tổng kỳ')
})

test('the clear button empties the box; the browser cannot autofill it', async ({ page }) => {
  const box = await open(page)
  await expect(box).toHaveAttribute('autocomplete', 'off')
  await expect(box).toHaveAttribute('readonly', '')  // read-only until the user's own focus (prod 28/11 autofill)
  await box.click()
  await box.fill('keyboard')
  await expect(page.getByText('1/65 dòng khớp')).toBeVisible()
  await page.getByRole('button', { name: 'Xóa tìm' }).click()
  await expect(box).toHaveValue('')
})

test('phone: the box fits and the page does not overflow', async ({ page }) => {
  const box = await open(page, 375)
  await box.click()
  await box.fill('piano')
  await expect(page.getByText('2/65 dòng khớp')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: '../../../output/mockups/quang-cao-tim-that-375.png' })
})
