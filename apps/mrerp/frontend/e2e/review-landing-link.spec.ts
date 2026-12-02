import {test,expect} from '@playwright/test'

// User 01/12/2026: "tại sao phần cần kiểm tra không giống phần đã ghi nhận là có link nguồn của webcake hoặc ladipage
// nơi khách hàng đã đặt mua". An opened order shows the page the customer ordered on, clickable.
const LINK='https://www.hdglab1137.online/Usb-Sketchup?utm_source=TRUNGHM-VIT-SKETCHUP&fbclid=IwZXh0bgNhZW0'
test('Cần kiểm tra: an opened order and an order of a group link to the page the customer ordered on',async({page,context})=>{
 const receipt={state:'pending',version:1,uuid:'u1',display_id:'59633',reason:'ads_lookup_invalid_data',reason_label:'Tài khoản quảng cáo chưa cấp quyền',
  assignable:false,name:'Khách',phone:'0900000001',product:'SKETCHUP LIBRARY USB',history:[],normalized:{amount:'1699',shipping:'0',currency:'PHP'},
  date:'2026-12-01',source_created_at:'2026-12-01 05:09:13',page_name:'Usb Sketchup Library',ads_code:'TRUNGHM',click:'fbclid IwZXh0…W0',link:LINK}
 const row={uuid:'r1',display_id:'59640',version:1,token:'t',name:'Khách 2',phone:'0900000002',product:'SKETCHUP',amount:'1699',shipping:'0',currency:'PHP',
  created_at:'2026-12-01 06:00:00',evidence:{radio_code:'TRUNGHM'},matches:[],link:'https://pinoybookhub5.store/USB-90?utm_source=DIEPEDU'}
 await context.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'leader',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/groups/'))return route.fulfill({json:{count:1,order_count:1,results:[{key:'g',page_id:'p',page_name:'USB 90',date:'2026-12-01',flags:['ads_mismatch'],employees:[],rows:[row]}]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:1,pending_count:1,results:[receipt],can_manage_mapping:false}})
  if(path.endsWith('/company-orders/review/'))return route.fulfill({json:{count:0,results:[]}})
  return route.fulfill({json:{count:0,review_count:2,results:[],version:'1',sales:{}}})
 })
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click()
 const review=page.getByRole('region',{name:'Đơn cần kiểm tra'})
 await review.getByRole('button',{name:'#59633',exact:true}).click()
 const link=review.locator('.rd a.rd-link')
 await expect(link).toHaveAttribute('href',LINK)
 await expect(link).toHaveText(LINK.replace('https://www.',''))
 await expect(link).toHaveAttribute('target','_blank')
 await expect(review.locator('.rd')).toContainText('Trang đặt')
 await page.getByRole('button',{name:'Nhóm 1 đơn'}).click()
 await page.getByRole('button',{name:'Đối chiếu'}).first().click()
 await expect(page.locator('.wrg-link a.rd-link')).toHaveAttribute('href','https://pinoybookhub5.store/USB-90?utm_source=DIEPEDU')
})
