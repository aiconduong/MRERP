import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-10T05:00:00Z'))
})

async function mock(page: import('@playwright/test').Page, options: { role?: string; fail?: boolean; failStatus?: number; version?: () => string } = {}) {
  const calls: { path: string; method: string; body: unknown; query: URLSearchParams }[] = []
  const details = Array.from({ length: 55 }, (_, i) => ({ source_row: String(i + 1), date: '2026-11-01', product: i < 50 ? 'Sản phẩm A' : 'Sản phẩm B', employee_uuid: 'qa-ads', employee_code: 'QA01', employee_name: 'Nhân sự QA', currency: 'USD', rate: '26250', ad_cost: '100.5', ads_spend: '0.0038285714', account_name: i % 2 ? 'MREDU102' : 'MREDU101', note: 'AGENCY' }))
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    calls.push({ path, method: req.method(), body: req.postData() ? req.postDataJSON() : null, query: url.searchParams })
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, auth_method: 'native', employee_uuid: 'qa', display_name: 'QA', capabilities: [] } })
    if (path.endsWith('/crm/context/')) return route.fulfill({ json: { employee_uuid: 'qa', role: options.role ?? 'ceo', team_read_access: true, teams: [{ uuid: 'team-a', code: 'A', name: 'Team A' }, { uuid: 'team-b', code: 'B', name: 'Team B' }], employees: [{ uuid: 'qa-ads', code: 'QA01', name: 'Nhân sự QA', team_uuid: 'team-a', job_title: 'Nhân sự chạy Ads', rank: 'staff' }] } })
    if (path.endsWith('/reports/freshness/')) return route.fulfill({ json: { version: options.version?.() ?? '1', enabled: true, fetched_at: null, state: 'scheduled' } })
    if (path.endsWith('/reports/')) {
      if (options.fail) return route.fulfill({ status: options.failStatus ?? 403, json: { detail: 'Không có quyền xem Team này.' } })
      const empty = url.searchParams.get('team') === 'team-b'
      return route.fulfill({ json: { source: 'facebook_sheet', groups: {employee_uuid:[], employee_date:[], date:[]}, metrics: {count:0,value:'0',ad_cost:'0'}, accounts: [{ uuid: 'account-a', name: 'Tài khoản QA' }], product_costs: { details: empty ? [] : details, rows: empty ? [] : [{ name: 'Sản phẩm A', ad_cost: '5025', days: [] }, { name: 'Sản phẩm B', ad_cost: '502.5', days: [] }], days: [], ad_cost: empty ? '0' : '5527.5', unassigned_ad_cost: '20', complete: true } } })
    }
    if (path.endsWith('/schedule/')) return route.fulfill({ json: { enabled: true, mode: 'selective', state: 'scheduled', version: 1 } })
    if (path.endsWith('/collections/')) return route.fulfill({ json: { collection: null } })
    return route.fulfill({ json: {} })
  })
  return calls
}

test('closed sync panel requests only compact state; opening loads full details', async ({ page }) => {
  const calls = await mock(page)
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Đồng bộ Facebook', exact: true })).toBeEnabled()
  expect(calls.filter(c => c.path.endsWith('/schedule/')).length).toBeGreaterThan(0)
  expect(calls.filter(c => c.path.endsWith('/schedule/')).every(c => c.query.get('compact') === '1')).toBe(true)
  await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect.poll(() => calls.filter(c => c.path.endsWith('/schedule/') && !c.query.has('compact')).length).toBeGreaterThan(0)
  const fullCount = calls.filter(c => c.path.endsWith('/schedule/') && !c.query.has('compact')).length
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => calls.filter(c => c.path.endsWith('/schedule/')).at(-1)?.query.get('compact')).toBe('1')
  expect(calls.filter(c => c.path.endsWith('/schedule/') && !c.query.has('compact'))).toHaveLength(fullCount)
})

