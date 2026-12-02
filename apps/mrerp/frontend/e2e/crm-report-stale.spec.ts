import { test, expect } from '@playwright/test'

// 23/11: Báo cáo chi phí shows the viewer's last table at once (stale_report), marks it "Đang cập nhật…",
// then replaces it with the fresh build.
const report = (stale: boolean) => ({ source: 'facebook_sheet', groups: { employee_uuid: [], date: [] }, metrics: {}, definitions: '', ...(stale ? { stale_report: true } : {}) })

test('Báo cáo chi phí shows the last table at once, then the fresh one', async ({ page }) => {
  const asked: Record<string, string | undefined>[] = []
  let release: () => void = () => undefined
  const freshReady = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), headers = route.request().headers()
    if (url.pathname === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'qa', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (url.pathname === '/api/v1/crm/context/') return route.fulfill({ json: { employee_uuid: 'qa', role: 'leader', teams: [{ uuid: 'team-a', code: 'QA', name: 'Team QA' }], employees: [] } })
    if (url.pathname === '/api/v1/crm/reports/') {
      asked.push({ stale: headers['x-report-stale'], fresh: headers['x-report-fresh'] })
      if (headers['x-report-fresh'] === '1') { await freshReady; return route.fulfill({ json: report(false) }) }
      return route.fulfill({ json: report(headers['x-report-stale'] === '1') })
    }
    if (url.pathname === '/api/v1/crm/reports/freshness/') return route.fulfill({ json: { version: 'v1', enabled: true, mode: 'interval', fetched_at: null, data_through: null, state: 'scheduled' } })
    return route.fulfill({ json: { count: 0, results: [], accounts: [], collection: null } })
  })
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByRole('status').filter({ hasText: 'Đang cập nhật…' })).toBeVisible()
  expect(asked[0]).toEqual({ stale: '1', fresh: undefined })
  await expect.poll(() => asked.some(a => a.fresh === '1')).toBe(true)
  release()
  await expect(page.getByRole('status').filter({ hasText: 'Đang cập nhật…' })).toHaveCount(0)
})
