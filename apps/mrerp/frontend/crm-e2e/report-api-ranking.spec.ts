import { test, expect } from '@playwright/test'
for (const source of ['sheet','facebook_sheet']) test(`${source}: period ranking and CPQC sorting without Meta requests`, async ({page,context}) => {
  await page.clock.install()
  let updated=false, reads=0
  const posts:string[]=[]
  const people=[{uuid:'a',code:'A',name:'Person A',team_uuid:'team'},{uuid:'b',code:'B',name:'Person B',team_uuid:'team'}]
  await context.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname
    if(route.request().method()!=='GET') posts.push(path)
    if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
    if(path.endsWith('/crm/context/'))return route.fulfill({json:{employee_uuid:'a',role:'ads',team_uuid:'team',teams:[{uuid:'team',name:'QA'}],employees:people,performance_employees:people}})
    if(path.endsWith('/crm/reports/')) {
      reads++
      const rows=people.map((p,i)=>({key:`team/${p.uuid}`,employee_uuid:p.uuid,team_uuid:'team',name:p.name,employee_code:p.code,value:i?(updated?'2000':'500'):'1000',ad_cost:i?'20':'100',count:1,cost_complete:false,ratio_applicable:false}))
      return route.fulfill({json:{source,metrics:{value:updated?'3000':'1500',ad_cost:'120',count:2,ratio_applicable:false},groups:{employee_uuid:rows,employee_date:rows.map(r=>({...r,date:'2026-10-14'})),date:[{key:'2026-10-14',value:updated?'3000':'1500',ad_cost:'120',count:2,ratio_applicable:false}]},coverage:{complete:false},definitions:''}})
    }
    if(path.endsWith('/collections/'))return route.fulfill({json:{collection:null}})
    return route.fulfill({status:403,json:{detail:'QA only'}})
  })
  await page.goto(`/crm/reports?team=team&from=2026-10-14&to=2026-10-14&report_source=${source}`)
  await expect(page.getByLabel('Nguồn báo cáo').locator('option:checked')).toHaveText(source==='sheet'?'Sheet đã xác nhận':'API trực tiếp')
  await expect(page.locator('.ads-person-name')).toHaveText(['Person A','Person B'])
  await expect(page.locator('.ads-aggregate .ads-metric-ratio .ads-period-total')).toHaveText('8,00%')
  await expect(page.locator('.ads-coverage-note')).toHaveCount(0)
  const before=reads
  await page.getByRole('button',{name:'Mở bộ lọc',exact:true}).click()
  await expect(page.getByLabel('Sắp xếp',{exact:true})).toHaveValue('profit')
  await page.getByLabel('Sắp xếp',{exact:true}).selectOption('ratio')
  await expect(page.locator('.ads-person-name')).toHaveText(['Person B','Person A'])
  await expect(page.locator('.ads-aggregate .ads-metric-ad_cost .ads-period-total')).toHaveText('120')
  await page.getByLabel('Sắp xếp',{exact:true}).selectOption('profit')
  await expect(page.locator('.ads-person-name')).toHaveText(['Person A','Person B'])
  expect(reads).toBe(before)
  if(source==='sheet') {expect(posts).toEqual([]);return}
  updated=true
  await page.clock.fastForward(31000)
  await expect(page.locator('.ads-person-name')).toHaveText(['Person B','Person A'])
  expect(reads).toBeGreaterThanOrEqual(2)
  expect(posts).toEqual([])
})
