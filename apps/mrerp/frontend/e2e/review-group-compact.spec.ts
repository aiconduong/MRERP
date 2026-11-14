import {test,expect} from '@playwright/test'
test('Group body stays compact: one line per order, one decision row, no overflow',async({page,context})=>{
 const combo='Buy 1 Book "Alfred\'s Adult All-in-One Piano Course" = 799 PHP + 80 PHP Shipping COD'
 const mk=(uuid:string,id:string,t:string,m:any[]=[])=>({uuid,display_id:id,version:1,token:'t',name:'Vigilius M.Santiago',phone:'+639563907267',product:"ALFRED'S ADULT ALL-IN-ONE PIANO COURSE",combo,amount:'799',shipping:'80',currency:'PHP',created_at:t,evidence:{ads:{uuid:'x',code:'DUONGEDU',name:'Trịnh Thị Ánh Dương',ad_id:'120',campaign_id:'456',account_id:'789',campaign_name:'DUONGEDU-VIT-ALFREDS ADULT ALL IN ONE PIANO COURSE-13/11 VID3 2 EDU105'},radio:{uuid:'x',code:'DUONGEDU',name:'Trịnh Thị Ánh Dương'}},matches:m})
 const rows=[mk('r1','53058','2026-11-14 14:35:52',[{uuid:'m',display_id:'53059',name:'Vigilius M.Santiago',phone:'+639563907267',created_at:'2026-11-14 14:36:10',product:'ALFRED',combo:'Buy 1 Book',amount:'799',shipping:'80',currency:'PHP',state:'pending'}]),mk('r2','53059','2026-11-14 14:36:10')]
 await context.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'ceo',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/groups/'))return route.fulfill({json:{count:1,order_count:2,results:[{key:'grp',page_id:'p',page_name:'Piano (DUONG)',date:'2026-11-14',flags:['suspected_duplicate'],employees:[{uuid:'x',code:'DUONGEDU',name:'Trịnh Thị Ánh Dương'}],rows}]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:0,pending_count:2,results:[],can_manage_mapping:false}})
  return route.fulfill({json:{count:0,review_count:2,results:[],version:'1',sales:{}}})
 })
 await page.setViewportSize({width:1440,height:900})
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click()
 await page.getByRole('button',{name:'Nhóm 2 đơn'}).click()
 // The reason comes first: which orders collide and on what.
 await expect(page.getByRole('note')).toContainText('Nghi trùng đơn')
 await expect(page.getByRole('note')).toContainText('2 đơn cùng số +639563907267')
 await expect(page.getByRole('note')).toContainText('trong ngày 14/11/2026')
 await page.getByRole('button',{name:'Đối chiếu'}).first().click()
 await page.locator('.rv-expanded').screenshot({path:'../../../tmp/group-compact/desktop.png'})
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.locator('.rv-expanded').screenshot({path:'../../../tmp/group-compact/mobile.png'})
})
