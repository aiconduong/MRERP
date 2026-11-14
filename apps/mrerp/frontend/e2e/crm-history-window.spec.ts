import {test,expect} from '@playwright/test'
test('Three months and review day sections keep batch controls on desktop and mobile',async({page})=>{
 const row={uuid:'receipt',display_id:'11',version:1,token:'qa',name:'Khách thử',phone:'0900000000',product:'Sách thử',amount:'799',shipping:'0',currency:'PHP',evidence:{ads:{uuid:'a',code:'ADS_A'},radio:{uuid:'b',code:'ADS_B'}},matches:[]}
 await page.route('**/api/v1/crm/webcake/review/groups/**',r=>r.fulfill({json:{count:2,order_count:2,day_totals:{'2026-11-14':{orders:1,groups:1},'2026-11-13':{orders:1,groups:1}},results:[
 {key:'new',page_id:'p',page_name:'Page với tên rất dài để kiểm tra khả năng xuống dòng trên màn hình nhỏ',date:'2026-11-14',flags:['ads_mismatch'],employees:[],rows:[row]},
 {key:'old',page_id:'p',page_name:'Page hôm trước',date:'2026-11-13',flags:['suspected_duplicate'],employees:[],rows:[{...row,uuid:'second'}]}
 ]}}))
 await page.goto('/e2e/fixtures/history-window-qa.html')
 await expect(page.locator('.wrg-day h3')).toHaveText(['14/11/2026','13/11/2026'])
 await page.getByRole('button',{name:'Kỳ báo cáo: 2026-11'}).click()
 for(const month of [9,10,11])await expect(page.getByRole('button',{name:`Tháng ${month} năm 2026`,exact:true})).toBeEnabled()
 for(const month of [1,8,12])await expect(page.getByRole('button',{name:`Tháng ${month} năm 2026`,exact:true})).toBeDisabled()
 await expect(page.getByRole('button',{name:'Năm trước'})).toBeDisabled()
 await page.getByRole('button',{name:'Tháng 10 năm 2026',exact:true}).click()
 await page.getByRole('button',{name:'Kiểm tra nhóm'}).first().click()
 await expect(page.getByRole('button',{name:'Xác nhận 1 đơn'})).toBeDisabled()
 await page.screenshot({path:'test-results/history-review-desktop.png',fullPage:true})
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'test-results/history-review-mobile.png',fullPage:true})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await expect(page.getByRole('heading',{name:'14/11/2026'})).toBeVisible()
})
