import { test, expect, type Page } from '@playwright/test'

// All requests are isolated fixtures; these tests never write to EDU or call Facebook.
async function setup(page: Page, tab: 'sales' | 'products') {
  const state = { version: '1', fail: false, hold: false, reads: 0, documents: 0, writes: 0, releases: [] as (() => void)[] }
  const people = Array.from({ length: 20 }, (_, i) => ({ uuid: `p${i}`, code: i === 0 ? 'LINHTX' : i === 1 ? 'LUYENEDU' : `ADS${i}`, name: `QA ${i}`, team_uuid: 'team-a', job_title: 'Nhân sự chạy Ads', rank: 'staff' }))
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (req.method() !== 'GET') { state.writes++; return route.fulfill({ status: 403, json: {} }) }
    if (path.endsWith('/auth/session/')) return route.fulfill({ json: { authenticated: true, username: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { role: 'accountant', employee_uuid: 'qa', teams: [{ uuid: 'team-a', name: 'EDU', code: 'EDU' }, { uuid: 'team-b', name: 'QA Team B', code: 'QA' }], employees: people, performance_employees: people } })
    if (path.endsWith('/reports/') || path.endsWith('/reports/products/')) {
      if (!req.headers()['x-report-prefetch']) state.reads++  // background tab prefetch (ADR-0081) counted separately
      const version = state.version, team = url.searchParams.get('team')!, employee = url.searchParams.get('employee') || ''
      const prefetch = !!req.headers()['x-report-prefetch']
      if (state.hold && !prefetch) await new Promise<void>(resolve => state.releases.push(resolve))
      if (state.fail) return route.fulfill({ status: 503, json: { detail: 'QA nguồn tạm lỗi' } })
      const metrics = { count: Number(version), value: String(Number(version) * 300000), ad_cost: '100000' }
      const rows = people.map((p, i) => ({ key: `${team}/${tab === 'products' ? 'product-' + i : p.uuid}`, employee_uuid: tab === 'products' ? 'product-' + i : p.uuid, team_uuid: team, name: `${team === 'team-a' ? 'EDU' : 'QA Team B'} ${tab === 'products' ? 'PRODUCT' : p.code} ${i}`, employee_code: p.code, ...metrics }))
      return route.fulfill({ json: { source: 'facebook_sheet', metrics, team_metrics: metrics, groups: { employee_uuid: rows, employee_date: rows.map(r => ({ ...r, date: '2026-11-13' })), date: [{ key: '2026-11-13', ...metrics }] }, webcake_sales: { version }, ads: people, selected_employee: employee, team_uuid: team, coverage: { metrics: {} }, issues: [] } })
    }
    if (path.endsWith('/freshness/')) return route.fulfill({ json: { version: 'facebook-stable', published_at: '2026-11-13T01:00:00Z' } })
    if (path.endsWith('/webcake-version/')) return route.fulfill({ json: { version: state.version } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/crm/reports?tab=${tab}&team=team-a&from=2026-11-01&to=2026-11-30`)
  const ledger = page.locator('.ads-ledger')
  await expect(ledger).toBeVisible()
  await page.clock.runFor(100)
  await ledger.evaluate(el => { el.scrollTop = 300; el.scrollLeft = 500; el.dataset.stable = 'yes'; el.querySelector('table')!.dataset.stable = 'yes'; el.dispatchEvent(new Event('scroll')) })
  page.on('request', req => { if (req.resourceType() === 'document') state.documents++ })
  const geometry = () => ledger.evaluate(el => ({ top: el.getBoundingClientRect().top, height: el.clientHeight, scrollTop: el.scrollTop, scrollLeft: el.scrollLeft }))
  const release = async () => { await expect.poll(() => state.releases.length).toBeGreaterThan(0); state.hold = false; state.releases.splice(0).forEach(r => r()) }
  return { state, ledger, geometry, release }
}

for (const tab of ['sales', 'products'] as const) {
  test(`${tab}: success, error, recovery retain DOM, geometry and both scroll axes`, async ({ page }) => {
    const { state, ledger, geometry, release } = await setup(page, tab)
    const before = await geometry()
    state.hold = true; state.version = '2'
    await page.clock.runFor(30100)
    await expect(page.locator('.report-refresh-status')).toBeVisible()
    expect(await geometry()).toEqual(before)
    await release()
    await expect(page.locator('.report-refresh-status')).toHaveCount(0)
    expect(await geometry()).toEqual(before)
    await expect(ledger).toHaveAttribute('data-stable', 'yes')
    await expect(ledger.locator('table')).toHaveAttribute('data-stable', 'yes')
    state.fail = true; state.version = '3'
    await page.clock.runFor(30100)
    await expect(page.getByRole('alert')).toContainText('QA nguồn tạm lỗi')
    expect(await geometry()).toEqual(before)
    const failedReads = state.reads
    await page.clock.runFor(8000)
    expect(state.reads).toBe(failedReads) // no immediate error/reload feedback loop
    state.fail = false
    await page.getByRole('button', { name: 'Thử lại', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(ledger).toHaveAttribute('data-stable', 'yes')
    expect(await geometry()).toEqual(before)
    await expect(ledger.locator('tbody tr').nth(1).locator('.ads-period-total')).toHaveText('900.000')
    expect(state.documents).toBe(0); expect(state.writes).toBe(0)
    console.log(JSON.stringify({ tab, before, after: await geometry(), documents: state.documents, reads: state.reads }))
    await page.screenshot({ path: `../../../tmp/report-jitter-20261113/${tab}-desktop.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await geometry()
    state.fail = true; state.version = '4'; await page.clock.runFor(30100)
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await geometry()).toEqual(mobile)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `../../../tmp/report-jitter-20261113/${tab}-mobile-error.png` })
  })
}

