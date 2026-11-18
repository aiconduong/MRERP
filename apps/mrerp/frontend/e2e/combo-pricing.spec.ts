import {test,expect} from '@playwright/test'
test('Native combo price, manual edit and partial sales',async({page})=>{
 let saved=false
 const price=()=>({amount:saved?'900.00':'799.00',currency:'PHP',shipping:'80.00',source:saved?'manual':'package_v1',version:saved?3:2})
 const row=()=>({uuid:'o',code:'WC-QA',date:'2026-10-01',version:1,marketing:{campaign_name:'Campaign QA'},customer_name:'Khách QA',company_import:{package:'Combo = 799 PHP + 80 PHP Shipping COD'},pricing:price(),can_edit_price:true,lines:[],delivery:'Chưa có dữ liệu giao hàng'})
 await page.route('**/api/v1/crm/**',async route=>{
 const url=route.request().url()
 if(url.includes('/context/'))return route.fulfill({json:{role:'ceo',teams:[],employees:[]}})
 if(url.includes('/price/')){expect(route.request().postDataJSON()).toEqual({version:2,amount:'900',currency:'PHP',shipping:'80.00',reason:'Khách xác nhận'});saved=true;return route.fulfill({json:row()})}
 if(url.includes('/orders/o/'))return route.fulfill({json:row()})
 const group={key:'e',name:'Nhân sự QA',count:2,priced_count:1,currencies:{PHP:price().amount}}
 return route.fulfill({json:{count:2,results:[row()],sales:{total:[group],employee:[group],employee_day:[{...group,date:'2026-10-01'}]}}})
 })
 await page.goto('/e2e/fixtures/order-toolbar-qa.html')
 await page.getByRole('button',{name:'Campaign QA',exact:true}).click()
 await expect(page.getByLabel('Khách QA').getByText('799 PHP',{exact:true})).toBeVisible()
 await expect(page.getByLabel('Khách QA').getByText('80 PHP',{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Sửa giá',exact:true}).click()
 await page.getByRole('spinbutton',{name:'Tiền hàng',exact:true}).fill('900')
 await page.getByRole('textbox',{name:'Lý do chỉnh giá'}).fill('Khách xác nhận')
 await page.getByRole('button',{name:'Lưu giá',exact:true}).click()
 await expect(page.getByLabel('Khách QA').getByText('900 PHP',{exact:true})).toBeVisible()
 await page.keyboard.press('Escape')
 await page.getByLabel('Thao tác khác').click()
 await page.getByRole('button',{name:'Thống kê số đơn',exact:true}).click()
 // The order list behind also shows 900 PHP; check the statistics panel itself.
 await expect(page.locator('.ow-panel').getByRole('cell',{name:/900 PHP/})).toBeVisible()
 await expect(page.getByText('Tạm tính từ 1/2 đơn').first()).toBeVisible()
 await page.screenshot({path:'test-results/combo-sales-desktop.png',fullPage:true})
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'test-results/combo-sales-mobile.png',fullPage:true})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
