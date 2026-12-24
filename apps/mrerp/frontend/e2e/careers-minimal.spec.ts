import { test, expect } from '@playwright/test'

const jd = 'JD vị trí mẫu\n1. MÔ TẢ CÔNG VIỆC\nNội dung nguyên văn đã được HR duyệt.\n2. YÊU CẦU\nYêu cầu nguyên văn.\n3. QUYỀN LỢI\nQuyền lợi nguyên văn.'

test.beforeEach(async ({ page }) => {
  // Isolate the React fallback from the server catalog, tested in routing specs.
  await page.route('**/careers/qa', async route => {
    const shell = await route.fetch({ url: new URL('/', route.request().url()).toString() })
    await route.fulfill({ response: shell })
  })
})

test('Legacy unlinked opening keeps name/CV only and submission retries', async ({ page }) => {
  let submissions = 0, fail = true, payload = ''
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({ json: { authenticated: false } })
    if (path === '/api/v1/public/recruitment/openings/qa/') return route.fulfill({ json: { slug: 'qa', title: 'Vị trí QA', team_name: 'Team mẫu', description: jd, jd_content: '', jd_url: '', requirements: '', benefits: '', location: '', employment_type: '', headcount: 2, deadline: '2030-12-31' } })
    if (path.endsWith('/applications/')) {
      submissions++
      payload = route.request().postDataBuffer()?.toString('utf-8') ?? ''
      return route.fulfill({ status: fail ? 503 : 201, json: { detail: fail ? 'Không gửi được hồ sơ. Thử lại.' : 'Đã nhận hồ sơ ứng tuyển.' } })
    }
    return route.fulfill({ status: 503, json: { detail: 'Ngoài phạm vi fixture.' } })
  })
  await page.goto('/careers/qa')
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(page.getByText('Nội dung nguyên văn đã được HR duyệt.')).toBeVisible()
  await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Số điện thoại', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Giới thiệu ngắn', { exact: true })).toHaveCount(0)
  const form = page.getByRole('region', { name: 'Form ứng tuyển' })
  await expect(form.locator('input:not([type=checkbox])')).toHaveCount(2)
  await page.getByRole('button', { name: 'Ứng tuyển ngay', exact:true }).click()
  await expect(form).toBeFocused()
  await page.getByLabel('Họ tên', { exact: true }).fill('Ứng viên QA')
  await page.getByLabel('CV', { exact: true }).setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic only') })
  await page.getByRole('button', { name: 'Gửi hồ sơ' }).click()
  expect(submissions).toBe(0)
  await page.getByRole('checkbox').check()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.evaluate(() => window.scrollTo(0,0))
    await page.screenshot({ path: `test-results/careers-original-${width}.png`, fullPage: true })
  }
  await page.getByRole('button', { name: 'Gửi hồ sơ' }).click()
  await expect(form.getByRole('alert')).toContainText('Không gửi được hồ sơ')
  await expect(page.getByLabel('Họ tên', { exact: true })).toHaveValue('Ứng viên QA')
  expect(payload).toContain('name="full_name"')
  expect(payload).toContain('name="cv"; filename="cv.pdf"')
  expect(payload).toContain('name="consent"')
  for (const key of ['email', 'phone', 'introduction']) expect(payload).not.toContain(`name="${key}"`)
  fail = false
  await page.getByRole('button', { name: 'Gửi hồ sơ' }).click()
  await expect(page.getByRole('heading', { name: 'Đã nhận hồ sơ' })).toBeVisible()
  expect(submissions).toBe(2)
})

test('Missing static JD never embeds Lark or rebuilds approved text', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/v1/auth/session/') return route.fulfill({json:{authenticated:false}})
    return route.fulfill({json:{slug:'qa',title:'Vị trí QA',jd_content:jd,jd_url:'https://example.test/original.pdf',jd_view_url:'',description:jd,headcount:1,deadline:null}})
  })
  await page.goto('/careers/qa')
  await expect(page.getByRole('status')).toContainText('JD chưa có bản tĩnh')
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(page.getByText('Nội dung nguyên văn đã được HR duyệt.')).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Form ứng tuyển'}).getByLabel('Họ tên')).toBeVisible()
})

test('Hiring editor previews static JD on the same origin and submits without client text', async ({ page }) => {
  let submitted:Record<string,unknown>|null=null
  await page.route('**/recruitment/jd-preview/qa',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><h1>JD tĩnh HR</h1>'}))
  await page.route('**/api/**', route => {
    const path=new URL(route.request().url()).pathname
    if(path==='/api/v1/auth/session/')return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:['recruitment_domain.view_scoped_recruitment','recruitment_domain.create_hiring_request']}})
    if(path==='/api/v1/recruitment/options/')return route.fulfill({json:{teams:[{uuid:'team-a',code:'QA',name:'Team QA'}],positions:[{uuid:'jd-a',title:'JD QA',url:'https://company.larksuite.com/docx/Approved123',static_ready:true,preview_url:'/recruitment/jd-preview/qa',content:''}]}})
    if(path==='/api/v1/recruitment/requests/'&&route.request().method()==='POST'){submitted=route.request().postDataJSON();return route.fulfill({status:201,json:{uuid:'request-a',status:'pending'}})}
    if(path.startsWith('/api/v1/recruitment/'))return route.fulfill({json:{results:[],next:null,count:0}})
    return route.fulfill({status:503,json:{detail:'Ngoài phạm vi fixture.'}})
  })
  await page.goto('/')
  await page.getByRole('button',{name:'Tuyển dụng',exact:true}).click()
  await page.getByRole('button',{name:'Tạo tin tuyển',exact:true}).click()
  await page.getByRole('combobox',{name:'Vị trí',exact:true}).click()
  await page.getByRole('option',{name:'JD QA',exact:true}).click()
  await expect(page.getByRole('button',{name:'Gửi duyệt',exact:true})).toBeEnabled()
  await page.getByRole('button',{name:'Xem trước tin tuyển'}).click()
  await expect(page.locator('iframe')).toHaveAttribute('src','/recruitment/jd-preview/qa')
  await expect(page.locator('iframe')).toHaveAttribute('sandbox','allow-same-origin')
  await expect(page.frameLocator('iframe').getByRole('heading',{name:'JD tĩnh HR'})).toBeVisible()
  await page.getByRole('button',{name:'Gửi duyệt',exact:true}).click()
  await expect.poll(()=>submitted).toMatchObject({team_uuid:'team-a',jd_document:'jd-a',submit:true})
  expect(submitted).not.toHaveProperty('description')
})
