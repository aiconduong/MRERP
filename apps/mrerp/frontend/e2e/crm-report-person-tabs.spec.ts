import { test, expect, type Page } from '@playwright/test'

// User 01/12/2026: every Team gets the EDU-style tab row on Báo cáo chi phí — one tab per Ads person of the ERP Team
// (no Leader), left to right by ERP code (MRE2 before MRE10), labelled with the Ads code or the short name. The list
// comes from the context loaded once; nothing re-asks the server for it.
const T = '00000000-0000-0000-0000-0000000000aa'
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const person = (n: number, erp: string, label: string, job = 'Ads Facebook', rank = 'staff') =>
  ({ uuid: id(n), code: erp, erp_code: erp, tab_label: label, name: `Người ${label}`, team_uuid: T, job_title: job, rank })
const people = [
  person(1, 'MRE10', 'HUULX'),
  person(2, 'MRE065', 'Thái'),
  person(3, 'MRE2', 'NAMTV', 'Ads Google'),
  person(4, 'MRE1', 'Leader', 'Leader Ads', 'leader'),
  person(5, 'MRE3', 'Kế toán', 'Kế toán'),
]

async function open(page: Page, team = T, units?: string[]) {
  const calls = { context: 0 }
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) { calls.context++; return route.fulfill({ json: { role: 'leader', employee_uuid: id(4), team_uuid: T,
      teams: [{ uuid: T, code: 'MY', name: 'Malaysia', ...(units ? { units } : {}) }], employees: people, performance_employees: people, report_employees: people } }) }
    if (path.endsWith('/freshness/') || path.endsWith('/webcake-version/') || path.endsWith('/webcake/version/')) return route.fulfill({ json: { version: '1' } })
    if (path.endsWith('/reports/products/') || path.endsWith('/reports/')) return route.fulfill({ json: { source: 'facebook_sheet', metrics: { count: 0, value: '0', ad_cost: '0' },
      groups: { employee_uuid: [], employee_date: [], date: [] }, ads: [], team_metrics: { count: 0, value: '0', ad_cost: '0' }, team_uuid: T } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=products&team=${encodeURIComponent(team)}&from=2026-11-01&to=2026-11-30`)
  await expect(page.getByRole('link', { name: 'Tổng hợp MKT', exact: true })).toBeVisible()
  return calls
}

test('a non-EDU Team gets a tab per Ads person, ERP-code order, no Leader, Ads code or short name', async ({ page }) => {
  const calls = await open(page)
  await expect(page.locator('.report-ads-tab')).toHaveText(['NAMTV', 'HUULX', 'Thái'])  // MRE2, MRE10, MRE065
  const loaded = calls.context  // React StrictMode (dev server) runs the load effect twice; production once
  // 02/12/2026: the person tabs moved from the bar into the "Nhân sự" menu.
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true })
  await page.getByRole('link', { name: 'HUULX', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`employee=${id(1)}`))
  await expect(page.locator('.report-person-menu > summary')).toHaveText('HUULX')
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('HUULX')
  await page.clock.runFor(65_000)  // past the 30 s report refresh: the tab list is never asked for again
  await expect(page.locator('.report-ads-tab')).toHaveText(['NAMTV', 'HUULX', 'Thái'])
  expect(calls.context).toBe(loaded)
})

test('a split Team on its GG unit lists only the Ads Google people', async ({ page }) => {
  await open(page, `${T}:GG`, ['GG', 'FB'])
  await expect(page.locator('.report-ads-tab')).toHaveText(['NAMTV'])
})

test('a split Team on its FB unit lists only the Ads Facebook people', async ({ page }) => {
  await open(page, `${T}:FB`, ['GG', 'FB'])
  await expect(page.locator('.report-ads-tab')).toHaveText(['HUULX', 'Thái'])  // NAMTV (Ads Google) only on GG
})
