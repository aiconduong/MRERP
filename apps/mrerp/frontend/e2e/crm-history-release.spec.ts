import { test, expect } from '@playwright/test'

test('production calendar scope and newest review day first inside a reason', async ({page}) => {
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
  const person={uuid:'qa',code:'QA',name:'QA',team_uuid:'edu'}
  const groups=['2026-11-14','2026-11-13'].map((date,i)=>({key:'g'+i,page_id:'p'+i,page_name:'Page QA '+i,date,flags:['ads_mismatch'],employees:[person],rows:[{uuid:String(i),display_id:String(i),version:1,token:'qa',name:'QA Customer',phone:'0900000000',product:'QA BOOK',amount:'699',shipping:'80',currency:'PHP',evidence:{ads:{...person},radio:{...person,code:'QB'}},matches:[]}]}))
  await page.clock.setFixedTime(new Date('2026-11-14T05:00:00Z'))
  const reviewQueries:URLSearchParams[]=[]
  await page.route('**/api/**',r=>{
    const p=new URL(r.request().url()).pathname
    if(p.includes('/webcake/review/'))reviewQueries.push(new URL(r.request().url()).searchParams)
    if(p.endsWith('/auth/session/'))return r.fulfill({json:{authenticated:true,auth_method:'native',employee_uuid:'qa',display_name:'QA',capabilities:[]}})
    if(p.endsWith('/crm/context/'))return r.fulfill({json:{role:'leader',employee_uuid:'qa',team_read_access:true,teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[person],history_window:{min:'2026-09-01',max:'2026-11-30',current_month:'2026-11',unrestricted:false}}})
    if(p.endsWith('/review/groups/'))return r.fulfill({json:{count:2,order_count:2,results:groups,day_totals:{'2026-11-14':{orders:1,groups:1},'2026-11-13':{orders:1,groups:1}}}})
    if(p.endsWith('/reports/'))return r.fulfill({json:{source:'facebook_sheet',groups:{employee_uuid:[],employee_date:[],date:[]},metrics:{count:0,value:'0',ad_cost:'0'},accounts:[],product_costs:{details:[],rows:[],days:[],ad_cost:'0',complete:true}}})
    return r.fulfill({json:{count:0,pending_count:0,review_count:2,order_count:0,results:[],version:'1',sales:{},state:'scheduled',enabled:false}})
  })
  await page.goto('/crm/orders?from=2026-08-01&to=2026-08-31')
  await page.getByRole('button',{name:/Cần kiểm tra/}).click()
  // No date inputs on the review queue: an out-of-window URL is clamped before any review request.
  await expect.poll(()=>reviewQueries.length).toBeGreaterThan(0)
  expect(reviewQueries.every(q=>!q.get('from')||q.get('from')!>='2026-09-01')).toBe(true)
  expect(reviewQueries.some(q=>q.get('from')==='2026-11-01')).toBe(true)
  // Grouped by reason; inside it the newest order day comes first.
  await expect(page.locator('.rr-title h3')).toHaveText(['Lệch nhân sự Ads'])
  await expect(page.locator('.rr .rv-time b')).toHaveText(['Hôm nay','Hôm qua'])
  await page.getByRole('button',{name:/^Nhóm \d+ đơn$/}).first().click()
  await expect(page.getByRole('button',{name:'Xác nhận 1 đơn'})).toBeDisabled()
  await page.goto('/crm/ads?from=2026-08-01&to=2026-08-31')
  await expect(page.getByLabel('Kỳ báo cáo')).toHaveAttribute('min','2026-09')
  await expect(page.getByLabel('Kỳ báo cáo')).toHaveAttribute('max','2026-11')
  await expect(page.getByLabel('Kỳ báo cáo')).toHaveValue('2026-11')
  await page.goto('/crm/reports?from=2026-08-01&to=2026-08-31')
  await page.getByRole('button',{name:/Kỳ báo cáo:/}).click()
  await expect(page.getByRole('button',{name:'Tháng 8 năm 2026',exact:true})).toBeDisabled()
  await expect(page.getByRole('button',{name:'Tháng 9 năm 2026',exact:true})).toBeEnabled()
  await expect(page.getByRole('button',{name:'Tháng 12 năm 2026',exact:true})).toBeDisabled()
  expect(errors).toEqual([])
})


for (const profile of [{role:'ceo',company_scope:true},{role:'leader',company_scope:true},{role:'viewer',company_scope:true},{role:'accountant',company_scope:false}]) {
 test(`unrestricted history ${profile.role} company=${profile.company_scope}`,async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/api/**',r=>{
   const p=new URL(r.request().url()).pathname
   if(p.endsWith('/auth/session/'))return r.fulfill({json:{authenticated:true,auth_method:'native',employee_uuid:'qa',display_name:'QA',capabilities:[]}})
   if(p.endsWith('/crm/context/'))return r.fulfill({json:{...profile,employee_uuid:'qa',team_read_access:true,teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[],history_window:{min:null,max:null,current_month:'2026-11',unrestricted:true}}})
   if(p.endsWith('/reports/'))return r.fulfill({json:{source:'facebook_sheet',groups:{employee_uuid:[],employee_date:[],date:[]},metrics:{count:0,value:'0',ad_cost:'0'},accounts:[],product_costs:{details:[],rows:[],days:[],ad_cost:'0',complete:true}}})
   return r.fulfill({json:{count:0,results:[],version:'1',sales:{},enabled:false}})
  })
  await page.goto('/crm/reports?from=2026-01-01&to=2026-01-31')
  await page.getByRole('button',{name:'Kỳ báo cáo: 2026-01'}).click()
  for(const month of [1,8,12])await expect(page.getByRole('button',{name:`Tháng ${month} năm 2026`,exact:true})).toBeEnabled()
  await expect(page.getByRole('button',{name:'Năm trước'})).toBeEnabled()
  expect(errors).toEqual([])
 })
}
