import { test, expect, type Page } from '@playwright/test'

const initial = { uuid: 'collection-1', status: 'collecting', expected: 3, fetched: 1, published: 0, from: '2026-10-01', to: '2026-10-31', retry_at: null, error: '', error_code: '', can_publish: true, can_cancel: true }

// Collection, refresh and data controls live in the compact sync menu since 11/11.
async function openSync(page: Page) {
  const menu = page.locator('details.report-sync-menu')
  await expect(menu).toBeVisible()
  if (!(await menu.evaluate(e => (e as HTMLDetailsElement).open))) await menu.locator(':scope > summary').click()
}

async function fixture(page: Page, role = 'leader', withTeam = true) {
  const state = { batch: null as typeof initial | null, starts: [] as Record<string, unknown>[], publishes: 0, reports: [] as string[], fail: false, busyElsewhere: false, sourceVersion: 'v1', freshnessCalls: 0 }
  await page.clock.install()
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), body = route.request().postDataJSON()
    if (url.pathname === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: true, username: 'qa', employee_uuid: 'qa', display_name: 'Nhân sự QA', capabilities: [] } })
    if (url.pathname === '/api/v1/crm/context/') return route.fulfill({ json: { employee_uuid: 'qa', role, teams: withTeam ? [{ uuid: 'team-a', code: 'QA', name: 'Team QA' }] : [], employees: [] } })
    if (url.pathname === '/api/v1/crm/reports/freshness/') { state.freshnessCalls++; return route.fulfill({json:{version:state.sourceVersion,enabled:true,mode:'interval',fetched_at:null,data_through:null,state:'scheduled'}}) }
    if (url.pathname === '/api/v1/crm/reports/') {
      state.reports.push(url.search)
      return route.fulfill({ json: { source: 'facebook_sheet', groups: { employee_uuid: [], date: [] }, metrics: {}, definitions: '' } })
    }
    if (url.pathname === '/api/v1/crm/campaigns/collections/' && route.request().method() === 'GET') return route.fulfill({ json: { collection: state.batch, busy_elsewhere: state.busyElsewhere } })
    if (url.pathname === '/api/v1/crm/campaigns/collections/') {
      state.starts.push(body)
      if (state.fail) return route.fulfill({ status: 503, json: { detail: 'Không kết nối được nguồn. Thử lại.' } })
      state.batch = { ...initial, uuid: `collection-${state.starts.length}` }
      return route.fulfill({ status: 202, json: state.batch })
    }
    if (url.pathname.endsWith('/action/')) {
      if (body.action === 'pause' || body.action === 'resume') {
        state.batch = { ...state.batch!, status: body.action === 'pause' ? 'paused' : 'collecting' }
        return route.fulfill({ json: state.batch })
      }
      expect(body.action).toBe('publish')
      state.publishes++
      state.batch = { ...state.batch!, status: 'complete', fetched: 3, published: 3 }
      return route.fulfill({ json: state.batch })
    }
    if (url.pathname === '/api/v1/crm/campaigns/reset-progress/') return route.fulfill({ json: { accounts: [] } })
    if (url.pathname === '/api/v1/crm/campaigns/schedule/') return route.fulfill({ json: { enabled: body?.enabled ?? false, time: body?.time ?? '02:00', state: body?.enabled ? 'scheduled' : 'disabled', version: body ? 1 : 0, next_run_at: body?.enabled ? '2026-10-27T02:00:00+07:00' : null, last_run_at: null } })
    return route.fulfill({ status: 503, json: { detail: 'Ngoài phạm vi fixture.' } })
  })
  return state
}

// Leader/CEO manual collection ("Lấy dữ liệu mới") was replaced by the scheduled
// SelectiveSyncPanel (ADR-0061), covered by crm-advertising-workspace and
// crm-selected-period. Kept as skipped until the product owner decides to delete them.
const replacedFlow = test.skip

