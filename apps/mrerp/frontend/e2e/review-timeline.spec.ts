import {test,expect} from '@playwright/test'

// Webcake sends naive local (+07) and UTC strings; the queue must read both as
// one clock. Orders are grouped by reason, newest day then newest time first inside.
test('Review grouped by reason: newest first inside a reason, bulk re-check sends each order once',async({page,context})=>{
 const base={state:'pending',version:1,employee_name:'QA Ads',name:'Khách',phone:'0900000001',product:'QA BOOK',history:[],normalized:{amount:'699',shipping:'80',currency:'PHP'},reason:'ads_identity_unverified'}
 const receipts=[
  {...base,uuid:'a',display_id:'A1',date:'2026-11-13',source_created_at:'2026-11-13 09:00:00'},
  {...base,uuid:'b',display_id:'B2',date:'2026-11-14',source_created_at:'2026-11-14T01:30:00Z'},   // 08:30 VN
  {...base,uuid:'c',display_id:'C3',date:'2026-11-14',source_created_at:'2026-11-14 10:15:00'},    // 10:15 VN
  {...base,uuid:'d',display_id:'D4',date:'2026-11-14',source_created_at:'2026-11-14T02:00:00.000Z',reason:'book_selection_missing'}, // 09:00 VN
  {...base,uuid:'e',display_id:'E5',date:'2026-11-14',source_created_at:'2026-11-14 07:00:00',reason:'suspected_duplicate'},
 ]
 const row={uuid:'g1',display_id:'G9',version:1,token:'t',name:'Khách nhóm',phone:'0900000002',product:'QA BOOK',amount:'799',shipping:'80',currency:'PHP',created_at:'2026-11-14 09:30:00',evidence:{ads:{uuid:'x',code:'AAA',name:'A'},radio:{uuid:'y',code:'BBB',name:'B'}},matches:[]}
 const posted:{uuid:string;body:any}[]=[]
 await context.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(req.method()==='POST'){const m=path.match(/webcake\/review\/([^/]+)\/$/);posted.push({uuid:m?.[1]||'',body:req.postDataJSON()});return route.fulfill({json:{state:'pending'}})}
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'ceo',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/groups/'))return route.fulfill({json:{count:1,order_count:1,results:[{key:'grp',page_id:'p',page_name:'Page QA',date:'2026-11-14',flags:['ads_mismatch'],employees:[],rows:[row]}]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:5,pending_count:6,results:receipts,can_manage_mapping:false}})
  if(path.endsWith('/company-orders/review/'))return route.fulfill({json:{count:0,results:[]}})
  return route.fulfill({json:{count:0,review_count:6,results:[],version:'1',sales:{}}})
 })
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click()
 const review=page.getByRole('region',{name:'Đơn cần kiểm tra'})
 // One block per reason, the largest first; newest order first inside a reason.
 const identity=review.getByRole('region',{name:'Chưa xác định được người chạy quảng cáo'})
 await expect(review.locator('.rr-title h3').first()).toHaveText('Chưa xác định được người chạy quảng cáo')
 await expect(identity.locator('.rr-count')).toHaveText('3 đơn')
 await expect(identity.locator('.rv-time time')).toHaveText(['10:15','08:30','09:00'])
 await expect(identity.locator('.rv-time b')).toHaveText(['14/11','14/11','13/11'])
 await expect(review.locator('.rr-title h3')).toHaveCount(4)
 await expect(page.getByRole('button',{name:/Cần kiểm tra/})).toContainText('6')
 // Groups and duplicates need their own decision, so they are not bulk-selectable.
 await expect(review.getByRole('checkbox',{name:'Chọn đơn #E5'})).toHaveCount(0)
 // One item open at a time across groups and single orders.
 await review.getByRole('button',{name:'Nhóm 1 đơn'}).click()
 await expect(review.getByRole('button',{name:'Xác nhận 1 đơn'})).toBeVisible()
 await review.getByRole('button',{name:'#C3',exact:true}).click()
 await expect(review.getByRole('button',{name:'Xác nhận 1 đơn'})).toHaveCount(0)
 await review.getByRole('button',{name:'#C3',exact:true}).click()
 // A reason block folds away and comes back.
 const books=review.getByRole('region',{name:'Chưa đọc được gói sách khách chọn'})
 await books.getByRole('button',{name:/Chưa đọc được gói sách khách chọn/}).click()
 await expect(review.getByRole('button',{name:'#D4',exact:true})).toHaveCount(0)
 await books.getByRole('button',{name:/Chưa đọc được gói sách khách chọn/}).click()
 await expect(review.getByRole('button',{name:'#D4',exact:true})).toBeVisible()
 // Bulk: "Kiểm tra lại cả nhóm" selects the whole reason, drop one, re-check.
 await identity.getByRole('button',{name:'Kiểm tra lại cả nhóm'}).click()
 await expect(identity.getByRole('checkbox',{name:'Chọn các đơn: Chưa xác định được người chạy quảng cáo'})).toBeChecked()
 await review.getByRole('checkbox',{name:'Chọn đơn #B2'}).uncheck()
 const bulk=page.getByRole('region',{name:'Xử lý đơn đã chọn'})
 await expect(bulk).toContainText('Đã chọn 2 đơn')
 await page.screenshot({path:'../../../tmp/review-timeline/desktop.png',fullPage:true})
 await bulk.getByRole('button',{name:'Kiểm tra lại 2 đơn'}).click()
 await expect(review.getByRole('status').filter({hasText:'Đã gửi kiểm tra lại 2 đơn'})).toBeVisible()
 expect(posted.map(p=>p.uuid).sort()).toEqual(['a','c'])
 expect(posted.every(p=>p.body.action==='retry'&&p.body.reason==='Đã gắn mã Ads cho nhân sự'&&p.body.version===1)).toBe(true)
 await identity.getByRole('checkbox',{name:'Chọn các đơn: Chưa xác định được người chạy quảng cáo'}).check()
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.screenshot({path:'../../../tmp/review-timeline/mobile.png',fullPage:true})
})
