import { test, expect } from '@playwright/test'

test('Reload reads newly published Facebook cost without starting another collection', async ({ page }) => {
  const team = '00000000-0000-0000-0000-000000000001'
  const product = '00000000-0000-0000-0000-000000000002'
  let cost = '100000', reads = 0, writes = 0, publishedAt: string | null = '2026-11-11T01:18:30Z', metadataError = false
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (req.method() !== 'GET') { writes++; return route.fulfill({ status: 403, json: {} }) }
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', teams: [{ uuid: team, code: 'QA', name: 'QA' }, { uuid: 'team-b', code: 'QB', name: 'QB' }], employees: [] } })
    if (path.endsWith('/reports/products/')) {
      reads++
      const metrics = { count: 1, value: '300000', ad_cost: cost, ratio_applicable: false }
      const row = { key: `${team}/${product}`, employee_uuid: product, team_uuid: team, name: 'QA PRODUCT', employee_code: '', ...metrics }
      return route.fulfill({ json: { source: 'facebook_sheet', metrics, team_metrics: metrics, groups: { employee_uuid: [row], employee_date: [{ ...row, date: '2026-11-01' }], date: [{ key: '2026-11-01', ...metrics }] }, ads: [], selected_employee: '', team_uuid: team } })
    }
    if (path.endsWith('/freshness/')) return metadataError ? route.fulfill({ status: 503, json: { detail: 'QA unavailable' } }) : route.fulfill({ json: { version: 'unchanged-poll-stamp', published_at: publishedAt } })
    if (path.endsWith('/webcake-version/')) return route.fulfill({ json: { version: 'unchanged-poll-stamp' } })
    return route.fulfill({ status: 403, json: {} })
  })
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-11-01&to=2026-11-30`)
  const total = page.locator('.ads-ledger tbody tr').first().locator('.ads-period-total')
  await expect(total).toHaveText('100.000')
  const stamp = page.locator('.report-sync-stamp')
  await expect(stamp).toHaveText('Facebook: 08:18 · 11/11')
  await expect(stamp).toHaveAttribute('title', /giờ Việt Nam/)
  const before = reads
  cost = '125000' // The server has published a new snapshot; metadata polling has not fired.
  publishedAt = '2026-11-11T03:30:00Z'
  await page.getByRole('button', { name: 'Tải lại bảng', exact: true }).click()
  await expect(total).toHaveText('125.000')
  await expect(stamp).toHaveText('Facebook: 10:30 · 11/11')
  expect(reads).toBe(before + 1)
  expect(writes).toBe(0)
  await expect(page).toHaveURL(new RegExp(`team=${team}&from=2026-11-01&to=2026-11-30`))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: '../../../tmp/report-sync-stamp-20261111/desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(stamp).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: '../../../tmp/report-sync-stamp-20261111/mobile.png' })
  metadataError = true
  await page.getByRole('button', { name: 'Tải lại bảng', exact: true }).click()
  await expect(stamp).toHaveText('Facebook: chưa kiểm tra được')
  await expect(total).toHaveText('125.000')
  metadataError = false; publishedAt = null
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'QB', exact: true }).click()
  await expect(stamp).toHaveText('Facebook: chưa có lần thành công')
  expect(writes).toBe(0)
})
