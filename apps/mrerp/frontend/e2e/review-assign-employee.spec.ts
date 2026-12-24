import {test,expect} from '@playwright/test'
import { pickOption } from './helpers/dropdown'

// ADR-0085: an order whose Ads could not be identified is recorded for the employee the reviewer picks.
test('Review: choose the employee of an unidentified-Ads order, history shows automatic drops',async({page,context})=>{
 const base={state:'pending',version:3,employee_name:'',name:'Khách',phone:'0900000001',product:'QA BOOK',history:[],normalized:{amount:'699',shipping:'80',currency:'PHP'},date:'2026-11-17',source_created_at:'2026-11-17 09:00:00'}
 const receipts=[
  {...base,uuid:'u1',display_id:'U1',reason:'ads_lookup_invalid_data',reason_label:'Tài khoản quảng cáo chưa cấp quyền',assignable:true,suggested_employee_uuid:'e2',employees:[{uuid:'e1',name:'Nguyễn A'},{uuid:'e2',name:'Trần B'}]},
  {...base,uuid:'u2',display_id:'U2',reason:'ads_lookup_network',source_created_at:'2026-11-17 08:00:00',assignable:false},
 ]
 const posted:any[]=[]
 await context.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(req.method()==='POST'){posted.push({path,body:req.postDataJSON()});return route.fulfill({json:{received:true,state:'pending',version:4}})}
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'leader',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/groups/'))return route.fulfill({json:{count:0,order_count:0,results:[]}})
  if(path.endsWith('/webcake/review/history/'))return route.fulfill({json:{results:[{uuid:'x',display_id:'X9',created_at:'2026-11-17T03:00:00Z',actor_uuid:'a',reason:'Tự loại: trùng đơn',after:{decision:'auto_exclude',reason_code:'duplicate_auto_excluded',auto:true}}]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:2,pending_count:2,results:receipts,can_manage_mapping:false}})
  if(path.endsWith('/company-orders/review/'))return route.fulfill({json:{count:0,results:[]}})
  return route.fulfill({json:{count:0,review_count:2,results:[],version:'1',sales:{}}})
 })
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click()
 const review=page.getByRole('region',{name:'Đơn cần kiểm tra'})
 // A temporary Facebook error offers only a re-check.
 await review.getByRole('button',{name:'#U2',exact:true}).click()
 await expect(review.getByLabel('Ghi nhận cho')).toHaveCount(0)
 await expect(review.getByRole('button',{name:'Ghi nhận đơn'})).toHaveCount(0)
 await review.getByRole('button',{name:'#U1',exact:true}).click()
 const who=review.getByRole('combobox',{name:'Ghi nhận cho'})
 await expect(who).toHaveText('Trần B (gợi ý)')  // the form's Ads code owner is suggested
 const record=review.getByRole('button',{name:'Ghi nhận đơn'})
 await expect(record).toBeDisabled()  // a reason is still required
 await pickOption(page, who, 'Nguyễn A')
 await review.getByLabel('Lý do xử lý').fill('Đã hỏi người chạy quảng cáo')
 await page.screenshot({path:'../../../tmp/review-assign/desktop.png',fullPage:true})
 await record.click()
 await expect(review.getByRole('status').filter({hasText:'#U1: đã ghi nhận cho Nguyễn A'})).toBeVisible()
 expect(posted).toEqual([{path:'/api/v1/crm/webcake/review/u1/',body:{version:3,action:'assign_employee',reason:'Đã hỏi người chạy quảng cáo',employee_uuid:'e1'}}])
 // Checked orders are a tab of the orders bar; automatic drops are listed there.
 await page.getByRole('button',{name:'Đã kiểm tra',exact:true}).click()
 const done=page.getByRole('region',{name:'Đơn đã kiểm tra'})
 await expect(done.getByRole('row',{name:/#X9/})).toContainText('Tự loại')
 await expect(done.getByRole('row',{name:/#X9/})).toContainText('Tự loại: trùng đơn')
})
