import {test,expect} from '@playwright/test'
import { pickOption } from './helpers/dropdown'

test('Team catalog, shared API reuse, unassigned page allocation and observed API filter',async({page})=>{
 const teams=[{uuid:'edu',name:'EDU',code:'EDU',pages:2,unassigned:1,attention:1,last_order_at:null,can_configure:true,page_search:''},{uuid:'trend',name:'Trend',code:'TR',pages:0,unassigned:0,attention:0,last_order_at:null,can_configure:true,page_search:''}]
 const configs=[{id:'team:qa',name:'CRM - EDU',scope:'team',team_uuid:'edu',version:0,can_manage:true,last_seen_pages:1}]
 const seen={id:'team:qa',name:'CRM - EDU',deleted:false,last_received_at:'2026-11-10T09:00:00Z'}
 const pages=[{page_id:'p1',team_uuid:'edu',employee_uuid:'qa',employee_name:'Linh QA',name:'Page đã nhận',location:'https://example.test/a',state:'active',pending:0,last_received_at:seen.last_received_at,last_order_at:seen.last_received_at,last_api:seen,observed_apis:[seen]},
 {page_id:'p2',team_uuid:'edu',employee_uuid:null as string|null,employee_name:'Chưa phân bổ',name:'Page mới',location:'https://example.test/b',state:'attention',pending:1,last_received_at:null,last_order_at:null,last_api:null,observed_apis:[],
  // 28/11: a Team-key page lists the people whose form Ads code took orders on it.
  order_people:[{uuid:'qa',name:'Linh QA',orders:2,last_order_at:null},{uuid:'minh',name:'Minh QA',orders:1,last_order_at:null}]}]
 const writes:string[]=[]
 await page.route('**/api/v1/crm/webcake/manage/**',async route=>{
  const req=route.request(),u=new URL(req.url())
  // Reading the API detail is a POST but writes nothing.
  if(req.method()==='POST'&&u.pathname.endsWith('/configuration/'))return route.fulfill({json:{...configs[0],endpoint:'https://crm.example/webcake/receive',header:{Authorization:'Bearer qa'},content_type:'application/json',fields:[{source:'phone',target:'phone'}]}})
  if(req.method()==='POST'){
   writes.push(u.pathname);const body=req.postDataJSON()
   if(u.pathname.endsWith('/team-configuration/')){expect(body).toEqual({team_uuid:'edu'});return route.fulfill({json:{id:'team:qa',team_uuid:'edu',created:false}})}
   if(u.pathname.endsWith('/allocate/')){expect(body).toEqual({team_uuid:'edu',page_id:'p2',employee_uuid:'qa'});pages[1].employee_uuid='qa';pages[1].employee_name='Linh QA';return route.fulfill({json:{assigned:true}})}
  }
  if(u.pathname.endsWith('/pages/')){
   expect(u.searchParams.get('team')).toBe('edu');expect(u.searchParams.has('employee')).toBeFalsy()
   const filter=u.searchParams.get('configuration');const results=pages.filter(p=>!filter||filter==='unverified'&&!p.last_api||p.last_api?.id===filter)
   return route.fulfill({json:{count:results.length,results}})
  }
  return route.fulfill({json:{teams,people:[{uuid:'qa',name:'Linh QA',source_code:'LINHTX',team_uuid:'edu'}],configurations:configs,api_filters:[seen],unverified_pages:1}})
 })
 await page.goto('/e2e/fixtures/webcake-management-qa.html');await page.getByRole('button',{name:/^Tất cả Team/}).click()
 await expect(page.getByRole('cell',{name:'Trend',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Gắn page mới',exact:true}).click()
 await expect(page.getByRole('combobox',{name:'Team',exact:true})).toHaveText('EDU')
 await expect(page.getByLabel('Nhân sự',{exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'Đóng',exact:true}).click()
 await page.getByRole('button',{name:'Cấu hình API',exact:true}).click()
 await page.getByRole('button',{name:'Thêm cấu hình',exact:true}).click()
 await page.getByRole('button',{name:'Dùng cấu hình hiện có',exact:true}).click()
 // ADR-0090 follow-up (19/11): the Team's API opens loaded, with the steps to attach a page; no Team/API picker.
 await expect(page.getByRole('region',{name:'Thông tin API'})).toContainText('API URL')
 await expect(page.getByText('Gắn page trên Webcake')).toBeVisible()
 await expect(page.getByLabel('API đang có')).toHaveCount(0)
 await page.getByRole('button',{name:'Đóng',exact:true}).click()
 await page.getByRole('button',{name:'Team',exact:true}).click()
 await page.getByRole('row').filter({hasText:'EDU'}).getByRole('button',{name:'Xem page'}).click()
 await expect(page.getByRole('button',{name:'Phân bổ',exact:true})).toHaveCount(0)
 // Team view: two buttons. "Kiểm tra page" asks only for the page URL; the Team is the one selected.
 const webcake=page.getByRole('region',{name:'Webcake',exact:true})
 await expect(webcake.getByRole('button',{name:'Thêm API'})).toHaveCount(0)
 await expect(webcake.getByRole('button',{name:'Gắn page mới'})).toHaveCount(0)
 await webcake.getByRole('button',{name:'Kiểm tra page',exact:true}).click()
 await expect(page.getByLabel('URL page')).toBeVisible()
 await expect(page.getByLabel('Team',{exact:true})).toHaveCount(0)
 await page.getByRole('button',{name:'Đóng',exact:true}).click()
 for(const width of [1360,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/webcake-teams-${width}.png`,fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()}
 await pickOption(page, 'API lần gửi gần nhất', seen.name)
 await expect(page.getByText('Page mới',{exact:true})).toBeHidden()
 await pickOption(page, 'API lần gửi gần nhất', 'Chưa xác minh')
 // No "Phân bổ": the page sorts itself under each person with orders on it, with their counts.
 const tree=page.locator('table.wc-tree')
 await expect(tree.locator('.wc-person-row')).toHaveText([/Linh QA · 1 page/,/Minh QA · 1 page/])
 await expect(tree.getByRole('cell',{name:'Linh QA · 2 đơn Minh QA · 1 đơn'}).first()).toBeVisible()
 expect(writes).toHaveLength(1)
})

test('read-only Team has pages but no configuration creation or allocation',async({page})=>{
 await page.route('**/api/v1/crm/webcake/manage/**',route=>route.fulfill({json:new URL(route.request().url()).pathname.includes('/pages')?{count:0,results:[]}:{teams:[{uuid:'edu',name:'EDU',code:'EDU',pages:0,unassigned:0,attention:0,can_configure:false,page_search:''}],people:[],configurations:[],api_filters:[],unverified_pages:0}}))
 await page.goto('/e2e/fixtures/webcake-management-qa.html');const back=page.getByRole('button',{name:/^Tất cả Team/});await expect(back.or(page.getByRole('cell',{name:'EDU',exact:true}))).toBeVisible();if(await back.isVisible())await back.click()
 await expect(page.getByRole('cell',{name:'EDU',exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Gắn page mới'})).toHaveCount(0)
 await page.getByRole('button',{name:'Cấu hình API',exact:true}).click()
 await expect(page.getByRole('button',{name:'Thêm cấu hình'})).toHaveCount(0)
})