// Ads people are links in the report navigation; "Tổng hợp sản phẩm" is the all-people view.
test('Product Ads tabs keep the same table on success and failed selection; no document reload', async ({ page }) => {
  const { state, ledger, geometry, release } = await setup(page, 'products')
  const before = await geometry()
  for (const code of ['LINHTX', 'LUYENEDU', 'Tổng hợp sản phẩm']) {
    state.hold = true
    await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true }); await page.getByRole('link', { name: code, exact: true }).click()
    // A remembered or prefetched tab shows at once (ADR-0081, product-tab-prefetch.spec);
    // otherwise the previous table stays in place. Either way the table never jumps.
    await expect(page.locator('.product-report-data')).toBeVisible()
    expect(await geometry()).toEqual(before)
    await release()
    await expect(page.locator('.crm-report-tabs a[aria-current=page]')).toHaveText(code)
    await expect(ledger).toHaveAttribute('data-stable', 'yes')
    expect(await geometry()).toEqual(before)
  }
  state.fail = true
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true }); await page.getByRole('link', { name: 'LINHTX', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(await geometry()).toEqual(before)
  // The link keeps the requested person (Retry loads it); the previous table stays in place.
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('LINHTX')
  state.fail = false
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click()
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('LINHTX')
  expect(await geometry()).toEqual(before)
  expect(state.documents).toBe(0); expect(state.writes).toBe(0)
})

test('MKT Team selection hides old scope, restores scroll and aborts superseded requests', async ({ page }) => {
  const { state, ledger, geometry, release } = await setup(page, 'sales')
  const before = await geometry()
  state.hold = true
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'QA Team B', exact: true }).click()
  await expect(ledger).toHaveCount(0) // never label EDU data as another Team
  await release()
  await expect(ledger).toContainText('QA Team B')
  expect(await geometry()).toEqual(before)
  state.hold = true
  let aborted = 0
  page.on('requestfailed', req => { if (new URL(req.url()).pathname.endsWith('/reports/')) aborted++ })
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'EDU', exact: true }).click()
  await expect.poll(() => state.releases.length).toBeGreaterThan(0)
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'QA Team B', exact: true }).click()
  await expect.poll(() => state.releases.length).toBe(2)
  await release()
  await expect(ledger).toContainText('QA Team B')
  await expect.poll(() => aborted).toBeGreaterThan(0)
  expect(await geometry()).toEqual(before)
  expect(state.documents).toBe(0); expect(state.writes).toBe(0)
})

for (const tab of ['sales', 'products'] as const) test(`${tab} recovers automatically after a failed refresh without a new publication`, async ({ page }) => {
  const { state, ledger } = await setup(page, tab)
  state.fail = true; state.version = '2'
  await page.clock.runFor(30100)
  await expect(page.getByRole('alert')).toBeVisible()
  const reads = state.reads
  state.fail = false
  await page.clock.runFor(31000)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(state.reads).toBe(reads + 1)
  await expect(ledger).toHaveAttribute('data-stable', 'yes')
})

for (const tab of ['sales', 'products'] as const) test(`${tab}: manual Reload keeps the actual table and viewport`, async ({ page }) => {
  const { state, ledger, geometry, release } = await setup(page, tab)
  const before = await geometry(), reads = state.reads
  if (tab === 'sales') await page.getByText('Đồng bộ', { exact: true }).click()
  state.hold = true
  await page.getByRole('button', { name: tab === 'sales' ? 'Làm mới' : 'Tải lại bảng', exact: true }).click()
  await expect(page.locator('.report-refresh-status')).toBeVisible()
  expect(await geometry()).toEqual(before)
  await expect(ledger.locator('table')).toHaveAttribute('data-stable', 'yes')
  await release()
  await expect(page.locator('.report-refresh-status')).toHaveCount(0)
  expect(state.reads).toBe(reads + 1)
  expect(await geometry()).toEqual(before)
  expect(state.documents).toBe(0)
})

test('Products do not lose a publication arriving during a manual Reload', async ({ page }) => {
  const { state, ledger, release } = await setup(page, 'products')
  state.hold = true
  await page.getByRole('button', { name: 'Tải lại bảng', exact: true }).click()
  await expect.poll(() => state.releases.length).toBe(1)
  state.version = '2'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  // Let the metadata request finish while the old data request is still held.
  await page.clock.runFor(100)
  await release()
  await expect(ledger.locator('tbody tr').nth(1).locator('.ads-period-total')).toHaveText('600.000')
  await expect(ledger).toHaveAttribute('data-stable', 'yes')
  expect(state.documents).toBe(0)
})
