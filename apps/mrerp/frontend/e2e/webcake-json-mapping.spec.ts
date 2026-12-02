import { test, expect } from '@playwright/test'

// User 27/11/2026: Webcake "Trường tùy chỉnh JSON" — the API screen also shows the mapping as JSON, ready to copy.
const FIELDS = ['display_id', 'inserted_at', 'location', 'status', 'full_name', 'phone_number', 'total_price', 'shipping_fee',
  'page_id', 'page_name', 'is_draft', 'fields', 'variations', 'currency', 'product']
const OBJECTS = new Set(['fields', 'variations'])
const TEMPLATE = '{\n' + FIELDS.map(f => OBJECTS.has(f) ? `  "${f}": {{${f}}}` : `  "${f}": "{{${f}}}"`).join(',\n') + '\n}'

for (const width of [1280, 375]) test(`at ${width}px: mapping as JSON with one copy button`, async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width, height: 900 })
  const config = { id: 'team:qa', name: 'CRM - Trend Ads', scope: 'team', team_uuid: 'trend', version: 0, can_manage: true, last_seen_pages: 1 }
  await page.route('**/api/v1/crm/webcake/manage/**', async route => {
    const req = route.request(), u = new URL(req.url())
    if (req.method() === 'POST' && u.pathname.endsWith('/configuration/'))
      return route.fulfill({ json: { ...config, endpoint: 'https://crm.example/api/v1/crm/webcake-test/receive/', header: { Authorization: 'Bearer qa' },
        content_type: 'application/json', fields: FIELDS.map(f => ({ source: f, target: f })), json_template: TEMPLATE } })
    if (req.method() === 'POST') return route.fulfill({ json: { id: 'team:qa', team_uuid: 'trend', created: false } })
    if (u.pathname.endsWith('/pages/')) return route.fulfill({ json: { count: 0, results: [] } })
    return route.fulfill({ json: { teams: [{ uuid: 'trend', name: 'Trend Ads', code: 'TR', pages: 1, unassigned: 0, attention: 0, last_order_at: null, can_configure: true, page_search: '' }],
      people: [], configurations: [config], api_filters: [], unverified_pages: 0 } })
  })
  await page.goto('/e2e/fixtures/webcake-management-qa.html')
  const back = page.getByRole('button', { name: /^Tất cả Team/ })
  await expect(back.or(page.getByRole('cell', { name: 'Trend Ads', exact: true })).first()).toBeVisible()
  if (await back.isVisible()) await back.click()
  await page.getByRole('button', { name: 'Cấu hình API', exact: true }).click()
  await page.getByRole('button', { name: 'Lấy cấu hình', exact: true }).click()
  await page.getByText('Mapping · application/json').click()
  await expect(page.getByRole('tab', { name: 'Danh sách' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'JSON' }).click()
  const json = page.getByLabel('Mapping JSON')
  await expect(json).toContainText('"fields": {{fields}}')
  await expect(json).toContainText('"product": "{{product}}"')
  await page.getByRole('button', { name: 'Sao chép JSON' }).click()
  await expect(page.getByText('Đã sao chép JSON')).toBeVisible()
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(TEMPLATE)  // Windows clipboard uses CRLF
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await json.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `../../../output/mockups/webcake-json-${width}.png` })
})