replacedFlow('Visible collection button, report-only refresh, single collection and publication with panel closed', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/crm/reports?report_source=facebook_sheet&from=2026-10-01&to=2026-10-31&employee=qa&account=account-a')
  await openSync(page)
  const collect = page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })
  const refresh = page.getByRole('button', { name: 'Làm mới', exact: true })
  await expect(collect).toBeVisible()
  await expect(collect).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Cập nhật chi phí Facebook' })).toHaveCount(0)
  await expect(refresh).toBeEnabled()
  const reportCount = state.reports.length
  await refresh.click()
  await expect.poll(() => state.reports.length).toBe(reportCount + 1)
  expect(state.starts).toHaveLength(0)
  expect(state.reports.at(-1)).toContain('employee=qa')
  expect(state.reports.at(-1)).toContain('account=account-a')
  await collect.click()
  await expect(collect).toBeDisabled()
  expect(state.starts).toEqual([{ team: 'team-a', from: '2026-10-01', to: '2026-10-31', refresh: false }])
  await expect(page.getByText('Đang lấy 1/3')).toBeVisible()
  await page.getByRole('button', { name: 'Xem tiến độ' }).click()
  await expect(page.getByRole('region', { name: 'Cập nhật chi phí Facebook' })).toBeVisible()
  await page.keyboard.press('Escape')
  state.batch = { ...state.batch!, status: 'ready', fetched: 3 }
  await page.clock.fastForward(5100)
  await expect.poll(() => state.publishes).toBe(1)
  await expect(page.getByText('Đã cập nhật', { exact: true })).toBeVisible()
  await expect(collect).toBeEnabled()
  await expect.poll(() => state.reports.length).toBeGreaterThan(reportCount + 1)
  expect(state.starts).toHaveLength(1)
  await collect.click()
  await expect.poll(() => state.starts.length).toBe(2)
  expect(state.starts[1].refresh).toBe(true)
})

replacedFlow('Pause and resume stay available with the data panel closed', async ({ page }) => {
  const state = await fixture(page)
  state.batch = { ...initial }
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-10-01&to=2026-10-31')
  await openSync(page)
  await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click()
  await expect(page.getByText('Đã tạm dừng', { exact: false })).toBeVisible()
  await page.clock.fastForward(5100)
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Tạm dừng', exact: true })).toBeVisible()
  expect(state.batch?.fetched).toBe(1)
  expect(state.starts).toHaveLength(0)
  await expect(page.getByRole('region', { name: 'Cập nhật chi phí Facebook' })).toHaveCount(0)
})

