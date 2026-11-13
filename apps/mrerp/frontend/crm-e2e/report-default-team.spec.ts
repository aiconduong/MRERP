import { test, expect } from '@playwright/test'
for (const role of ['ceo', 'leader', 'ads']) test(`API automatically selects sole allowed Team for ${role}`, async ({ page }) => {
  const apiTeams: (string | null)[] = []
  await page.route('**/api/**', async route => {
    const u = new URL(route.request().url())
    if (u.pathname.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [], product_entitlements: [] } })
    if (u.pathname.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'a', role, team_uuid: 'edu', teams: [{ uuid: 'edu', name: 'EDU' }], employees: [] } })
    if (u.pathname.endsWith('/crm/reports/')) {
      if (u.searchParams.get('report_source') === 'facebook_sheet') apiTeams.push(u.searchParams.get('team'))
      return route.fulfill({ json: { source: u.searchParams.get('report_source'), metrics: { ad_cost: '0', value: '0', count: 0 }, groups: { employee_uuid: [], employee_date: [], date: [] }, coverage: { complete: false } } })
    }
    return route.fulfill({ json: { collection: null } })
  })
  await page.goto('/crm/reports?report_source=sheet&from=2026-10-01&to=2026-10-15')
  await page.getByRole('combobox', { name: 'Nguồn báo cáo', exact: true }).selectOption('facebook_sheet')
  await expect(page.getByRole('combobox', { name: 'Team', exact: true })).toHaveValue('edu')
  await expect.poll(() => apiTeams.length).toBeGreaterThan(0)
  expect(apiTeams.every(t => t === 'edu')).toBe(true)
  await page.goto('/crm/reports?report_source=facebook_sheet&from=2026-10-01&to=2026-10-15')
  await expect(page.getByRole('combobox', { name: 'Team', exact: true })).toHaveValue('edu')
  await expect(page).toHaveURL(/team=edu/)
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Team', exact: true })).toHaveValue('edu')
})
