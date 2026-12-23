import { test, expect } from '@playwright/test'

test('Background report failure and recovery keep table geometry and scroll position', async ({ page }) => {
  test.setTimeout(90_000) // two 30-second clock runs take 25-35 seconds of real time
  let version = '1', fail = false, reads = 0, metadata = 0
  await page.setViewportSize({ width: 986, height: 892 })
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', teams: [{ uuid: 'team-a', code: 'QA', name: 'QA' }], employees: [] } })
    if (path.endsWith('/reports/products/')) {
      reads++
      if (fail) return route.fulfill({ status: 503, json: { detail: 'QA nguồn tạm lỗi' } })
      const metrics = { count: 1, value: '300000', ad_cost: '100000', ratio_applicable: false }
      const rows = Array.from({ length: 50 }, (_, i) => ({ key: `team-a/product-${i}`, employee_uuid: `product-${i}`, team_uuid: 'team-a', name: `QA PRODUCT ${i}`, ...metrics }))
      return route.fulfill({ json: { source: 'facebook_sheet', metrics, team_metrics: metrics, groups: { employee_uuid: rows, employee_date: rows.map(r => ({ ...r, date: '2026-11-01' })), date: [{ key: '2026-11-01', ...metrics }] }, ads: [], selected_employee: '' } })
    }
    if (path.endsWith('/freshness/') || path.endsWith('/webcake-version/')) { metadata++; return route.fulfill({ json: { version, published_at: '2026-11-11T01:18:30Z' } }) }
    return route.fulfill({ status: 403, json: {} })
  })
  await page.goto('/crm/reports?tab=products&team=team-a&from=2026-11-01&to=2026-11-30')
  const ledger = page.locator('.ads-ledger')
  await expect(ledger).toBeVisible()
  await expect.poll(() => metadata).toBeGreaterThanOrEqual(2)
  await ledger.evaluate(el => { el.scrollTop = 900; el.scrollLeft = 600; el.setAttribute('data-stable', 'yes') })
  const geometry = () => ledger.evaluate(el => ({ top: el.getBoundingClientRect().top, height: el.clientHeight, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft }))
  const before = await geometry()
  fail = true; version = '2'
  await page.clock.runFor(30100)
  await expect(page.getByRole('alert')).toContainText('QA nguồn tạm lỗi')
  const failed = await geometry()
  console.log(JSON.stringify({ before, failed }))
  expect(failed).toEqual(before)
  await expect(ledger).toHaveAttribute('data-stable', 'yes')
  await page.screenshot({ path: '../../../tmp/report-stability-20261111/error-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: 'Thử lại', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: '../../../tmp/report-stability-20261111/error-mobile.png' })
  await page.setViewportSize({ width: 986, height: 892 })
  fail = false; version = '3'
  await page.clock.runFor(30100)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await geometry()).toEqual(before)
  expect(reads).toBeGreaterThanOrEqual(3)
})
