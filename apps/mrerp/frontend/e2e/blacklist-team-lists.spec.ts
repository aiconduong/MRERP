import { test, expect } from '@playwright/test'

// ADR-0125 (user 03/12/2026): "tại sao đã lên vps rồi mà tôi thấy số lượng sdt trong blacklist vẫn như cũ?" → the
// Blacklist panel also lists each Team's own list (counts only), in the same panel; the orders screen is unchanged.
for (const width of [1280, 375]) test(`Blacklist at ${width}px shows each Team's own list`, async ({ page, context }) => {
  await page.setViewportSize({ width, height: 900 })
  await context.route('**/api/**', route => {
    const p = new URL(route.request().url()).pathname
    if (p.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [], product_entitlements: [] } })
    if (p.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'ceo', employee_uuid: 'qa', team_uuid: null, teams: [{ uuid: 'edu', code: 'EDU', name: 'EDU' }], employees: [] } })
    if (p.endsWith('/webcake/blacklist/')) return route.fulfill({ json: { version: 3, count: 1, results: [{ phone: '639000000001', blocked: true }], teams: [
      { team_uuid: 'edu', team_name: 'EDU', count: 3527, source: 'file', sheet_title: '', read_at: null, error: false, updated_at: '2026-12-03T02:20:00Z' },
      { team_uuid: 'trend', team_name: 'Trend Ads', count: 16377, source: 'sheet', sheet_title: '12.MR_DATA TREND', read_at: '2026-12-03T03:00:00Z', error: true, updated_at: '2026-12-03T02:40:00Z' },
    ] } })
    return route.fulfill({ json: { count: 0, results: [], version: '1' } })
  })
  await page.goto('/crm/orders?trace=orders&from=2026-11-11&to=2026-11-11')
  await page.getByLabel('Thao tác khác').click()
  await page.getByRole('button', { name: 'Blacklist', exact: true }).click()
  await expect(page.getByText('1 số đang chặn', { exact: true })).toBeVisible()
  const box = page.getByRole('region', { name: 'Danh sách riêng của Team' })
  const rows = box.getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('EDU')
  await expect(rows.nth(0)).toContainText('3.527 số đang chặn')
  await expect(rows.nth(0)).toContainText('Nạp từ tab sdt')
  await expect(rows.nth(1)).toContainText('16.377 số đang chặn')
  await expect(rows.nth(1)).toContainText('Đọc từ Sheet "12.MR_DATA TREND"')
  await expect(rows.nth(1)).toContainText('lần đọc gần nhất lỗi')
  await expect(page.locator('.phone-blacklist table')).toHaveCount(0)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `test-results/blacklist-teams-${width}.png` })
})
