import { test, expect, type BrowserContext } from '@playwright/test'
// The SAN code itself is hidden from CRM since 18/11/2026 (ADR-0092); a neutral code keeps the scenario.

// ADR-0087: accountants pick a market, then a Team; a market's "Tất cả Team" sums its Teams.
const teams = [
  { uuid: 'edu', code: 'EDU', name: 'EDU', market: 'PH', markets: ['PH'] },
  { uuid: 'san', code: 'BETA', name: 'Sàn', market: 'PH', markets: ['PH'] },
  { uuid: 'thai', code: 'THAI', name: 'Thái Lan', market: 'TH', markets: ['TH'] },
  { uuid: 'my', code: 'MY', name: 'Malaysia', market: 'MY', markets: ['MY'] },
]
const people = [
  { uuid: 'p1', name: 'An', code: 'AN', team_uuid: 'edu', job_title: 'Nhân sự chạy Ads', market: 'PH', rank: 'staff' },
  { uuid: 'p2', name: 'Bình', code: 'BINH', team_uuid: 'edu', job_title: 'Nhân sự chạy Ads', market: 'PH', rank: 'staff' },
  { uuid: 'p3', name: 'Chi', code: 'CHI', team_uuid: 'san', job_title: 'Nhân sự chạy Ads', market: 'PH', rank: 'staff' },
  { uuid: 'p4', name: 'Dao', code: 'DAO', team_uuid: 'thai', job_title: 'Nhân sự chạy Ads', market: 'TH', rank: 'staff' },
]
const cell = (key: string, value: string | null, cost: string | null, count: number | null) => ({ key, value, ad_cost: cost, count })
// EDU: 1.000.000 sales / 300.000 CPQC / 4 orders; Sàn: 500.000 / 200.000 / 2; Sàn has no data on 02/11.
const data: Record<string, { day1: [string, string, number]; day2: [string | null, string | null, number | null] }> = {
  edu: { day1: ['600000.00', '180000.00', 2], day2: ['400000.00', '120000.00', 2] },
  san: { day1: ['500000.00', '200000.00', 2], day2: [null, null, null] },
}
function report(team: string) {
  const d = data[team] ?? { day1: ['0.00', '0.00', 0], day2: [null, null, null] }
  const total = cell('all', String(Number(d.day1[0]) + Number(d.day2[0] ?? 0)), String(Number(d.day1[1]) + Number(d.day2[1] ?? 0)), d.day1[2] + (d.day2[2] ?? 0))
  const person = people.find(p => p.team_uuid === team)?.uuid ?? 'none'
  return { source: 'facebook_sheet', metrics: total, definitions: 'QA',
    groups: { employee_uuid: [{ ...total, key: `${team}/${person}`, employee_uuid: person, name: person, employee_code: person }],
      employee_date: [{ ...cell(`${team}/${person}`, ...d.day1), employee_uuid: person, date: '2026-11-01' }, { ...cell(`${team}/${person}`, ...d.day2), employee_uuid: person, date: '2026-11-02' }],
      date: [cell('2026-11-01', ...d.day1), cell('2026-11-02', ...d.day2)], team_uuid: [] } }
}
async function fixture(context: BrowserContext, role = 'accountant', visible = teams) {
  const calls: string[] = []
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (url.pathname.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'acc', default_team_uuid: visible[0].uuid, team_uuid: null, company_scope: role !== 'leader', teams: visible, employees: people, performance_employees: people } })
    if (url.pathname.endsWith('/crm/reports/')) { calls.push(url.searchParams.get('team') || ''); return route.fulfill({ json: report(url.searchParams.get('team') || '') }) }
    if (url.pathname.endsWith('/reports/sales-fx/')) return route.fulfill({ json: { rate: '400.0000', version: 1, can_edit: false } })
    if (url.pathname.endsWith('/reports/sales-target/')) return route.fulfill({ json: { target: null, ads_percent: null, version: 0, can_edit: false } })
    return route.fulfill({ json: { version: '1' } })
  })
  return calls
}

test('Accountant: market then Team; all Teams of a market sum their reports and open a Team', async ({ page, context }) => {
  const calls = await fixture(context)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/crm/reports?tab=sales&team=edu&from=2026-11-01&to=2026-11-30')
  const markets = page.getByRole('group', { name: 'Thị trường' })
  await expect(markets.getByRole('button')).toHaveText([/Philippines.*2 Team · PHP/, /Thái Lan.*1 Team · THB/, /Malaysia.*1 Team · MYR/])
  await expect(markets.getByRole('button', { name: /Philippines/ })).toHaveAttribute('aria-pressed', 'true')
  const team = page.getByRole('combobox', { name: 'Team', exact: true })
  await team.click()
  await expect(page.getByRole('option')).toHaveText(['Tất cả Team · 2', 'EDU', 'Sàn'])
  await page.getByRole('option', { name: 'Tất cả Team · 2', exact: true }).click()
  await expect(page).toHaveURL(/market=PH/)
  await expect(page.locator('.report-market-state')).toContainText('Philippines · 2 Team')
  const ledger = page.locator('.ads-ledger')
  await expect(ledger.locator('.ads-aggregate .ads-person')).toContainText('Tổng thị trường')
  // Market total = EDU + Sàn; Sàn's missing day is left out of the sum, not turned into no data.
  await expect(ledger.locator('.ads-aggregate .ads-metric-value .ads-period-total')).toHaveText('1.500.000')
  await expect(ledger.locator('.ads-aggregate .ads-metric-ad_cost .ads-period-total')).toHaveText('500.000')
  await expect(ledger.locator('.ads-aggregate .ads-metric-count .ads-period-total')).toHaveText('6')
  await expect(ledger.locator('.ads-team-link')).toHaveText(['EDU', 'Sàn'])
  expect(new Set(calls.filter(Boolean))).toEqual(new Set(['edu', 'san']))
  await page.screenshot({ path: '../../../tmp/report-markets/desktop-market.png' })
  await ledger.getByRole('button', { name: 'Sàn', exact: true }).click()
  await expect(page).toHaveURL(/team=san/)
  await expect(team).toHaveText('Sàn')
  // A market with one Team opens that Team directly.
  await markets.getByRole('button', { name: /Thái Lan/ }).click()
  await expect(page).toHaveURL(/team=thai/)
  await team.click()
  await expect(page.getByRole('option')).toHaveText(['Thái Lan'])
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await markets.getByRole('button', { name: /Philippines/ }).click()
  await expect(page).toHaveURL(/market=PH/)
  await expect(page.locator('.ads-team-link')).toHaveText(['EDU', 'Sàn'])
  await page.screenshot({ path: '../../../tmp/report-markets/mobile-market.png' })
})

test('Leader of one Team sees no market picker; a Team with several markets is flagged', async ({ page, context }) => {
  await fixture(context, 'leader', [teams[0]])
  await page.goto('/crm/reports?tab=sales&team=edu&from=2026-11-01&to=2026-11-30')
  await expect(page.locator('.ads-ledger')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Thị trường' })).toHaveCount(0)
  await page.context().unrouteAll()
  await fixture(context, 'accountant', [teams[0], { ...teams[1], market: '', markets: ['PH', 'TH'] }, { uuid: 'x', code: 'X', name: 'Trend', market: 'PH', markets: ['PH'] }, teams[2]])
  await page.goto('/crm/reports?tab=sales&team=&market=PH&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('Sàn có nhân sự thuộc nhiều thị trường', { exact: false })).toBeVisible()
  await expect(page.locator('.ads-team-link')).toHaveText(['EDU', 'Trend'])
})
