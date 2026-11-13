import {test,expect} from '@playwright/test'

test('Team selection scopes accepted orders, both review sources, export and reload',async({page})=>{
 const queries:string[]=[]
 await page.route('**/api/v1/crm/**',async route=>{
  const u=new URL(route.request().url());queries.push(u.pathname+u.search)
  // TREND is hidden from CRM navigation (team-selection.ts); use a neutral second Team.
  const teams=[{uuid:'edu',code:'EDU',name:'EDU'},{uuid:'beta',code:'BETA',name:'Beta'}]
  if(u.pathname.endsWith('/context/'))return route.fulfill({json:{role:'ceo',team_uuid:'edu',teams,employees:[{uuid:'linh',name:'Linh',code:'LINHTX',team_uuid:'edu'},{uuid:'qa',name:'Nhân sự Beta',code:'QA',team_uuid:'beta'}]}})
  if(u.pathname.includes('/review/'))return route.fulfill({json:{count:0,pending_count:0,can_manage_mapping:true,results:[]}})
  if(u.pathname.endsWith('/version/'))return route.fulfill({json:{version:'1'}})
  const team=u.searchParams.get('team')||'all'
  return route.fulfill({json:{count:team==='edu'?51:team==='beta'?1:52,review_count:0,results:[{uuid:team,code:'QA-'+team,date:'2026-11-09',team_name:team,employee_name:'Nhân sự QA',marketing:{campaign_name:'Campaign '+team,landing_url:'https://example.test/book'},lines:[],pricing:{amount:'699',shipping:'80',currency:'PHP'}}]}})
 })
 await page.goto('/e2e/fixtures/order-toolbar-qa.html?team=edu&employee=linh&from=2026-11-09&to=2026-11-09')
 const picker=page.getByRole('group',{name:'Team đơn hàng'})
 await expect(page.getByRole('button',{name:'Đã ghi nhận 51',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Sau',exact:true}).click()
 await expect.poll(()=>queries.some(q=>q.includes('/orders/?')&&q.includes('page=2'))).toBe(true)
 await picker.getByRole('button',{name:'Beta',exact:true}).click()
 await expect(page.getByRole('button',{name:'Campaign beta',exact:true})).toBeVisible()
 await expect(picker.getByRole('button',{name:'Beta',exact:true})).toHaveAttribute('aria-pressed','true')
 await expect.poll(()=>new URL(page.url()).searchParams.has('employee')).toBe(false)
 await expect.poll(()=>queries.some(q=>q.includes('/orders/?')&&q.includes('team=beta')&&q.includes('employee=')&&q.includes('page=1')&&q.includes('from=2026-11-09'))).toBe(true)
 await page.getByLabel('Thao tác khác').click()
 await expect(page.getByRole('link',{name:'Xuất Excel'})).toHaveAttribute('href',/team=beta/)
 await page.getByLabel('Thao tác khác').click()
 await page.getByRole('button',{name:'Bộ lọc (2)',exact:true}).click()
 await expect(page.getByRole('combobox',{name:'Nhân sự',exact:true}).locator('option')).toHaveText(['Tất cả được xem','Chưa phân công','Nhân sự Beta · QA'])
 await page.getByRole('button',{name:'Xóa lọc',exact:true}).click()
 await expect(picker.getByRole('button',{name:'Beta',exact:true})).toHaveAttribute('aria-pressed','true')
 await page.getByRole('button',{name:'Bộ lọc',exact:true}).click()
 await page.screenshot({path:'test-results/orders-team-desktop.png',fullPage:true})
 await page.getByRole('button',{name:'Cần kiểm tra 0',exact:true}).click()
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/v1/crm/webcake/review/?')&&q.includes('team=beta'))).toBe(true)
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/v1/crm/company-orders/review/?')&&q.includes('team=beta'))).toBe(true)
 await picker.getByRole('button',{name:'EDU',exact:true}).click()
 await expect.poll(()=>queries.some(q=>q.startsWith('/api/v1/crm/webcake/review/?')&&q.includes('team=edu'))).toBe(true)
 await expect(page.getByRole('button',{name:'Cần kiểm tra 0',exact:true})).toBeVisible()
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'test-results/orders-team-mobile.png',fullPage:true})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await picker.getByRole('button',{name:'Tất cả',exact:true}).click()
 await expect.poll(()=>new URL(page.url()).searchParams.get('team')).toBe('')
 // Re-enter the fixture with the saved URL query: explicit All must survive initialization.
 const query=new URL(page.url()).search
 await page.goto('/e2e/fixtures/order-toolbar-qa.html'+query)
 await expect(page.getByRole('button',{name:'Đã ghi nhận 52',exact:true})).toBeVisible()
 await expect(page.getByRole('group',{name:'Team đơn hàng'}).getByRole('button',{name:'Tất cả',exact:true})).toHaveAttribute('aria-pressed','true')
})

test('Single-Team user only sees authorized Team and defaults to it',async({page})=>{
 await page.route('**/api/v1/crm/**',route=>route.fulfill({json:route.request().url().includes('/context/')?{role:'ads',team_uuid:'edu',teams:[{uuid:'edu',code:'EDU',name:'EDU'}],employees:[]}:{count:0,review_count:0,results:[]}}))
 await page.goto('/e2e/fixtures/order-toolbar-qa.html')
 const picker=page.getByRole('group',{name:'Team đơn hàng'})
 await expect(picker.getByRole('button')).toHaveCount(1)
 await expect(picker.getByRole('button',{name:'EDU'})).toHaveAttribute('aria-pressed','true')
 await expect(page.getByRole('button',{name:/Cần kiểm tra/})).toHaveCount(0)
 await expect.poll(()=>new URL(page.url()).searchParams.get('team')).toBe('edu')
})
