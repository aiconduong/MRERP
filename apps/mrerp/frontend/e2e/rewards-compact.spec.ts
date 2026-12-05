import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import fs from 'node:fs'

async function setup(page:Page, role:'staff'|'hr'|'ceo'='staff', crmError=false) {
 const calls:{url:string;method:string;body:any}[]=[]
 const gift={uuid:'gift-1',title:'Sách kỹ năng',description:'Chọn một cuốn sách.',category:'Học tập',cost:20,stock:5,active:true,updated_at:'2026-10-23T00:00:00Z'}
 await page.route('**/api/**',async route=>{
  const req=route.request(), url=new URL(req.url()),path=url.pathname
  calls.push({url:req.url(),method:req.method(),body:req.postData()?req.postDataJSON():null})
  if(path==='/api/v1/auth/session/')return route.fulfill({json:{authenticated:true,employee_uuid:'person-1',employee_code:'DEMO001',display_name:'Nhân sự mẫu',capabilities:['rewards_domain.view_rewards','leave_domain.view_own_leave_request','leave_domain.submit_leave_request',...(role!=='staff'?['rewards_domain.grant_stars_company','rewards_domain.grant_stars_scoped']:[]),...(role==='hr'?['rewards_domain.manage_gift_catalog']:[])]}})
  if(path==='/api/v1/dashboard/')return route.fulfill({status:503,json:{detail:'Dashboard fixture unavailable'}})
  if(path==='/api/v1/rewards/gifts/')return route.fulfill({json:req.method()==='POST'?{...gift,...req.postDataJSON()}:[gift]})
  if(path==='/api/v1/rewards/gifts/gift-1/')return route.fulfill({json:{...gift,...req.postDataJSON()}})
  if(path==='/api/v1/rewards/stars/me/')return route.fulfill({json:{balance:120,held:20,ledger:[]}})
  if(path==='/api/v1/rewards/stars/history/')return route.fulfill({json:{count:110,next:url.searchParams.get('page')==='5'?null:'next',results:[{uuid:'entry-'+url.searchParams.get('page'),reason:'Hoàn thành mục tiêu '+url.searchParams.get('page'),created_at:'2026-10-22T00:00:00Z',entry_type_label:'Cấp sao',actor_name:'HR Demo',amount:10}]}})
  if(path==='/api/v1/rewards/allowances/')return route.fulfill({json:{teams:[{uuid:'team-1',name:'Team mẫu'}],allowances:[]}})
  if(path==='/api/v1/rewards/audience-options/')return route.fulfill({json:[]})
  if(path==='/api/v1/rewards/ranking-snapshot/')return route.fulfill({json:{data:null,revision:0,updated_at:null,pending:false,stale:false}})
  if(path==='/api/v1/rewards/redemptions/')return route.fulfill({json:{results:[{uuid:'r-1',employee:'person-1',employee_name:'Nhân sự mẫu',gift_title:'Quà của tôi',cost:20,status:'pending',status_label:'Chờ duyệt',created_at:'2026-10-22T00:00:00Z',note:''},{uuid:'r-2',employee:'person-2',employee_name:'Người khác',gift_title:'Quà của người khác',cost:20,status:'pending',status_label:'Chờ duyệt',created_at:'2026-10-22T00:00:00Z',note:''}],next:null}})
  if(path==='/api/v1/crm/rewards-leaderboard/')return route.fulfill(crmError?{status:503,json:{detail:'CRM tạm thời không kết nối được.'}}:{json:{results:[{employee_uuid:'person-1',employee_code:'DEMO001',display_name:'Nhân sự mẫu',rank:1,sales:'15000000',ad_cost:'3500000',profit:'11500000',ratio:'23.33',complete:false,teams:[{team_uuid:'t1',team_name:'Team A',sales:'10000000',ad_cost:'2500000'},{team_uuid:'t2',team_name:'Team B',sales:'5000000',ad_cost:'1000000'}]}]}})
  return route.fulfill({status:403,json:{detail:'Ngoài phạm vi fixture.'}})
 })
 await page.goto('/');await page.getByRole('button',{name:'Đánh giá & Đổi thưởng',exact:true}).click()
 await expect(page.getByRole('button',{name:'Xem quà Sách kỹ năng'})).toBeVisible()
 return calls
}

