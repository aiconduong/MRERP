import { test, expect, type Page } from '@playwright/test'

// All APIs intercepted: this test never starts a collection or writes live data.
async function fixture(page: Page) {
  const state = { cpqc: 'c1', sales: 's1', fail: false, reports: 0, polls: 0, writes: 0 }
  await page.clock.install({ time: new Date('2026-11-09T05:00:00Z') })
  await page.clock.pauseAt(new Date('2026-11-09T05:00:01Z'))
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() !== 'GET') state.writes++
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', employee_uuid: 'qa', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'qa', role: 'accountant', teams: [{ uuid: 'team-a', name: 'QA', code: 'QA' }], employees: [] } })
    if (path.endsWith('/reports/freshness/')) {
      state.polls++
      return route.fulfill({ status: state.fail ? 503 : 200, json: { version: state.cpqc, enabled: true, mode: 'selective', state: 'scheduled' } })
    }
    if (path.endsWith('/reports/webcake-version/')) return route.fulfill({ status: state.fail ? 503 : 200, json: { version: state.sales } })
    if (path.endsWith('/reports/')) {
      state.reports++
      const metrics = { ad_cost: state.cpqc === 'c1' ? '10000' : '20000', value: state.sales === 's1' ? '100000' : '150000', count: state.sales === 's1' ? 1 : 2 }
      return route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [{ ...metrics, key: 'qa', employee_uuid: 'qa', name: 'QA', employee_code: 'QA' }], employee_date: [], date: [] }, metrics, webcake_sales: { version: state.sales }, definitions: '' } })
    }
    return route.fulfill({ status: 403, json: { detail: 'Outside isolated fixture' } })
  })
  await page.goto('/crm/reports?view=employee_uuid&report_source=facebook_sheet&team=team-a&from=2026-11-01&to=2026-11-09')
  await expect.poll(() => state.reports).toBeGreaterThan(0)
  await expect.poll(() => state.polls).toBeGreaterThan(0)
  // Refresh and data controls live in the compact sync menu since 11/11.
  await page.locator('summary', { hasText: 'Đồng bộ' }).click()
  await expect(page.getByRole('button', { name: 'Làm mới', exact: true })).toBeEnabled()
  await expect(page.locator('.crm-sales-total')).toContainText('100.000')
  return state
}

test('CPQC publication triggers a report read at 30 seconds, unchanged versions do not', async ({ page }) => {
  const s = await fixture(page), before = s.reports
  await page.clock.runFor(30000)
  await expect.poll(() => s.polls).toBeGreaterThan(1)
  expect(s.reports).toBe(before)
  s.cpqc = 'c2'
  await page.clock.runFor(29000)
  expect(s.reports).toBe(before)
  await page.clock.runFor(1100)
  await expect.poll(() => s.reports).toBe(before + 1)
  await expect(page.locator('.crm-sales-total')).toContainText('20.000')
  expect(s.writes).toBe(0)
})

test('Sales correction triggers a read within the 30 second polling tick (ADR-0081)', async ({ page }) => {
  const s = await fixture(page), before = s.reports
  s.sales = 's2'
  await page.clock.runFor(30100)
  await expect.poll(() => s.reports).toBe(before + 1)
  await expect(page.locator('.crm-sales-total')).toContainText('150.000')
  await expect(page.getByRole('button', { name: 'Làm mới', exact: true })).toBeEnabled()
  await page.clock.runFor(30100)
  expect(s.reports).toBe(before + 1)
  expect(s.writes).toBe(0)
})

test('Failed metadata polling retains report and recovers on focus', async ({ page }) => {
  const s = await fixture(page), before = s.reports
  s.fail = true; s.cpqc = 'c2'
  await page.clock.runFor(31000)
  await expect(page.getByText('Chưa kiểm tra được cập nhật · Sẽ tự thử lại')).toBeVisible()
  expect(s.reports).toBe(before)
  await expect(page.locator('.crm-sales-total')).toContainText('10.000')
  s.fail = false
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => s.reports).toBe(before + 1)
  expect(s.writes).toBe(0)
})
