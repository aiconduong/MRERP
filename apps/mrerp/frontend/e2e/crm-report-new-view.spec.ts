import { test, expect, type Page } from '@playwright/test'

// User 02/12/2026 (mockup output/mockups/ui-v2.html): Báo cáo chi phí opens on the "Mới" view — one row per person
// with a status, who needs attention first — and a Cũ / Mới switch keeps the day-by-day ledger one click away.
// Person tabs left the bar: a name in the table opens that person's screen. Numbers are the report's own numbers.
test.use({ storageState: { cookies: [], origins: [] } })  // a first visit: nothing stored, so the default view shows

const T = '00000000-0000-0000-0000-0000000000aa'
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const person = (n: number, erp: string, label: string) => ({ uuid: id(n), code: erp, erp_code: erp, tab_label: label, name: `Người ${label}`, team_uuid: T, job_title: 'Ads Facebook', rank: 'staff' })
const people = [person(1, 'MRE1', 'AN'), person(2, 'MRE2', 'BINH'), person(3, 'MRE3', 'CUC')]
const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
// Per day: AN 25% (good), BINH 32% (30–33%: watch), CUC 40% (over 33%).
const rates: Record<string, [number, number]> = { [id(1)]: [40_000_000, 10_000_000], [id(2)]: [10_000_000, 3_200_000], [id(3)]: [5_000_000, 2_000_000] }
const cell = (key: string, date: string | undefined, [value, cost]: [number, number], n = 1) => ({ key, ...(date ? { date } : {}), count: 10 * n, value: `${value * n}.00`, ad_cost: `${cost * n}.00`, ratio_applicable: true })
const totalOf = (n: number): [number, number] => [55_000_000 * n, 15_200_000 * n]
const mkt = {
  source: 'facebook_sheet', metrics: { ...cell('', undefined, totalOf(30)), count: 900 }, definitions: '',
  groups: {
    employee_uuid: people.map(p => ({ ...cell(`${T}/${p.uuid}`, undefined, rates[p.uuid], 30), name: p.name, employee_uuid: p.uuid, employee_code: p.code })),
    employee_date: people.flatMap(p => days.map(d => cell(`${T}/${p.uuid}`, d, rates[p.uuid]))),
    date: days.map(d => ({ ...cell(d, undefined, totalOf(1)), count: 30 })),
  },
}
const products = {
  source: 'facebook_sheet', metrics: cell('', undefined, [5_000_000, 2_000_000], 30), team_metrics: cell('', undefined, [5_000_000, 2_000_000], 30), ads: [], team_uuid: T, selected_employee: id(3),
  groups: { employee_uuid: [{ ...cell(`${T}/p1`, undefined, [5_000_000, 2_000_000], 30), name: 'Khóa A' }], employee_date: days.map(d => cell(`${T}/p1`, d, [5_000_000, 2_000_000])), date: days.map(d => cell(d, undefined, [5_000_000, 2_000_000])) },
}

async function open(page: Page) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'leader', employee_uuid: id(9), team_uuid: T, team_read_access: true, teams: [{ uuid: T, code: 'MY', name: 'Malaysia' }], employees: people, performance_employees: people, report_employees: people } })
    if (path.endsWith('/freshness/') || path.endsWith('/webcake-version/') || path.endsWith('/webcake/version/')) return route.fulfill({ json: { version: '1' } })
    if (path.endsWith('/reports/products/')) return route.fulfill({ json: products })
    if (path.endsWith('/reports/')) return route.fulfill({ json: mkt })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=sales&team=${T}&from=2026-11-01&to=2026-11-30`)
}

test('Mới is the default: people by attention, full amounts, and a name opens the person', async ({ page }) => {
  await open(page)
  const table = page.getByRole('region', { name: 'Bảng tình trạng nhân sự' })
  await expect(table).toBeVisible()
  await expect(page.locator('.ads-ledger')).toHaveCount(0)
  await expect(page.locator('.report-ads-tab:visible')).toHaveCount(0)        // no person tabs in the bar
  const rows = table.locator('tbody tr')
  await expect(rows).toHaveCount(4)                                            // Tổng cộng + 3 people
  await expect(rows.nth(1)).toContainText('Người CUC'); await expect(rows.nth(1)).toContainText('Vượt ngưỡng'); await expect(rows.nth(1)).toContainText('40,00%')
  await expect(rows.nth(2)).toContainText('Người BINH'); await expect(rows.nth(2)).toContainText('Cần xem'); await expect(rows.nth(2)).toContainText('32,00%')
  await expect(rows.nth(3)).toContainText('Người AN'); await expect(rows.nth(3)).toContainText('Tốt'); await expect(rows.nth(3)).toContainText('1.200.000.000')
  await expect(page.locator('.ro-strip')).toContainText('1.650.000.000')       // the report's own total, in full đồng
  const fits = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(fits).toBeLessThanOrEqual(1)

  await table.getByRole('link', { name: 'Người CUC' }).click()
  await expect(page).toHaveURL(new RegExp(`tab=products.*employee=${id(3)}|employee=${id(3)}.*tab=products`))
  await expect(page.locator('.report-person-menu > summary')).toHaveText('CUC')
  await expect(page.getByRole('figure', { name: 'Doanh số và %CPQC theo ngày' })).toBeVisible()
  const weekly = page.getByRole('region', { name: 'Bảng sản phẩm theo tuần' })
  await expect(weekly.locator('thead th')).toHaveCount(10)                     // Sản phẩm + 4 month columns + 5 weeks
  await expect(weekly.locator('tbody tr').nth(1)).toContainText('Khóa A')
  await expect(weekly.locator('tbody tr').nth(1)).toContainText('35.000.000')  // week 1 = 7 days × 5.000.000
  await page.getByRole('link', { name: 'Nhân sự sau' }).click()
  await expect(page).toHaveURL(new RegExp(`employee=${id(1)}`))                // CUC is last: › wraps to the first
})

test('Cũ shows the day-by-day ledger, is remembered, and its names open the person too', async ({ page }) => {
  await open(page)
  const view = page.getByRole('group', { name: 'Kiểu xem' })
  await expect(view.getByRole('button', { name: 'Mới' })).toHaveAttribute('aria-pressed', 'true')
  await view.getByRole('button', { name: 'Cũ' }).click()
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(34)           // month side, person, metric, total + 30 days
  await expect(page.locator('.ro')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.ads-ledger')).toBeVisible()                      // the choice survives a reload
  await expect(view.getByRole('button', { name: 'Cũ' })).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.ads-ledger a.ads-person-open', { hasText: 'Người BINH' }).click()
  await expect(page).toHaveURL(new RegExp(`employee=${id(2)}`))
  await expect(page.locator('.ads-ledger')).toContainText('Khóa A')            // Cũ: the person's products, day by day
  await expect(page.locator('.ro')).toHaveCount(0)
})

test('at 375px the new view stays inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page)
  await expect(page.getByRole('region', { name: 'Bảng tình trạng nhân sự' })).toBeVisible()
  const fits = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(fits).toBeLessThanOrEqual(1)
})
