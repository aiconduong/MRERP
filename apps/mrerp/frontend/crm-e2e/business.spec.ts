import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const root = resolve(process.cwd(), '../../..')
const fixtures = process.env.CRM_QA_FIXTURES ?? resolve(root, 'tmp/crm-20261007')
test.beforeEach(async ({ baseURL }) => {
  const url = new URL(baseURL!)
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || ['4173', '4180', ''].includes(url.port)) throw Error('Only isolated CRM QA is allowed')
})
async function login(page: Page, user = 'ceo.demo') {
  await page.goto('/crm/orders')
  await page.getByLabel('Tài khoản', { exact: true }).fill(user)
  await page.getByLabel('Mật khẩu', { exact: true }).fill(process.env.E2E_DEMO_PASSWORD!)
  await page.getByRole('button', { name: 'Đăng nhập MRERP' }).click()
  await expect(page.locator('.crm-app')).toBeVisible()
}
async function headers(page: Page) { return { 'X-CSRFToken': (await page.context().cookies()).find(c => c.name === 'csrftoken')!.value } }
async function ingest(page: Page, kind: string) {
  const response = await page.request.post('/api/v1/crm/imports/', { headers: await headers(page), multipart: { kind, file: { name: `${kind}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: readFileSync(resolve(fixtures, `${kind}.xlsx`)) } } })
  expect(response.status()).toBe(201); const preview = await response.json(); expect(preview.errors).toEqual([])
  const committed = await page.request.post(`/api/v1/crm/imports/${preview.uuid}/commit/`, { headers: await headers(page), data: { version: preview.version, reason: 'QA synthetic repeat' } })
  expect(committed.status()).toBe(200)
  return preview.uuid
}
test('Complete order, costs, report, COD flow with real session and safe retry', async ({ page }) => {
  await login(page)
  await expect(page.getByRole('button', { name: 'Nhập Excel', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Nhập Excel', exact: true }).click()
  await page.getByLabel('File XLSX').setInputFiles(resolve(fixtures, 'orders-invalid.xlsx'))
  await page.getByRole('button', { name: 'Xem trước', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Mã Team chưa khớp')
  await expect(page.getByRole('button', { name: /Xác nhận nhập/ })).toBeDisabled()
  await page.getByLabel('File XLSX').setInputFiles(resolve(fixtures, 'orders.xlsx'))
  await page.getByRole('button', { name: 'Xem trước', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Xác nhận nhập 60 bản ghi' })).toBeEnabled()
  await page.getByRole('button', { name: 'Xác nhận nhập 60 bản ghi' }).click()
  await expect(page.getByRole('heading', { name: 'Đã nhập dữ liệu' })).toBeVisible()
  await page.getByRole('button', { name: 'Xem bảng dữ liệu' }).click()
  await expect(page.locator('.ledger-summary')).toContainText('60 bản ghi')
  await page.getByRole('combobox', {name:'Sắp xếp',exact:true}).selectOption('code')
  await page.getByRole('button', { name: 'Xem QA-001', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Quà tặng mẫu')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Xem QA-001', exact: true })).toBeFocused()
  const id = await ingest(page, 'orders')
  expect((await page.request.post(`/api/v1/crm/imports/${id}/commit/`, { headers: await headers(page), data: { version: 1 } })).status()).toBe(200)
  await ingest(page, 'costs'); await ingest(page, 'settlements')
  await page.getByRole('link', { name: 'Thống kê', exact: true }).click()
  const report = await (await page.request.get('/api/v1/crm/reports/')).json()
  expect(report.metrics.count).toBe(60); expect(Number(report.metrics.value)).toBe(6020000); expect(Number(report.metrics.ad_cost)).toBe(75000)
  await expect(page.locator('.ads-aggregate')).toContainText('6.020.000')
  await page.getByRole('link', { name: 'Đối soát COD', exact: true }).click()
  await page.getByRole('button', { name: 'Xem TT001', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  if (await page.getByRole('button', { name: 'Xác nhận khớp đơn', exact: true }).count()) await page.getByRole('button', { name: 'Xác nhận khớp đơn', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Đã xác nhận')
  await page.keyboard.press('Escape'); await page.reload()
  await expect(page.locator('tbody')).toContainText('QA-001')
  // CSRF is checked by MRERP for every CRM mutation.
  expect((await page.request.post(`/api/v1/crm/imports/${id}/commit/`, { data: { version: 1 } })).status()).toBe(403)
})
test('Leader scope and Ads redaction; no grant is denied', async ({ page, browser }) => {
  await login(page); const source = await ingest(page, 'orders'); await ingest(page, 'costs')
  for (const [user, count] of [['leader.demo', 40], ['staff.demo', 40], ['other.demo', -1]] as const) {
    const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL as string }); const tab = await ctx.newPage(); await login(tab, user)
    const response = await tab.request.get('/api/v1/crm/orders/')
    if (count < 0) { expect(response.status()).toBe(403); await ctx.close(); continue }
    const data = await response.json(); expect(data.count).toBe(count)
    if (user === 'staff.demo') {
      expect(JSON.stringify(data)).not.toMatch(/customer_name|customer_phone|customer_address|Địa chỉ giả/)
      expect((await tab.request.get(`/api/v1/crm/imports/${source}/source/`)).status()).toBe(403)
      expect((await tab.request.get('/api/v1/crm/settlements/')).status()).toBe(403)
      await expect(tab.getByRole('button', { name: 'Nhập Excel', exact: true })).toHaveCount(0)
    }
    await ctx.close()
  }
})
test('Desktop/mobile navigation, filter, template/export and API failure', async ({ page }) => {
  await login(page); await ingest(page, 'orders'); await page.reload()
  await page.getByLabel('Tìm kiếm', { exact: true }).fill('not-found')
  await expect(page.getByRole('heading', { name: 'Không có kết quả phù hợp' })).toBeVisible()
  await page.getByRole('button', { name: 'Đặt lại', exact: true }).click()
  const downloaded = page.waitForEvent('download'); await page.getByRole('link', { name: 'Xuất Excel', exact: true }).click(); expect((await downloaded).suggestedFilename()).toContain('orders')
  for (const slug of ['ads', 'reports', 'accounting', 'orders']) { await page.goto(`/crm/${slug}`); await expect(page.locator('.crm-app main h1')).toBeVisible(); await page.reload(); await expect(page.getByRole('alert')).toHaveCount(0) }
  await page.getByRole('link', { name: 'Thống kê', exact: true }).click(); await page.goBack(); await expect(page).toHaveURL(/orders$/); await page.goForward(); await expect(page).toHaveURL(/reports$/)
  await page.goto('/crm/orders'); await expect(page.locator('.ledger-summary')).toContainText('60 bản ghi')
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.screenshot({ path: resolve(root, '.impeccable/review/crm-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: resolve(root, '.impeccable/review/crm-mobile.png'), fullPage: true })
  await page.getByRole('combobox', {name:'Sắp xếp',exact:true}).selectOption('code')
  await page.getByRole('button', { name: 'Xem QA-001', exact: true }).click(); await expect(page.getByRole('dialog')).toBeVisible(); await page.keyboard.press('Escape')
  await page.route('**/api/v1/crm/orders/?*', route => route.fulfill({ status: 503, json: { detail: 'Không kết nối được CRM QA' } }))
  await page.reload(); await expect(page.getByRole('alert')).toContainText('Không kết nối được CRM QA')
  await page.unroute('**/api/v1/crm/orders/?*'); await page.getByRole('button', { name: 'Thử lại', exact: true }).click(); await expect(page.locator('.ledger-summary')).toContainText('60 bản ghi')
})

test('Team change clears incompatible employee; late detail cannot reopen after navigation', async ({ page }) => {
  await login(page); await ingest(page, 'orders'); await page.reload()
  const ctx = await (await page.request.get('/api/v1/crm/context/')).json()
  const staff = ctx.employees.find((e: {code: string}) => e.code === 'STF01')
  const beta = ctx.teams.find((t: {code: string}) => t.code === 'BETA')
  await page.getByRole('combobox', {name:'Người phụ trách',exact:true}).selectOption(staff.uuid)
  await page.getByRole('combobox', {name:'Team',exact:true}).selectOption(beta.uuid)
  await expect(page.getByRole('combobox', {name:'Người phụ trách',exact:true})).toHaveValue('')
  await expect(page.locator('.ledger-summary')).toContainText('20 bản ghi')
  await page.getByRole('button', {name:'Đặt lại',exact:true}).click()
  const list = await (await page.request.get('/api/v1/crm/orders/?search=QA-001')).json()
  let release!: () => void, seen!: () => void
  const gate = new Promise<void>(r => { release = r }), started = new Promise<void>(r => { seen = r })
  await page.route(`**/api/v1/crm/orders/${list.results[0].uuid}/`, async route => { seen(); await gate; await route.continue() })
  await page.getByRole('combobox', {name:'Sắp xếp',exact:true}).selectOption('code')
  await page.getByRole('button', {name:'Xem QA-001',exact:true}).click(); await started
  await page.getByRole('link', {name:'Quảng cáo',exact:true}).click()
  const finished = page.waitForResponse(r => r.url().includes(`/orders/${list.results[0].uuid}/`))
  release(); await finished
  await expect(page.getByRole('heading', {name:'Quảng cáo',exact:true})).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('CEO grants and revokes CRM independently of ERP roles', async ({ page, browser }) => {
  await login(page)
  const grants = await (await page.request.get('/api/v1/people/access/crm/')).json()
  const target = grants.find((r: {employee_code: string}) => r.employee_code === 'OTH01')
  const endpoint = '/api/v1/people/access/crm/'
  await page.goto('/')
  await page.getByRole('button',{name:'Admin Panel',exact:true}).click()
  const saved = page.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().method()==='POST')
  await page.getByLabel('Quyền CRM OTH01',{exact:true}).selectOption('ads')
  expect((await saved).status()).toBe(200)
  await expect(page.getByLabel('Quyền CRM OTH01',{exact:true})).toHaveValue('ads')
  const ctx = await browser.newContext({baseURL:test.info().project.use.baseURL as string}), tab = await ctx.newPage()
  try {
    await login(tab,'other.demo'); expect((await tab.request.get('/api/v1/crm/context/')).status()).toBe(200)
    const current = (await (await page.request.get(endpoint)).json()).find((r: {employee_code:string})=>r.employee_code==='OTH01')
    expect((await page.request.post(endpoint,{headers:await headers(page),data:{employee_uuid:target.employee_uuid,version:current.version,role:''}})).status()).toBe(200)
    expect((await tab.request.get('/api/v1/crm/orders/')).status()).toBe(403)
    expect((await (await tab.request.get('/api/v1/auth/session/')).json()).authenticated).toBe(true)
  } finally { await ctx.close() }
})