replacedFlow('Outside error, retry and responsive controls', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-10-01&to=2026-10-31')
  await openSync(page)
  const collect = page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })
  await expect(collect).toBeEnabled()
  state.fail = true
  await collect.click()
  await expect(page.getByRole('alert')).toContainText('Không kết nối được nguồn')
  expect(state.publishes).toBe(0)
  await expect(collect).toBeEnabled()
  state.fail = false
  await collect.click()
  await expect(collect).toBeDisabled()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(collect).toBeVisible()
    await expect(page.getByRole('button', { name: 'Làm mới', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/crm-refresh-${width}.png`, fullPage: true })
  }
})

replacedFlow('Month view shows and publishes the current smaller collection without starting another', async ({ page }) => {
  const state = await fixture(page)
  state.batch = { ...initial, from: '2026-10-16', to: '2026-10-22' }
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-10-01&to=2026-10-31')
  await openSync(page)
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })).toBeDisabled()
  await expect(page.getByText('Đang lấy 1/3 · 16/10–22/10')).toBeVisible()
  state.batch = { ...state.batch, status: 'ready', fetched: 3 }
  await page.clock.fastForward(5100)
  await expect.poll(() => state.publishes).toBe(1)
  expect(state.starts).toHaveLength(0)
})

replacedFlow('Missing Team shows a useful empty state without requesting a report', async ({ page }) => {
  const state = await fixture(page, 'ceo', false)
  await page.goto('/crm/reports?report_source=facebook_sheet')
  await openSync(page)
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })).toBeDisabled()
  await expect(page.getByRole('heading', { name: 'Chọn Team để xem báo cáo' })).toBeVisible()
  await expect(page.getByText('Báo cáo chi phí cần một Team cụ thể')).toBeVisible()
  expect(state.reports).toHaveLength(0)
})

test('Accountant cannot start Facebook collection from statistics', async ({ page }) => {
  const state = await fixture(page, 'accountant')
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a')
  await openSync(page)
  await expect(page.getByRole('button', { name: 'Làm mới', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })).toHaveCount(0)
  expect(state.starts).toHaveLength(0)
})

replacedFlow('Another owner blocks duplicate starts without exposing or controlling their collection', async ({ page }) => {
  const state = await fixture(page)
  state.busyElsewhere = true
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a')
  await openSync(page)
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })).toBeDisabled()
  await expect(page.getByText('Đợt đang chạy bằng tài khoản khác.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tạm dừng', exact: true })).toHaveCount(0)
  state.busyElsewhere = false
  await page.clock.fastForward(5100)
  await expect(page.getByRole('button', { name: 'Lấy dữ liệu mới', exact: true })).toBeEnabled()
  expect(state.starts).toHaveLength(0)
})

replacedFlow('Manager can pause another owner without automatically publishing or cancelling', async ({ page }) => {
  const state = await fixture(page, 'ceo')
  state.batch = { ...initial, can_publish: false, can_cancel: false }
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a')
  await openSync(page)
  await expect(page.getByText('Đang lấy 1/3', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Tạm dừng', exact: true }).click()
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
  await page.getByRole('button', { name: 'Xem tiến độ' }).click()
  await expect(page.getByRole('button', { name: 'Kết thúc đợt' })).toHaveCount(0)
  state.batch = { ...state.batch!, status: 'ready', fetched: 3 }
  await page.clock.fastForward(5100)
  await expect(page.getByText('Chờ người tạo công bố', { exact: false })).toBeVisible()
  expect(state.publishes).toBe(0)
})

replacedFlow('Leader configures daily time in the data panel', async ({ page }) => {
  await fixture(page)
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a')
  await openSync(page)
  await page.getByRole('button', { name: 'Dữ liệu', exact: true }).click()
  const schedule = page.getByRole('region', { name: 'Lịch lấy dữ liệu tự động' })
  await expect(schedule.getByLabel('Giờ Việt Nam')).toHaveValue('02:00')
  await schedule.getByLabel('Bật lịch').check()
  await schedule.getByLabel('Giờ Việt Nam').fill('03:15')
  const save = page.waitForRequest(r => r.url().endsWith('/campaigns/schedule/') && r.method() === 'POST')
  await schedule.getByRole('button', { name: 'Lưu lịch' }).click()
  expect((await save).postDataJSON()).toEqual({ team: 'team-a', enabled: true, time: '03:15', mode: 'daily', version: 0 })
  await expect(schedule.getByText('Đã lưu lịch')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(schedule.getByRole('button', { name: 'Lưu lịch' })).toBeVisible()
})


replacedFlow('Interval mode and publication-only polling preserve filters', async ({page}) => {
  const state = await fixture(page)
  await page.goto('/crm/reports?report_source=facebook_sheet&team=team-a&from=2026-10-01&to=2026-10-31&employee=qa')
  await openSync(page)
  await expect(page.getByText('Tự động 30 phút', {exact:false})).toBeVisible()
  await expect.poll(()=>state.reports.length).toBeGreaterThan(0)
  await page.clock.fastForward(31000)
  const count = state.reports.length
  await page.clock.fastForward(31000)
  await expect.poll(()=>state.freshnessCalls).toBeGreaterThan(2)
  expect(state.reports.length).toBe(count)
  state.sourceVersion='v2'
  await page.clock.fastForward(31000)
  await expect.poll(()=>state.reports.length).toBe(count+1)
  expect(state.reports.at(-1)).toContain('employee=qa')
  expect(state.starts.length).toBe(0)
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  const schedule=page.getByRole('region',{name:'Lịch lấy dữ liệu tự động'})
  await schedule.getByRole('combobox', { name: 'Chu kỳ', exact: true }).click()
  await page.getByRole('option', { name: 'Mỗi 30 phút', exact: true }).click()
  await expect(schedule.getByLabel('Giờ Việt Nam')).toHaveCount(0)
  await schedule.getByLabel('Bật lịch').check()
  const save=page.waitForRequest(r=>r.url().endsWith('/campaigns/schedule/') && r.method()==='POST')
  await schedule.getByRole('button',{name:'Lưu lịch'}).click()
  expect((await save).postDataJSON().mode).toBe('interval')
  await page.screenshot({path:'test-results/interval-schedule-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:'test-results/interval-schedule-mobile.png',fullPage:true})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
