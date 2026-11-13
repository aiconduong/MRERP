import {test,expect} from '@playwright/test'

test('Reload sends one employee/day, preserves displayed money and shows known-source progress',async({page})=>{
  const bodies: unknown[]=[]
  let refresh: Record<string,unknown>|null=null
  await page.route('**/api/**',async route=>{
    const request=route.request()
    if(request.url().includes('/cpqc/trace/'))return route.fulfill({json:{can_refresh:true,count:1,page:1,currencies:['USD'],issues:[],calculation:{ad_cost:'262500',cost_complete:false},rows:[{account_id:'qa-account',campaign_id:'qa-campaign',name:'QA campaign',currency:'USD',spend:'10.000000',amount:'262500'}]}})
    if(request.url().includes('/cpqc/refresh/')){
      if(request.method()==='POST'){
        bodies.push(request.postDataJSON())
        refresh={uuid:'qa-run',known_only:true,status:'collecting',published:0,checked:0,expected:2,error:'',retry_at:null}
      }
      return route.fulfill({json:refresh})
    }
    return route.abort()
  })
  await page.goto('/e2e/fixtures/cpqc-known-refresh.html')
  await page.getByRole('button',{name:'Reload CPQC của nhân sự ngày này'}).click()
  expect(bodies).toEqual([{team:'qa-team',employee:'qa-employee',date:'2026-11-09',mode:'known'}])
  await expect(page.getByText('Đã cập nhật 0/2 nguồn đã biết')).toBeVisible()
  await expect(page.locator('strong',{hasText:/262\.500/})).toHaveText(/262\.500\s*₫/)
  await expect(page.getByRole('button',{name:'Reload CPQC của nhân sự ngày này'})).toBeDisabled()
  refresh={...refresh!,status:'complete',published:2,checked:2}
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(page.getByText('Đã cập nhật 2/2 nguồn đã biết')).toBeVisible()
  await expect(page.getByRole('button',{name:'Reload CPQC của nhân sự ngày này'})).toBeEnabled()
  await page.getByRole('button',{name:'Đóng chi tiết'}).click()
  await expect(page.getByText('Đã đóng',{exact:true})).toBeVisible()
})

test('No known sources reports the error without clearing existing cost',async({page})=>{
  await page.route('**/api/**',async route=>{
    if(route.request().url().includes('/cpqc/trace/'))return route.fulfill({json:{can_refresh:true,count:0,page:1,issues:[],rows:[],calculation:{ad_cost:'262500',cost_complete:false}}})
    if(route.request().url().includes('/cpqc/refresh/'))return route.request().method()==='POST'
      ?route.fulfill({status:409,json:{code:'no_known_sources',detail:'Chưa xác định được nguồn của nhân sự. Lịch nền sẽ tìm nguồn mới.'}})
      :route.fulfill({json:null})
    return route.abort()
  })
  await page.goto('/e2e/fixtures/cpqc-known-refresh.html')
  await page.getByRole('button',{name:'Reload CPQC của nhân sự ngày này'}).click()
  await expect(page.getByRole('alert')).toContainText('Lịch nền sẽ tìm nguồn mới')
  await expect(page.locator('strong',{hasText:/262\.500/})).toHaveText(/262\.500\s*₫/)
})
