import { test, expect } from '@playwright/test'

for (const view of ['sales', 'ads']) test(`${view}: completion time does not use oldest account fetch`, async ({ page }) => {
  let published: string | null = '2026-11-11T04:50:48Z'
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', teams: [{ uuid: 'edu', code: 'EDU', name: 'EDU' }], employees: [] } })
    if (path.endsWith('/freshness/')) return route.fulfill({ json: { version: '1', enabled: true, mode: 'selective', state: 'waiting', fetched_at: '2026-11-11T01:01:19Z', published_at: published, data_through: '2026-11-11' } })
    if (path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', metrics: {}, groups: { employee_uuid: [], employee_date: [], date: [] }, product_costs: { rows: [], days: [], details: [] }, issues: [] } })
    return route.fulfill({ status: 403, json: {} })
  })
  const url = `/crm/${view === 'ads' ? 'ads' : 'reports?tab=sales&'}${view === 'ads' ? '?' : ''}team=edu&report_source=facebook_sheet&from=2026-11-01&to=2026-11-30`
  await page.goto(url)
  if (view === 'sales') {
    await page.locator('.report-sync-menu > summary').click()
    const status = page.locator('.crm-sales-source').filter({ hasText: 'Lượt hoàn tất gần nhất:' })
    await expect(status).toContainText('11:50:48')
    await expect(status).not.toContainText('08:01:19')
    await expect(status).toHaveAttribute('title', /Không xác nhận mọi tài khoản/)
    published = null
    await page.reload()
    await page.locator('.report-sync-menu > summary').click()
    await expect(status).toContainText('Lượt hoàn tất gần nhất: Chưa có')
    await expect(status).not.toContainText('08:01:19')
    return
  }
  // Ads: the bar has no sync text; "Cập nhật gần nhất" lives only in Chi tiết đồng bộ.
  await expect(page.getByText('Cập nhật gần nhất:')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Toàn màn hình' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
  const status = page.getByRole('dialog').locator('.ads-last-updated')
  await expect(status).toContainText('Cập nhật gần nhất: 11:50:48')
  await expect(status).not.toContainText('08:01:19')
  await expect(status).toHaveAttribute('title', /Không xác nhận mọi tài khoản/)
  published = null
  await page.reload()
  await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
  await expect(page.getByRole('dialog').locator('.ads-last-updated')).toContainText('Cập nhật gần nhất: Chưa có')
})