test('opening slow sync details keeps the current progress visible', async ({ page }) => {
  await mock(page)
  await page.route('**/campaigns/collections/**', route => route.fulfill({ json: { collection: { uuid: 'active', status: 'collecting', expected: 41, fetched: 12, published: 8, from: '2026-11-01', to: '2026-11-30' } } }))
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/campaigns/schedule/**', async route => {
    if (!new URL(route.request().url()).searchParams.has('compact')) await gate
    await route.fulfill({ json: { enabled: true, mode: 'selective', state: 'collecting', version: 1 } })
  })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByRole('button', { name: 'Tạm dừng', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('Đã lấy 12/41 · Đã cập nhật 8/41', { exact: true })).toBeVisible()
  release!()
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click()
})

for (const role of ['ceo', 'ads']) test(`${role} loads the report before background sync controls`, async ({ page }) => {
  const calls = await mock(page, { role })
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/crm/reports/?*', async route => { await gate; await route.fallback() })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('Đang tải chi phí…', { exact: true })).toBeVisible()
  expect(calls.filter(c => /\/(schedule|collections)\/$/.test(c.path))).toHaveLength(0)
  // The lightweight freshness baseline remains active for publication changes.
  await expect.poll(() => calls.some(c => c.path.endsWith('/freshness/'))).toBe(true)
  release!()
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
  await expect.poll(() => calls.some(c => c.path.endsWith('/collections/'))).toBe(true)
  if (role === 'ceo') {
    await expect.poll(() => calls.filter(c => c.path.endsWith('/schedule/')).length).toBe(1)
    await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Lịch lấy dữ liệu tự động', exact: true })).toHaveCount(0)
    await page.getByRole('dialog').getByText('Lịch chạy', { exact: false }).click()
    await expect(page.getByRole('region', { name: 'Lịch lấy dữ liệu tự động', exact: true })).toBeVisible()
  }
})

test('failed initial report still releases sync status controls', async ({ page }) => {
  const calls = await mock(page, { fail: true })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByRole('alert')).toContainText('Không có quyền xem Team này.')
  await expect.poll(() => calls.some(c => c.path.endsWith('/collections/'))).toBe(true)
})

test('explicit sync details remain available while the initial report is pending', async ({ page }) => {
  const calls = await mock(page)
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/crm/reports/?*', async route => { await gate; await route.fallback() })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await page.getByRole('button', { name: 'Chi tiết đồng bộ', exact: true }).click()
  await expect.poll(() => calls.some(c => c.path.endsWith('/collections/'))).toBe(true)
  await expect.poll(() => calls.some(c => c.path.endsWith('/schedule/') && !c.query.has('compact'))).toBe(true)
  release!()
  await page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true }).click()
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
})

test('ads replaces legacy tabs, retains exact costs and paging, filters and back', async ({ page }) => {
  const calls = await mock(page)
  await page.goto('/crm/ads?tab=campaigns&team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
  await expect(page.getByText('5.528 đ', { exact: true })).toBeVisible()
  await expect(page.getByText('Chi phí nghiệp vụ', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nhập Excel', exact: true })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Loại báo cáo' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Sau', exact: true }).click()
  await expect(page.getByText('2/2', { exact: true })).toBeVisible()
  await expect(page.getByText('5.528 đ', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Sản phẩm', exact: true }).click()
  await page.getByRole('option', { name: 'Sản phẩm B', exact: true }).click()
  await expect(page.getByText('5 dòng', { exact: true })).toBeVisible()
  await expect(page.getByText('503 đ', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Tài khoản chạy', exact: true }).click()
  await page.getByRole('option', { name: 'Tài khoản QA', exact: true }).click()
  await expect.poll(() => calls.filter(c => c.path.endsWith('/reports/')).at(-1)?.query.get('account')).toBe('account-a')
  await page.getByRole('combobox', { name: 'Team', exact: true }).click()
  await page.getByRole('option', { name: 'Team B', exact: true }).click()
  await expect(page.getByText('0 dòng', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Tài khoản chạy', exact: true })).toHaveText('Tất cả tài khoản')
  await page.goBack()
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
  expect(calls.some(c => c.path.includes('/costs/') || c.path.includes('/imports/'))).toBe(false)
  expect(calls.filter(c => c.path.endsWith('/reports/')).every(c => c.query.get('view') === 'product_day')).toBe(true)
  await page.screenshot({ path: 'test-results/advertising-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/advertising-mobile.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('no Team has actionable empty state and does not fetch report', async ({ page }) => {
  const calls = await mock(page)
  await page.goto('/crm/ads')
  await expect(page.getByRole('heading', { name: 'Chọn Team để xem chi phí' })).toBeVisible()
  expect(calls.filter(c => c.path.endsWith('/reports/'))).toHaveLength(0)
})

test('publication refreshes costs and manual sync retains selected period', async ({ page }) => {
  let version = '1'
  const calls = await mock(page, { version: () => version })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('55 dòng', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Đồng bộ Facebook', exact: true }).click()
  await expect.poll(() => calls.filter(c => c.method === 'POST').length).toBe(1)
  expect(calls.find(c => c.method === 'POST')?.body).toEqual({ team: 'team-a', from: '2026-11-01', to: '2026-11-30', refresh: true })
  const before = calls.filter(c => c.path.endsWith('/reports/')).length
  version = '2'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => calls.filter(c => c.path.endsWith('/reports/')).length).toBeGreaterThan(before)
})

test('read-only user cannot start sync, denied report has no stale rows', async ({ page }) => {
  await mock(page, { role: 'viewer', fail: true })
  await page.goto('/crm/ads?team=team-a')
  await expect(page.getByRole('alert')).toContainText('Không có quyền xem Team này.')
  await expect(page.getByRole('button', { name: 'Đồng bộ Facebook', exact: true })).toHaveCount(0)
  await expect(page.getByRole('table')).toHaveCount(0)
})

test('Compact reports removes legacy Product selector and keeps separate advertising navigation', async ({ page }) => {
  page.on('pageerror',e=>console.log('PAGE ERROR',e.message))
  await mock(page)
  await page.goto('/crm/reports?view=product_day&team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByRole('combobox', { name: 'Xem theo', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Tổng hợp sản phẩm', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mở menu CRM', exact: true }).click()
  await page.getByRole('link', { name: 'Quảng cáo', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Chọn Team để xem chi phí' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('combobox', { name: 'Xem theo', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Tổng hợp sản phẩm', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/crm\/reports\?/)
})


test('expanded advertising ledger shows source spend/accounts, survives refresh errors and recovery', async ({ page }) => {
  let fail = false
  await mock(page, { get fail() { return fail }, failStatus: 503 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/crm/ads?team=team-a&from=2026-11-01&to=2026-11-30')
  await expect(page.getByText('55 dòng', { exact:true })).toBeVisible()
  await expect(page.getByRole('columnheader', {name:'CP Ads',exact:true})).toBeVisible()
  await expect(page.getByRole('columnheader', {name:'Tỷ giá',exact:true})).toHaveCount(0)
  await expect(page.getByRole('columnheader', {name:'Tài khoản chạy',exact:true})).toBeVisible()
  await expect(page.getByRole('cell',{name:'AGENCY',exact:true})).toHaveCount(50)
  const ledger=page.locator('.product-detail-table')
  const box=await ledger.boundingBox();expect(box!.width).toBeGreaterThan(1400);expect(box!.height).toBeGreaterThan(550)
  await ledger.evaluate(el=>{el.scrollTop=500;el.setAttribute('data-kept','true')})
  let docs=0;page.on('request',req=>{if(req.isNavigationRequest() && req.frame()===page.mainFrame())docs++})
  const before=await ledger.evaluate(el=>({top:el.getBoundingClientRect().top,height:el.clientHeight,scroll:el.scrollTop}))
  fail=true;await page.getByRole('button',{name:'Làm mới bảng',exact:true}).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(ledger).toHaveAttribute('data-kept','true')
  expect(await ledger.evaluate(el=>({top:el.getBoundingClientRect().top,height:el.clientHeight,scroll:el.scrollTop}))).toEqual(before)
  fail=false;await page.getByRole('button',{name:'Thử lại',exact:true}).click()
  await expect(page.getByRole('alert')).toHaveCount(0);await expect(ledger).toHaveAttribute('data-kept','true')
  expect(docs).toBe(0)
  await ledger.evaluate(el=>el.scrollTop=0)
  await page.screenshot({path:'../../../tmp/ads-layout-20261114/advertising-desktop.png'})
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.screenshot({path:'../../../tmp/ads-layout-20261114/advertising-mobile.png'})
})
