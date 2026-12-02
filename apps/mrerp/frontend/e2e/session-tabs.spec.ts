import { expect, test } from '@playwright/test'

test('Sai mật khẩu, phiên thật qua ERP/CRM và nhiều tab, đăng xuất hết phiên', async ({ page, context }) => {
  await page.goto('/crm/reports')
  await page.getByLabel('Tài khoản', {exact:true}).fill('hr.demo')
  await page.getByLabel('Mật khẩu', {exact:true}).fill('Wrong-test-password')
  await page.getByRole('button', {name:'Đăng nhập MRERP'}).click()
  await expect(page.getByRole('alert')).toContainText('Tài khoản hoặc mật khẩu không đúng')
  await page.screenshot({path:test.info().outputPath('login-error.png'), fullPage:true})
  expect((await (await page.request.get('/api/v1/auth/session/')).json()).authenticated).toBe(false)
  await page.getByLabel('Mật khẩu', {exact:true}).fill(process.env.E2E_DEMO_PASSWORD!)
  await page.getByRole('button', {name:'Đăng nhập MRERP'}).click()
  await expect(page.locator('.crm-app')).toBeVisible()
  await expect(page).toHaveURL(/\/crm\/reports(\?|$)/)
  await page.reload()
  await expect(page.locator('.crm-app')).toBeVisible()
  const erp = await context.newPage()
  await erp.goto('/')
  await expect(erp.getByRole('heading', {name:'Tổng quan',exact:true})).toBeVisible()
  expect((await (await erp.request.get('/api/v1/auth/session/')).json()).username).toBe('hr.demo')
  const csrf = (await context.cookies()).find(c=>c.name==='csrftoken')!.value
  expect((await erp.request.post('/api/v1/auth/logout/', {headers:{'X-CSRFToken':csrf}})).status()).toBe(204)
  for (const tab of [page, erp]) {
    await tab.reload()
    await expect(tab.getByRole('button', {name:'Đăng nhập MRERP'})).toBeVisible()
    expect((await tab.request.get('/api/v1/people/employees/me/')).status()).toBe(403)
  }
})

test('Chuyển vai trò đợi request cũ và chặn menu trong lúc đổi phiên', async ({page}) => {
  await page.goto('/')
  await page.getByLabel('Tài khoản',{exact:true}).fill('hr.demo')
  await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD!)
  await page.getByRole('button',{name:'Đăng nhập MRERP'}).click()
  await expect(page.getByRole('heading',{name:'Tổng quan',exact:true})).toBeVisible()
  let release!: () => void
  let sawRead!: () => void
  const heldRead = new Promise<void>(resolve=>{sawRead=resolve})
  const gate = new Promise<void>(resolve=>{release=resolve})
  // The documents root reads folders first; hold that read across the persona switch.
  await page.route(/\/api\/v1\/documents\/folders\//, async route=>{
    sawRead()
    await gate
    await route.continue()
  })
  await page.getByRole('button',{name:'Tài liệu',exact:true}).click()
  await heldRead
  let switchRequests = 0
  page.on('request', r=>{if(r.url().endsWith('/api/v1/auth/debug/switch/')) switchRequests++})
  await page.getByLabel('Xem theo vai trò debug').selectOption('leader.demo')
  await expect(page.locator('.sidebar')).toHaveAttribute('inert','')
  await expect(page.locator('.workspace')).toHaveAttribute('inert','')
  expect(switchRequests).toBe(0)
  const switched = page.waitForResponse(r=>r.url().endsWith('/api/v1/auth/debug/switch/'))
  release()
  expect((await switched).status()).toBe(200)
  await expect(page.getByRole('button',{name:'Mở hồ sơ của Lê Quốc Huy'})).toBeVisible()
  await expect(page.locator('.sidebar')).not.toHaveAttribute('inert','')
  await page.getByRole('button',{name:'Đánh giá & Đổi thưởng',exact:true}).click();await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click()
  await page.getByRole('button',{name:'Phiếu đánh giá',exact:true}).click()
  await expect(page.getByRole('button',{name:'Đánh giá Nguyễn Minh Anh',exact:true})).toBeVisible()
  const session=await (await page.request.get('/api/v1/auth/session/')).json()
  expect(session.authenticated).toBe(true)
  expect(session.username).toBe('leader.demo')
})
