import { test, expect, type Page } from '@playwright/test'

// ADR-0112 (user 28/11/2026): typed ad costs on the Quảng cáo table. Leader: any person, any typed row.
// Ads staff: only themselves, only rows they created. Synced rows never get edit/delete.
const ME = 'e1', OTHER = 'e2'
const synced = Array.from({ length: 3 }, (_, i) => ({ source_row: String(i + 1), date: `2026-11-2${i}`, product: 'Chà là Iran',
  employee_uuid: ME, employee_code: 'HUULX', employee_name: 'Lê Xuân Hữu', currency: 'USD', rate: '26250',
  ad_cost: String((48 + i) * 26250), ads_spend: String(48 + i), account_name: 'TREND-FB-01', note: 'AGENCY' }))
const typed = (uuid: string, by: string, who = ME) => ({ source_row: `manual:${uuid}`, date: '2026-11-26', product: 'Hạt dẻ rang', employee_uuid: who,
  employee_code: who === ME ? 'HUULX' : 'TULT', employee_name: '', currency: 'VND', rate: '1', ad_cost: '1500000', ads_spend: '1500000',
  account_name: 'Agency', note: 'TIKTOK', manual: true, manual_uuid: uuid, created_by: by, version: 1 })

async function open(page: Page, role: 'leader' | 'ads' | 'accountant', width = 1440) {
  const calls: { method: string; path: string; body: unknown }[] = []
  await page.clock.setFixedTime(new Date('2026-11-28T05:00:00Z'))
  await page.setViewportSize({ width, height: 900 })
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path.includes('/manual-costs/')) calls.push({ method: req.method(), path, body: req.postData() ? req.postDataJSON() : null })
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: ME, display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: ME, role, team_uuid: 'trend', team_read_access: false, teams: [{ uuid: 'trend', code: 'TR', name: 'Trend Ads' }],
      employees: [{ uuid: ME, code: 'HUULX', name: 'Lê Xuân Hữu', team_uuid: 'trend', job_title: 'Nhân sự chạy Ads', rank: 'staff' }] } })
    if (path.endsWith('/reports/freshness/')) return route.fulfill({ json: { version: '1', enabled: true, fetched_at: null, state: 'scheduled' } })
    if (path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [], employee_date: [], date: [] }, metrics: { count: 0, value: '0', ad_cost: '0' }, accounts: [],
      product_costs: { details: [...synced, typed('m-mine', ME), typed('m-other', OTHER, OTHER)], rows: [{ name: 'Chà là Iran', ad_cost: '1', days: [] }, { name: 'Hạt dẻ rang', ad_cost: '1', days: [] }], days: [], ad_cost: '1', complete: true } } })
    if (path.endsWith('/schedule/')) return route.fulfill({ json: { enabled: true, mode: 'selective', state: 'scheduled', version: 1 } })
    if (path.endsWith('/collections/')) return route.fulfill({ json: { collection: null } })
    if (path === '/api/v1/crm/ads/manual-costs/' && req.method() === 'GET') return route.fulfill({ json: role === 'accountant'
      ? { can_add: false, level: null, notes: [], currencies: [], people: [] }
      : { can_add: true, level: role === 'leader' ? 'manage' : 'own', notes: ['AGENCY', 'TIKTOK', 'GOOGLE', 'KHÁC'], currencies: ['USD', 'VND'],
          people: role === 'leader' ? [{ uuid: ME, code: 'HUULX', name: 'Lê Xuân Hữu' }, { uuid: OTHER, code: 'TULT', name: 'Tú' }] : [{ uuid: ME, code: 'HUULX', name: 'Lê Xuân Hữu' }] } })
    if (path.includes('/manual-costs/') && req.method() === 'DELETE') return route.fulfill({ status: 204, body: '' })
    if (path.includes('/manual-costs/')) return route.fulfill({ status: req.method() === 'POST' ? 201 : 200, json: {} })
    return route.fulfill({ json: {} })
  })
  await page.goto('/crm/ads?team=trend&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('5 dòng', { exact: true })).toBeVisible()
  return calls
}

test('Leader adds a typed cost for anyone and edits/deletes any typed row; synced rows stay locked', async ({ page }) => {
  const calls = await open(page, 'leader')
  await expect(page.getByText('Nhập tay', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^Sửa dòng/ })).toHaveCount(2)  // both typed rows, no synced row
  await page.getByRole('button', { name: '+ Thêm dòng' }).click()
  const form = page.getByRole('dialog', { name: 'Thêm dòng chi phí' })
  await form.getByLabel('Sản phẩm').fill('Hạt dẻ rang')
  await form.getByRole('combobox', { name: 'Nhân sự', exact: true }).click()
  await page.getByRole('option', { name: 'TULT · Tú', exact: true }).click()
  await form.getByLabel('Số tiền').fill('1.500.000')
  await form.getByRole('combobox', { name: 'Ghi chú', exact: true }).click()
  await page.getByRole('option', { name: 'TIKTOK', exact: true }).click()
  await page.screenshot({ path: '../../../output/mockups/quang-cao-that-them-1440.png' })
  await form.getByRole('button', { name: 'Lưu dòng' }).click()
  await expect(form).toHaveCount(0)
  expect(calls.find(c => c.method === 'POST')?.body).toMatchObject({ team: 'trend', employee_uuid: OTHER, product: 'Hạt dẻ rang', amount: '1500000', currency: 'VND', note: 'TIKTOK', date: '2026-11-28' })
  await page.getByRole('button', { name: /^Xóa dòng Hạt dẻ rang/ }).last().click()
  await page.getByRole('dialog', { name: 'Xóa dòng chi phí?' }).getByRole('button', { name: 'Xóa dòng' }).click()
  await expect.poll(() => calls.find(c => c.method === 'DELETE')?.path).toBe('/api/v1/crm/ads/manual-costs/m-other/')
})

test('Ads staff: only themselves, only their own typed rows', async ({ page }) => {
  const calls = await open(page, 'ads')
  await expect(page.getByRole('button', { name: /^Sửa dòng/ })).toHaveCount(1)
  await page.getByRole('button', { name: /^Sửa dòng/ }).click()
  const form = page.getByRole('dialog', { name: 'Sửa dòng chi phí' })
  await expect(form.getByLabel('Nhân sự')).toBeDisabled()
  await expect(form.getByLabel('Số tiền')).toHaveValue('1500000')
  await form.getByLabel('Số tiền').fill('2000000')
  await form.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect.poll(() => calls.find(c => c.method === 'PATCH')).toMatchObject({ path: '/api/v1/crm/ads/manual-costs/m-mine/', body: { amount: '2000000', version: 1 } })
})

test('accountant reads only', async ({ page }) => {
  await open(page, 'accountant')
  await expect(page.getByText('Nhập tay', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('button', { name: '+ Thêm dòng' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Sửa dòng|^Xóa dòng/ })).toHaveCount(0)
})

test('phone: tapping my typed row opens the editor; no page overflow', async ({ page }) => {
  await open(page, 'ads', 375)
  await page.getByRole('button', { name: '+ Thêm dòng' }).click()
  await expect(page.getByRole('dialog', { name: 'Thêm dòng chi phí' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: '../../../output/mockups/quang-cao-that-them-375.png' })
  await page.getByRole('button', { name: 'Hủy' }).click()
  await page.locator('tr.manual-cost-row').filter({ hasText: 'HUULX' }).locator('th').click()
  await expect(page.getByRole('dialog', { name: 'Sửa dòng chi phí' })).toBeVisible()
})
