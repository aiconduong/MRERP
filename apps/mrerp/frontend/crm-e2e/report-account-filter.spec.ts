import {test,expect} from '@playwright/test'
for(const mobile of [false,true]) test(`API report account filter ${mobile?'mobile':'desktop'}`,async({page,context})=>{
 if(mobile) await page.setViewportSize({width:390,height:844})
 const calls:string[]=[]
 await context.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname,q=url.searchParams
  calls.push(route.request().method()+' '+path)
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{employee_uuid:'a',role:'leader',team_uuid:'team',teams:[{uuid:'team',name:'EDU'},{uuid:'second',name:'Other'}],employees:[{uuid:'a',name:'Person',code:'A',team_uuid:'team'}]}})
  if(path.endsWith('/crm/reports/')){
   const cost=q.get('account')==='account'?'100':'300'
   const row={key:'team/a',employee_uuid:'a',team_uuid:'team',name:'Person',employee_code:'A',ad_cost:cost,value:'1000',count:2}
   return route.fulfill({json:{source:q.get('report_source'),selected_account:q.get('account'),accounts:[{uuid:'account',account_id:'act_1',name:'MR - EDU01'}],metrics:row,groups:{employee_uuid:[row],employee_date:[{...row,date:'2026-10-01'}],date:[{...row,key:'2026-10-01'}]},coverage:{complete:false},product_costs:q.get('view')==='product_day'?{rows:[{name:'ITEM',ad_cost:cost,days:[]}],days:[],ad_cost:cost,complete:false,details:[{date:'2026-10-01',product:'ITEM',employee_uuid:'a',employee_code:'A',employee_name:'Person',currency:'USD',rate:'26250',ad_cost:cost,note:null}]}:undefined}})
  }
  if(path.endsWith('/cpqc/trace/')){expect(q.get('account')).toBe('account');return route.fulfill({json:{calculation:{ad_cost:'100',cost_complete:false,policy_uuid:'policy'},count:0,page:1,issues:[],rows:[]}})}
  if(path.endsWith('/collections/'))return route.fulfill({json:{collection:null}})
  return route.fulfill({status:403,json:{detail:'QA'}})
 })
 await page.goto('/crm/reports?team=team&from=2026-10-01&to=2026-10-01&report_source=facebook_sheet')
 const field=page.getByRole('combobox',{name:'Tên TK chạy',exact:true})
 await expect(page.locator('.ads-aggregate .ads-metric-ad_cost .ads-period-total')).toHaveText('300')
 await field.selectOption('account')
 await expect(page.locator('.ads-aggregate .ads-metric-ad_cost .ads-period-total')).toHaveText('100')
 await expect(page.locator('.ads-aggregate .ads-metric-value .ads-period-total')).toHaveText('1.000')
 await page.getByRole('button',{name:'Căn cứ CPQC Person',exact:false}).click()
 await expect(page.getByRole('dialog')).toContainText('100')
 await page.getByRole('button',{name:'Đóng chi tiết',exact:true}).click()
 await page.getByRole('combobox',{name:'Xem theo',exact:true}).selectOption('product_day')
 await expect(field).toHaveValue('account')
 await expect(page.locator('.product-period-total')).toContainText('100')
 await page.reload()
 await expect(field).toHaveValue('account')
 await expect(page.locator('.product-period-total')).toContainText('100')
 await field.selectOption('')
 await expect(page.locator('.product-period-total')).toContainText('300')
 await field.selectOption('account')
 await page.getByRole('combobox',{name:'Team',exact:true}).selectOption('second')
 await expect(field).toHaveValue('')
 await page.getByRole('combobox',{name:'Nguồn báo cáo',exact:true}).selectOption('sheet')
 expect(new URL(page.url()).searchParams.has('account')).toBe(false)
 expect(calls.filter(c=>!c.startsWith('GET'))).toEqual([])
})
