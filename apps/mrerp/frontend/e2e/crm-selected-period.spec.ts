import { test, expect } from '@playwright/test'

test('Manual collection follows selected month despite enabled selective schedule', async ({ page }) => {
  const starts: unknown[] = []
  let scheduleRuns = 0, running = false
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (path === '/api/v1/crm/context/') return route.fulfill({ json: { employee_uuid: 'qa', role: 'leader', teams: [{ uuid: 'team-a', name: 'QA', code: 'QA' }], employees: [] } })
    if (path.endsWith('/reports/freshness/')) return route.fulfill({ json: { version: '1', enabled: true, mode: 'selective', state: 'scheduled' } })
    if (path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [], date: [] }, metrics: {} } })
    if (path.endsWith('/schedule/')) return route.fulfill({ json: { enabled: true, mode: 'selective', state: 'scheduled', version: 1, time: '02:00' } })
    if (path.endsWith('/schedule/run/')) { scheduleRuns++; return route.fulfill({ json: {} }) }
    if (path.endsWith('/collections/')) {
      if (req.method() === 'POST') { starts.push(req.postDataJSON()); return route.fulfill({ status: 202, json: {} }) }
      return route.fulfill({ json: { collection: running ? { uuid: 'auto', status: 'collecting', from: '2026-11-04', to: '2026-11-04', expected: 17, fetched: 1, published: 0, selective: true } : null } })
    }
    return route.fulfill({ json: {} })
  })
  for (const [month, end] of [['10', '31'], ['11', '30'], ['12', '31']]) {
    await page.clock.setFixedTime(new Date(`2026-${month}-10T05:00:00Z`))
    await page.goto(`/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-${month}-01&to=2026-${month}-${end}`)
    await page.locator('.report-sync-menu > summary').click()
    await page.getByRole('button', { name: 'Đồng bộ Facebook', exact: true }).click()
    await expect.poll(() => starts.length).toBe(Number(month) - 9)
    expect(starts.at(-1)).toEqual({ team: 'team-a', from: `2026-${month}-01`, to: `2026-${month}-${end}`, refresh: true })
  }
  expect(scheduleRuns).toBe(0)
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-10-01&to=2026-10-31')
  await page.locator('.report-sync-menu > summary').click()
  await expect(page.getByRole('button', { name: 'Đồng bộ Facebook', exact: true })).toBeDisabled()
  await expect(page.getByText('Chỉ cập nhật tháng hiện tại', { exact: true })).toBeVisible()
  running = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('button', { name: 'Tạm dừng', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Chi tiết đồng bộ' }).click()
  await expect(page.getByText('Đợt hiện tại khác kỳ đã chọn. Chờ hoàn tất trước khi lấy kỳ này.')).toBeVisible()
  expect(starts).toHaveLength(3)
})
