import {test,expect} from '@playwright/test'
import { pickOption } from './helpers/dropdown'
test('Grouped review: 100 receipts, exceptions, drafts, both flags and mobile',async({page})=>{
 const people=[{uuid:'a',code:'AAA',name:'Nhân sự A'},{uuid:'b',code:'BBB',name:'Nhân sự B'}]
 const rows=Array.from({length:100},(_,i)=>({uuid:String(i),display_id:String(1000+i),version:1,token:'hash',name:'Khách thử',phone:'0900000000',product:'Sách thử nghiệm',combo:'2 sách',amount:'799',shipping:'80',currency:'PHP',created_at:'2026-11-11T08:00:00+07:00',evidence:{ads:{...people[0],ad_id:String(i%2),campaign_id:'123',campaign_name:'AAA-VIT-Sách thử nghiệm'},radio:people[1]},matches:[]}))
 const groups=[{key:'g',page_id:'p',page_name:'Page thử nghiệm',date:'2026-11-11',flags:['ads_mismatch'],employees:people,rows},
 {key:'both',page_id:'p2',page_name:'Page có cả hai nhãn',date:'2026-11-11',flags:['ads_mismatch','suspected_duplicate'],employees:people,rows:[{...rows[0],uuid:'both',display_id:'2000',matches:[{display_id:'900',name:'Khách thử',phone:'0900000000',product:'Sách thử nghiệm',amount:'799',shipping:'80',currency:'PHP',state:'accepted'}]}]}]
 let sent:any;let completed=false
 await page.route('**/api/v1/crm/webcake/review/**',async r=>{
 const path=new URL(r.request().url()).pathname
 if(path.endsWith('/batch/')){sent=r.request().postDataJSON();completed=true;return r.fulfill({json:{state:sent.action==='exclude'?'excluded':'queued',count:sent.rows.length}})}
 if(path.endsWith('/history/'))return r.fulfill({json:{results:[{uuid:'both',display_id:'2000',created_at:'2026-11-11T08:00:00+07:00',reason:'Khách gửi lại cùng đơn',after:{decision:'exclude'}}]}})
 return r.fulfill({json:{count:completed?0:2,order_count:completed?0:101,results:completed?[]:groups}})
 })
 await page.goto('/e2e/fixtures/webcake-groups-qa.html')
 await page.getByRole('button',{name:'Kiểm tra nhóm'}).first().click()
 await page.getByRole('checkbox',{name:'Chọn đơn 1000',exact:true}).uncheck()
 await expect(page.getByRole('button',{name:'Xác nhận 99 đơn'})).toBeDisabled()
 await pickOption(page, 'Ghi nhận cho', 'BBB · Nhân sự B')
 await page.getByLabel('Ghi chú').fill('Đã đối chiếu')
 await page.screenshot({path:'test-results/webcake-groups-desktop.png',fullPage:true})
 await page.getByRole('button',{name:'Kiểm tra nhóm'}).click()
 await pickOption(page, 'Quyết định', 'Loại trùng')
 await expect(page.getByLabel('Ghi nhận cho')).toHaveCount(0)
 await page.getByRole('button',{name:'Kiểm tra nhóm'}).click()
 await expect(page.getByRole('combobox',{name:'Ghi nhận cho'})).toHaveText('BBB · Nhân sự B')
 await expect(page.getByLabel('Ghi chú')).toHaveValue('Đã đối chiếu')
 await expect(page.getByRole('button',{name:'Xác nhận 99 đơn'})).toBeEnabled()
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'test-results/webcake-groups-mobile.png',fullPage:true})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.getByRole('button',{name:'Xác nhận 99 đơn'}).click()
 await expect(page.getByText('Đã duyệt 99 đơn · đang kiểm tra và ghi nhận.')).toBeVisible()
 expect(sent.rows).toHaveLength(99);expect(sent.employee_uuid).toBe('b');expect(sent.rows.some((r:any)=>r.uuid==='0')).toBe(false)
 await page.getByRole('button',{name:'Lịch sử xử lý'}).click()
 await page.getByRole('searchbox').fill('2000')
 await expect(page.getByRole('cell',{name:'#2000'})).toBeVisible()
})