test('Staff: two tabs, paginated history and independent company ranking',async({page})=>{
 const calls=await setup(page)
 const nav=page.getByRole('navigation',{name:'Đánh giá và Đổi thưởng'})
 await expect(nav.getByRole('button')).toHaveCount(2)
 await expect(page.getByRole('button',{name:'Thêm quà',exact:true})).toHaveCount(0)
 // Bảng tin's three-name "Top doanh số" (top=3, ADR-0135) is not the full ranking, which waits for its tab.
 expect(calls.some(c=>c.url.includes('rewards-leaderboard')&&!c.url.includes('top=3'))).toBeFalsy()
 await page.getByRole('button',{name:'Lịch sử sao',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Lịch sử sao'})
 await expect(dialog.getByText('Hoàn thành mục tiêu 1')).toBeVisible()
 for(let i=2;i<=5;i++){await dialog.getByRole('button',{name:'Sau',exact:true}).click();await expect(dialog.getByText(`Hoàn thành mục tiêu ${i}`)).toBeVisible()}
 await expect(dialog.getByRole('button',{name:'Sau',exact:true})).toBeDisabled()
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0)
 await expect(page.getByRole('button',{name:'Lịch sử sao',exact:true})).toBeFocused()
 await nav.getByRole('button',{name:'Bảng xếp hạng',exact:true}).click()
 await expect(page.getByRole('cell',{name:'11.500.000',exact:true})).toBeVisible()
 // The compact company ranking (ADR-0047) has no sort control.
 await page.getByLabel('Nguồn',{exact:true}).selectOption('facebook_sheet')
 await expect.poll(()=>calls.some(c=>c.url.includes('report_source=facebook_sheet'))).toBeTruthy()
 fs.mkdirSync('.impeccable/review',{recursive:true})
 for(const width of [1440,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/rewards-ranking-${width}.png`,fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()}
})

test('HR: catalog write includes version, own requests and management in dialogs',async({page})=>{
 const calls=await setup(page,'hr')
 await page.getByRole('button',{name:'Thêm quà',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Quản lý quà'})
 await dialog.getByRole('button',{name:'Sửa quà',exact:true}).click()
 await dialog.getByLabel('Tên quà',{exact:true}).fill('Sách mới')
 await dialog.getByRole('button',{name:'Lưu quà',exact:true}).click()
 await expect.poll(()=>calls.filter(c=>c.method==='PATCH').length).toBe(1)
 expect(calls.find(c=>c.method==='PATCH')?.body).toMatchObject({title:'Sách mới',updated_at:'2026-10-23T00:00:00Z'})
 for(const width of [1440,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/rewards-manage-${width}.png`,fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()}
 await dialog.getByRole('button',{name:'Đóng',exact:true}).click()
 await page.getByRole('button',{name:'Đổi thưởng của tôi',exact:true}).click()
 const mine=page.getByRole('dialog',{name:'Đổi thưởng của tôi'})
 await expect(mine.getByText('Quà của tôi · 20 sao')).toBeVisible()
 await expect(mine.getByText('Quà của người khác · 20 sao')).toHaveCount(0)
 await page.keyboard.press('Escape')
 await page.getByText('Quản lý',{exact:true}).click()
 await page.getByRole('button',{name:'Hạn mức Team',exact:true}).click()
 await expect(page.getByRole('dialog',{name:'Hạn mức Team'})).toBeVisible()
})

test('CEO has grant and redemption tools, no catalog management; CRM failure isolated',async({page})=>{
 await setup(page,'ceo',true)
 await expect(page.getByRole('button',{name:'Thêm quà',exact:true})).toHaveCount(0)
 await page.getByText('Quản lý',{exact:true}).click()
 await expect(page.getByRole('button',{name:'Cấp sao',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Quản lý quà',exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'Bảng xếp hạng',exact:true}).click()
 await expect(page.getByText('CRM tạm thời không kết nối được.')).toBeVisible()
 await page.getByRole('button',{name:'Đổi thưởng',exact:true}).click()
 await expect(page.getByRole('button',{name:'Xem quà Sách kỹ năng'})).toBeVisible()
 await expect(page.getByText('CRM tạm thời không kết nối được.')).toHaveCount(0)
 fs.mkdirSync('.impeccable/review',{recursive:true})
 for(const width of [1440,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/rewards-store-${width}.png`,fullPage:true})}
})

test('Bell polls and opens the exact leave request, including a stale denied target',async({page})=>{
 await page.clock.install()
 let dashboardCalls=0,denied=false
 await setup(page)
 await page.route('**/api/v1/dashboard/',route=>{dashboardCalls++;return route.fulfill({json:{private:{unread_count:1,notifications:[{uuid:'n1',kind:'leave',kind_label:'Xin nghỉ',target_type:'leave',target_uuid:'leave-exact',title:'Đơn xin nghỉ cần duyệt',body:'02/11',is_read:false,created_at:'2026-10-23T00:00:00Z'}]},company:{},team:{}}})})
 await page.route('**/api/v1/leave/requests/leave-exact/',route=>route.fulfill(denied?{status:404,json:{detail:'Không tìm thấy đơn nghỉ trong phạm vi.'}}:{json:{uuid:'leave-exact',requester_code:'DEMO002',requester_name:'Người gửi chính xác',start_date:'2026-11-02',end_date:'2026-11-02',start_period:'am',end_period:'pm',status:'pending',status_label:'Chờ duyệt',reason:'Nghỉ có việc',team_name:'Team A',created_at:'2026-10-23T00:00:00Z',can_review:true}}))
 await page.clock.fastForward(31000)
 await expect.poll(()=>dashboardCalls).toBeGreaterThan(0)
 await expect(page.getByRole('button',{name:'Thông báo, 1 chưa đọc',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Thông báo, 1 chưa đọc',exact:true}).click()
 await page.getByRole('button',{name:/Đơn xin nghỉ cần duyệt/}).click()
 await expect(page.getByRole('dialog',{name:'Đơn xin nghỉ',exact:true})).toContainText('Người gửi chính xác')
 await page.getByRole('dialog',{name:'Đơn xin nghỉ',exact:true}).getByRole('button',{name:'Đóng',exact:true}).click()
 denied=true
 await page.getByRole('button',{name:/^Thông báo/}).click()
 await page.getByRole('button',{name:/Đơn xin nghỉ cần duyệt/}).click()
 await expect(page.getByRole('dialog',{name:'Đơn xin nghỉ',exact:true})).toContainText('Không tìm thấy đơn nghỉ trong phạm vi.')
})
