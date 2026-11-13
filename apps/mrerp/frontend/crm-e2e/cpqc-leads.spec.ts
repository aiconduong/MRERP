import { test, expect } from '@playwright/test'
for (const mobile of [false, true]) test(`CPQC Lead detail ${mobile ? 'mobile' : 'desktop'}`, async ({ page }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'a', role: 'leader', team_uuid: 'team', teams: [{ uuid: 'team', name: 'EDU' }], employees: [{ uuid: 'a', name: 'Person', code: 'A', team_uuid: 'team' }] } })
    if (path.endsWith('/crm/reports/')) {
      const row = { key: 'team/a', employee_uuid: 'a', team_uuid: 'team', name: 'Person', employee_code: 'A', ad_cost: '100', value: '1000', count: 2 }
      return route.fulfill({ json: { source: 'facebook_sheet', metrics: row, groups: { employee_uuid: [row], employee_date: [{ ...row, date: '2026-10-01' }], date: [{ ...row, key: '2026-10-01' }] }, coverage: { complete: false } } })
    }
    if (path.endsWith('/cpqc/trace/')) return route.fulfill({ json: { calculation: { ad_cost: '100', cost_complete: false }, count: 50, page: 1, currencies: ['USD'], issues: [], rows: Array.from({ length: 50 }, (_, i) => ({ account_id: 'act_1', campaign_id: String(i), name: `Campaign ${i} - [ADE54D222B50] - ITEM`, currency: 'USD', spend: i === 1 ? '22.089000' : '22.080000', rate: '26250', amount: '100', website_leads: i === 1 ? null : '3.000000', cpa: i === 1 ? null : '7.360000', lead_query: { action_type: 'offsite_conversion.fb_pixel_complete_registration' }, snapshot: 'private-snapshot', fetched_at: '2026-10-16T00:00:00Z' })) } })
    return route.fulfill({ json: { collection: null } })
  })
  await page.goto('/crm/reports?team=team&from=2026-10-01&to=2026-10-01&report_source=facebook_sheet')
  await page.getByRole('button', { name: 'Căn cứ CPQC Person', exact: false }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('columnheader')).toHaveText(['Campaign', 'Chi phí Ads (USD)', 'Lượt đăng ký web', 'CPA (USD)', 'CPQC (VND)'])
  await expect(dialog.locator('tbody tr').first()).toContainText('Campaign 0 - ITEM22.0837.36100')
  await expect(dialog.locator('tbody tr').nth(1)).toContainText('Campaign 1 - ITEM22.089——100')
  await expect(dialog).not.toContainText('private-snapshot')
  await expect(dialog).not.toContainText('act_1')
  await expect(dialog).not.toContainText('ADE54D222B50')
  await expect(dialog).toContainText('CompleteRegistration')
  await dialog.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(dialog.getByRole('button', { name: 'Đóng chi tiết' })).toBeInViewport()
  await dialog.getByRole('button', { name: 'Đóng chi tiết' }).click()
  await expect(dialog).toHaveCount(0)
})
