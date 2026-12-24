import {test,expect} from '@playwright/test'
import { pickOption } from './helpers/dropdown'
test('Company file preview and duplicate review on desktop/mobile',async({page})=>{
  let resolved=false
  const row={row_number:1,state:'ready',errors:[],source_code:'ADSQA',date:'2026-10-01',customer_name:'Khách thử nghiệm',customer_phone:'63900000001',product:'Sách hướng dẫn thực hành',package:'Combo 2 sách',employee_name:'Nhân sự QA',team_name:'Team QA'}
  await page.route('**/api/v1/crm/**',async route=>{
    const url=new URL(route.request().url())
    if(url.pathname.endsWith('/context/'))return route.fulfill({json:{role:'ceo',teams:[{uuid:'t',code:'QA',name:'Team QA'}],employees:[{uuid:'e',name:'Nhân sự QA',code:'ADSQA',team_uuid:'t'}]}})
    if(url.pathname.endsWith('/commit/'))return route.fulfill({json:{uuid:'b',version:2,committed_at:'2026-10-31',rows:[],counts:{},errors:[],result:{created:1,pending:1,excluded:1,unchanged:0}}})
    if(url.pathname.endsWith('/imports/'))return route.fulfill({json:{uuid:'b',version:1,errors:[],rows:[row,{...row,row_number:2,state:'pending'},{...row,row_number:3,state:'excluded'}],counts:{ready:1,pending:1,excluded:1},result:{}}})
    if(route.request().method()==='POST'){resolved=true;return route.fulfill({json:{state:'accepted'}})}
    return route.fulfill({json:{count:resolved?0:1,results:resolved?[]:[{uuid:'s',version:1,row,matches:[{code:'WC-QA',customer_name:'Khách thử nghiệm',placed_at:'2026-10-01',package:'Combo 2 sách'}]}]}})
  })
  await page.goto('/e2e/fixtures/company-orders-qa.html')
  await pickOption(page, 'Định dạng', 'File đơn hàng công ty')
  await page.locator('input[type=file]').setInputFiles({name:'qa.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('mock fixture')})
  await page.getByRole('button',{name:'Xem trước',exact:true}).click()
  await expect(page.getByRole('cell',{name:/Khách thử nghiệm/})).toBeVisible()
  await page.screenshot({path:'test-results/company-orders-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:'test-results/company-orders-mobile.png',fullPage:true})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.getByRole('button',{name:'Xác nhận nhập',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Đã nhập dữ liệu'})).toBeVisible()
  await page.getByRole('button',{name:'Hàng chờ QA'}).click()
  await expect(page.getByRole('textbox',{name:'Lý do xử lý'})).not.toBeVisible()
  await page.screenshot({path:'test-results/review-compact-mobile.png',fullPage:true})
  await page.setViewportSize({width:1280,height:900})
  await page.screenshot({path:'test-results/review-compact-desktop.png',fullPage:true})
  await page.locator('.company-review-row > summary').click()
  await page.getByText('Đơn liên quan (1)').click()
  await expect(page.getByText(/WC-QA/)).toBeVisible()
  await page.getByRole('textbox',{name:'Lý do xử lý'}).fill('Khách xác nhận mua riêng')
  await page.getByRole('button',{name:'Giữ là đơn riêng'}).click()
  await expect(page.getByText('Không có đơn chờ kiểm tra.')).toBeVisible()
})
