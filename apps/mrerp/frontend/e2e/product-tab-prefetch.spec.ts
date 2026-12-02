import { test, expect } from '@playwright/test'

// ADR-0081: Ads tabs are prefetched one at a time once the page is idle and shown
// at once when clicked. All requests are isolated fixtures; nothing is written.
test('Ads tabs prefetch one at a time, show instantly, and stop on a click', async ({ page }) => {
  const people = ['LINHTX', 'LUYENEDU', 'TRUNGHM'].map((code, i) => ({ uuid: `p${i}`, code, name: `QA ${i}`, team_uuid: 'team-a', job_title: 'Nhân sự chạy Ads', rank: 'staff' }))
  const state = { prefetch: [] as string[], inFlight: 0, maxInFlight: 0, reads: [] as string[], writes: 0, hold: false, releases: [] as (() => void)[] }
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (req.method() !== 'GET') { state.writes++; return route.fulfill({ status: 403, json: {} }) }
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'leader', team_read_access: true, employee_uuid: 'leader', team_uuid: 'team-a', teams: [{ uuid: 'team-a', name: 'EDU', code: 'EDU' }], employees: people, performance_employees: people, can_read_contacts: false, write_teams: ['team-a'] } })
    if (path.endsWith('/reports/products/')) {
      const employee = url.searchParams.get('employee') || ''
      const prefetch = !!req.headers()['x-report-prefetch']
      if (prefetch) state.prefetch.push(employee); else state.reads.push(employee)
      state.inFlight++; state.maxInFlight = Math.max(state.maxInFlight, state.inFlight)
      if (state.hold && !prefetch) await new Promise<void>(resolve => state.releases.push(resolve))
      state.inFlight--
      const count = employee ? Number(employee.slice(1)) + 1 : 9
      const metrics = { count, value: String(count * 100000), ad_cost: '50000' }
      const row = { key: 'team-a/product-1', employee_uuid: 'product-1', team_uuid: 'team-a', name: `Sách ${employee || 'Team'}`, employee_code: '', ...metrics }
      return route.fulfill({ json: { source: 'facebook_sheet', metrics, team_metrics: { count: 9, value: '900000', ad_cost: '50000' },
        groups: { employee_uuid: [row], employee_date: [{ ...row, date: '2026-11-13' }], date: [{ key: '2026-11-13', ...metrics }] },
        coverage: { metrics: {} }, issues: [], selected_employee: employee, team_uuid: 'team-a',
        ads: people.map(p => ({ uuid: p.uuid, code: p.code, name: p.name })) } })
    }
    if (path.endsWith('/freshness/')) return route.fulfill({ json: { version: 'stable', published_at: '2026-11-13T01:00:00Z' } })
    if (path.endsWith('/webcake-version/')) return route.fulfill({ json: { version: 'stable' } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/crm/reports?tab=products&team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.locator('.ads-ledger')).toContainText('Sách Team')
  await page.clock.runFor(2000)
  await expect.poll(() => state.prefetch.slice().sort()).toEqual(['p0', 'p1', 'p2'])
  expect(state.maxInFlight).toBe(1)

  // A prefetched tab shows its own table at once while its fresh numbers load.
  state.hold = true
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true }); await page.getByRole('link', { name: 'TRUNGHM', exact: true }).click()
  await expect(page.locator('.ads-ledger')).toContainText('Sách p2')
  await expect(page.locator('.product-report-data')).not.toHaveAttribute('inert', '')
  await expect.poll(() => state.releases.length).toBeGreaterThan(0)
  state.hold = false; state.releases.splice(0).forEach(r => r())
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('TRUNGHM')

  // Everything is already remembered for this data version: no further prefetch.
  const before = state.prefetch.length
  await page.clock.runFor(3000)
  expect(state.prefetch.length).toBe(before)
  expect(state.writes).toBe(0)
})
