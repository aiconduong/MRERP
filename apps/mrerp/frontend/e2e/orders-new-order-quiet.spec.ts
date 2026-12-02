import {test,expect} from '@playwright/test'

// 28/11/2026 (user video): every new Webcake order wiped the orders table ("Đang tải đơn hàng…") and redrew it.
// A new order now refreshes the data under the table: the table, its scroll and the open filters stay.
test('A new order refreshes the orders table without blanking it',async({page})=>{
 let version='1',slow=false
 const row=(uuid:string,name:string)=>({uuid,version:1,code:'WC-'+uuid,date:'2026-11-28',team_name:'EDU',employee_name:'Nhân sự QA',customer_name:name,customer_address:'Manila',marketing:{campaign_name:'Campaign QA',landing_url:'https://example.test/book'},source:'Webcake',delivery:'Chưa có dữ liệu giao hàng',value:null,lines:[]})
 const rows=Array.from({length:40},(_,i)=>row(String(i+1),'Khách '+(i+1)))
 await page.route('**/api/v1/crm/**',async route=>{
  const p=new URL(route.request().url()).pathname
  if(p.endsWith('/context/'))return route.fulfill({json:{role:'ceo',teams:[{uuid:'t',code:'EDU',name:'EDU'}],employees:[]}})
  if(p.endsWith('/webcake/version/'))return route.fulfill({json:{version}})
  if(p.endsWith('/webcake/review/groups/'))return route.fulfill({json:{results:[],count:0,order_count:0}})
  if(p.endsWith('/webcake/review/'))return route.fulfill({json:{count:0,pending_count:0,results:[],can_manage_mapping:false}})
  if(p.endsWith('/review/'))return route.fulfill({json:{count:0,results:[]}})
  if(p.endsWith('/imports/'))return route.fulfill({json:{results:[]}})
  if(slow)await new Promise(r=>setTimeout(r,1500))
  return route.fulfill({json:{count:rows.length,review_count:0,results:rows,groups:{},sales:{}}})
 })
 await page.goto('/e2e/fixtures/order-toolbar-qa.html')
 const table=page.getByRole('region',{name:'Danh sách đơn hàng'})
 await expect(table).toContainText('Khách 40')
 await table.evaluate(e=>{const s=e.querySelector('.table-wrap')??e;(s as HTMLElement).scrollTop=400})
 const scrolled=await table.evaluate(e=>((e.querySelector('.table-wrap')??e) as HTMLElement).scrollTop)

 // A new order arrives: version changes, the next list read is slow.
 rows.unshift(row('41','Khách mới'));version='2';slow=true
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 // While the slow read runs, check at once (no auto-wait): the table is still there, no loading placeholder.
 for(let k=0;k<6;k++){
  await page.waitForTimeout(200)
  expect(await page.getByText('Đang tải đơn hàng…').count()).toBe(0)
  expect(await table.count()).toBe(1)
  expect(await table.innerText()).toContain('Khách 40')
 }
 await expect(table).toContainText('Khách mới',{timeout:5000})
 await expect(page.getByText('Đang tải đơn hàng…')).toHaveCount(0)
 // Not thrown back to the top: the browser keeps the rows being read in place (the new row is added above them).
 expect(await table.evaluate(e=>((e.querySelector('.table-wrap')??e) as HTMLElement).scrollTop)).toBeGreaterThanOrEqual(scrolled)
})
