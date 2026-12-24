import { test, expect, type BrowserContext } from '@playwright/test'
const people = [0, 1].map(i => ({ uuid: `p${i}`, name: ['Nguyễn Minh Anh', 'Trần Ngọc Lan'][i], code: `QA${i}`, team_uuid: 't1', job_title: 'Nhân sự chạy Ads', rank: 'staff' }))
const row = (key: string, value: string, cost: string | null, count = 1) => ({ key, value, ad_cost: cost, count })
const report = {
  metrics: row('all', '500000', '116010', 5),
  groups: {
    employee_uuid: [row('p0', '300000', '63010', 3), row('p1', '200000', '33000', 2), row('unassigned', '0', '20000', 0)],
    employee_date: [
      { ...row('p0', '100000', '30000'), date: '2026-10-01' },
      { ...row('p0', '100000', '33010'), date: '2026-10-02' },
      { ...row('p0', '100000', '0'), date: '2026-10-03' },
      { ...row('p1', '100000', '33000'), date: '2026-10-01' },
      { ...row('p1', '100000', null), date: '2026-10-02' },
      { ...row('unassigned', '0', '20000', 0), date: '2026-10-01' },
    ],
    date: [row('2026-10-01', '200000', '83000', 2), row('2026-10-02', '200000', '33010', 2), row('2026-10-03', '100000', '0')],
    team_uuid: [],
  }, definitions: 'QA only',
}
async function fixture(context: BrowserContext, role = 'ceo') {
  const calls: string[] = []
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', capabilities: [], product_entitlements: [] } })
    if (url.pathname.endsWith('/crm/context/')) return route.fulfill({ json: { role, employee_uuid: 'p0', default_team_uuid: 't1', team_uuid: 't1', teams: [{ uuid: 't1', code: 'T1', name: 'Team Ánh Dương' }], employees: people } })
    if (url.pathname.endsWith('/crm/reports/')) { calls.push(url.search); return route.fulfill({ json: report }) }
    return route.fulfill({ status: 403, json: { detail: 'Outside test fixture' } })
  })
  return calls
}
// The first column is the month notice (target, ADS, rate) beside the person column.
const url = '/crm/reports?tab=sales&from=2026-10-01&to=2026-10-31'
test('Short selected period keeps the full-width mockup frame and aligned amounts', async ({ page, context }) => {
  await fixture(context); await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(url.replace('to=2026-10-31', 'to=2026-10-05'))
  await page.getByRole('button', { name: 'Toàn màn hình', exact: true }).click()
  const widths = await page.locator('.ads-ledger thead th').evaluateAll(cells => cells.slice(4).map(e => e.getBoundingClientRect().width))
  expect(widths).toHaveLength(5); expect(widths.every(w => w >= 118)).toBe(true)
  expect((await page.locator('.ads-ledger').boundingBox())!.width).toBeGreaterThan(1850)
  const sizes = await page.locator('.ads-ledger').evaluate(e => ({ content: e.scrollWidth, frame: e.clientWidth }))
  expect(sizes.content).toBe(sizes.frame)
  const edges = await page.locator('.ads-ledger,.ads-report-footer').evaluateAll(nodes => nodes.map(e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right } }))
  expect(edges.every(e => Math.abs(e.left - edges[0].left) < 2 && Math.abs(e.right - edges[0].right) < 2)).toBe(true)
  await expect(page.getByRole('combobox', { name: 'Nhân sự', exact: true })).toBeVisible()
  const alignment = await page.locator('.ads-person-group .ads-ratio-value').first().evaluate(e => ({ align: getComputedStyle(e).textAlign, justify: getComputedStyle(e).justifyContent }))
  expect(alignment).toEqual({ align: 'right', justify: 'flex-end' })
  await page.locator('.ads-ledger').evaluate(e => { e.scrollTop = 180 })
  const header = await page.locator('.ads-ledger thead th').first().boundingBox(), aggregate = await page.locator('.ads-aggregate .ads-metric').first().boundingBox()
  expect(Math.abs(aggregate!.y - header!.y - 44)).toBeLessThan(2)
})
test('Grouped report uses employee-day data, exact ratios, unknown costs and fixed period totals', async ({ page, context }) => {
  const calls = await fixture(context); await page.goto(url)
  const person = page.locator('.ads-person-group').first()
  await expect(person.locator('tr')).toHaveCount(4)
  await expect(person.locator('.ads-metric-ratio .ads-day-value').nth(0)).toHaveText('30,00%')
  await expect(person.locator('.ads-metric-ratio .ads-day-value').nth(0)).toHaveClass(/ads-blue/)
  await expect(person.locator('.ads-metric-ratio .ads-day-value').nth(1)).toHaveClass(/ads-red/)
  await expect(person.locator('.ads-metric-ratio .ads-day-value').nth(2)).toHaveText('0,00%')
  const second = page.locator('.ads-person-group').nth(1)
  await expect(second.locator('.ads-metric-ratio .ads-day-value').nth(0)).toHaveClass(/ads-amber/)
  await expect(second.locator('.ads-metric-ad_cost .ads-day-value').nth(1)).toHaveText('—')
  await expect(page.locator('.ads-person-group').last()).toContainText('Chưa phân công / Chi phí chung')
  await expect(page.getByRole('button', { name: /Ô đỏ tiếp theo/ })).toHaveCount(0)
  await person.locator('.ads-ratio-value').nth(1).click(); await expect(page.locator('.ads-report-footer')).toContainText('30.000 ÷ 100.000 = 30,00%')
  const total = await page.locator('.ads-aggregate .ads-period-total').allTextContents(), n = calls.length
  await expect(page.locator('.report-display-options')).toHaveCount(0)
  await page.locator('.ads-ledger').evaluate(el => { el.scrollLeft = 700 })
  expect(await page.locator('.ads-aggregate .ads-period-total').allTextContents()).toEqual(total); expect(calls.length).toBe(n)
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(35)
  await expect(page.locator('.ads-ledger thead')).toContainText('31/10')
})
test('Employee filter and view persist in URL; Ads cannot open peer orders', async ({ page, context }) => {
  await fixture(context, 'ads'); await page.goto(url)
  await expect(page.getByRole('button', { name: 'Xem đơn của Nguyễn Minh Anh' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Xem đơn của Trần Ngọc Lan' })).toHaveCount(0)
  const emp = page.getByRole('combobox', { name: 'Nhân sự', exact: true })
  await emp.click()
  await page.getByRole('option', { name: 'QA1 · Trần Ngọc Lan', exact: true }).click()
  await expect(page).toHaveURL(/employee=p1/)
  await page.reload(); await expect(emp).toHaveText('QA1 · Trần Ngọc Lan')
  await page.goBack(); await expect(emp).toHaveText('Tất cả nhân sự')
})
test('Grouped fullscreen, keyboard return and narrow view contain horizontal scrolling', async ({ page, context }) => {
  await fixture(context); await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto(url)
  await expect(page.locator('.ads-person-group')).toHaveCount(3)
  await page.screenshot({ path: '../../../tmp/report-compact-implementation/mkt-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 1625, height: 892 })
  await page.screenshot({ path: '../../../tmp/report-compact-implementation/mkt-user-1625.png', fullPage: true })
  await page.getByRole('button', { name: 'Toàn màn hình', exact: true }).click()
  await expect(page.locator('.report-focused')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Thoát toàn màn hình', exact: true })).toBeFocused()
  await page.screenshot({ path: '../../../tmp/report-compact-implementation/mkt-fullscreen.png', fullPage: true })
  await page.keyboard.press('Escape'); await expect(page.getByRole('button', { name: 'Toàn màn hình', exact: true })).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload()
  await expect(page.locator('.report-display-options')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: '../../../tmp/report-compact-implementation/mkt-mobile.png', fullPage: true })
  const widths = await page.locator('.ads-ledger').evaluate(e => [e.clientWidth, e.scrollWidth]); expect(widths[1]).toBeGreaterThan(widths[0])
  await page.locator('.ads-ledger').evaluate(e => { e.scrollLeft = 400; e.scrollTop = 200 })
  const fixed = await page.locator('.ads-ledger thead .ads-person').boundingBox(), frame = await page.locator('.ads-ledger').boundingBox()
  expect(Math.abs(fixed!.x - frame!.x)).toBeLessThan(3)
})


test('Sparse data never removes calendar days; default month and explicit 30-day period use identical API bounds', async ({ page, context }) => {
  const calls = await fixture(context)
  await page.clock.setFixedTime(new Date('2026-10-10T12:00:00+07:00'))
  await page.goto('/crm/reports?tab=sales')
  await expect(page).toHaveURL(/from=2026-10-01&to=2026-10-31/)
  await expect(page.locator('.report-display-options')).toHaveCount(0)
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(35)
  expect(calls.every(q => q.includes('from=2026-10-01') && q.includes('to=2026-10-31'))).toBe(true)
  await expect(page.locator('.ads-person-group').first().locator('.ads-metric-ad_cost .ads-day-value').last()).toHaveText('—')
  await expect(page.getByRole('combobox', { name: 'Nhân sự', exact: true })).toBeVisible()
  await page.goto('/crm/reports?tab=sales&team=t1&from=2026-10-01&to=2026-10-30')
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(34)
  await page.reload()
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(34)
  await page.getByRole('button', { name: 'Kỳ báo cáo: 2026-10', exact: true }).click()
  await page.getByRole('button', { name: 'Tháng 11 năm 2026', exact: true }).click()
  await expect(page).toHaveURL(/from=2026-11-01&to=2026-11-30/)
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(34)
  await page.goBack()
  await expect(page.locator('.ads-ledger thead')).toContainText('30/10')
})
