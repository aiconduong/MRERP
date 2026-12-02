import { test, expect } from '@playwright/test'

test('Product summary keeps 31 days, Ads scope, source links, polling and mobile', async ({ page, context }) => {
  let version = '1', orderQuery = '', requests = 0, failEmployee = false
  const metadataQueries: string[] = []
  const team='00000000-0000-0000-0000-000000000001', employee='00000000-0000-0000-0000-000000000002', product='00000000-0000-0000-0000-000000000003'
  const metrics={count:1,value:'310042',ad_cost:'100000',ratio_applicable:false}
  const rows=[{key:`${team}/${product}`,employee_uuid:product,team_uuid:team,name:'SALADS AND COLD DISHES',employee_code:'',...metrics},{key:`${team}/unknown`,employee_uuid:'unknown',team_uuid:team,name:'Chưa xác định sản phẩm',employee_code:'',count:1,value:'477202',ad_cost:null,ratio_applicable:false}]
  await context.route('**/api/**', async route => {
    const url=new URL(route.request().url()), path=url.pathname
    if(path.endsWith('/reports/products/') && url.searchParams.get('employee') && failEmployee) { failEmployee=false; return route.fulfill({status:503,json:{detail:'QA nguồn tạm lỗi'}}) }
    if(path.endsWith('/auth/session/')) return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
    if(path.endsWith('/crm/context/')) return route.fulfill({json:{role:'ceo',employee_uuid:employee,team_uuid:team,teams:[{uuid:team,code:'EDU',name:'EDU'}],employees:[{uuid:employee,code:'LINHTX',name:'QA Linh',team_uuid:team,job_title:'Nhân sự chạy Ads'},{uuid:'00000000-0000-0000-0000-000000000065',code:'MRE065',name:'QA chưa có mã campaign',team_uuid:team,job_title:'Nhân sự chạy Ads'}]}})
    if(path.endsWith('/reports/products/')) { requests++; if(url.searchParams.get('employee')) await new Promise(r=>setTimeout(r,800)); return route.fulfill({json:{source:'facebook_sheet',metrics,groups:{employee_uuid:rows,employee_date:rows.map(r=>({...r,date:'2026-10-01'})),date:[{key:'2026-10-01',...metrics}]},ads:[{uuid:employee,code:'LINHTX',name:'QA Linh'}],team_metrics:metrics,team_uuid:team,selected_employee:url.searchParams.get('employee')||'',definitions:''}}) }
    if(path.endsWith('/reports/products/sources/')) return route.fulfill({json:{count:1,rows:url.searchParams.get('kind')==='history'?[{date:'2026-10-01',employee_code:'LINHTX',value:'477202',count:1}]:[{date:'2026-10-01',name:'LINHTX-VIT-SALADS-TEST',account_id:'act_qa',spend:'4',currency:'USD',amount:'100000'}]}})
    if(path.endsWith('/freshness/')||path.endsWith('/webcake-version/')||path.endsWith('/webcake/version/')) { metadataQueries.push(url.search); return route.fulfill({json:{version}}) }
    if(path.endsWith('/crm/orders/')) {orderQuery=url.search;return route.fulfill({json:{count:0,results:[],page:1,page_size:50}})}
    return route.fulfill({status:403,json:{detail:'Outside fixture'}})
  })
  await page.goto(`/crm/reports?tab=products&team=${team}&from=2026-10-01&to=2026-10-31`)
  await expect(page.getByRole('link',{name:'Tổng hợp MKT',exact:true})).toBeVisible()
  // Performance lives in ERP. User 01/12/2026: people without a campaign code (ERP code MRExxx) get a tab too.
  await expect(page.getByRole('link',{name:'Xếp hạng & hiệu suất',exact:true})).toHaveCount(0)
  await expect(page.locator('.report-ads-tab')).toHaveText(['LINHTX','MRE065'])
  await expect(page.locator('.ads-ledger thead th')).toHaveCount(34)
  await expect(page.locator('.ads-person-group').last()).toContainText('Chưa xác định sản phẩm')
  let navigations=0;page.on('request', request=>{if(request.isNavigationRequest() && request.resourceType()==='document')navigations++})
  await page.locator('.ads-ledger').evaluate(el=>{el.setAttribute('data-preserved','yes');el.scrollLeft=600})
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true });await page.getByRole('link',{name:'LINHTX',exact:true}).click()
  await expect(page).toHaveURL(new RegExp(`employee=${employee}`))
  await expect(page.locator('.product-report-data')).toHaveAttribute('aria-busy','true')
  await expect(page.locator('.ads-ledger')).toHaveAttribute('data-preserved','yes')
  await expect(page.locator('.report-person-menu > summary')).toHaveText('LINHTX')
  await expect(page.locator('.ads-aggregate')).toContainText('310.042')
  await expect(page.locator('.product-report-data')).toHaveAttribute('aria-busy','false')
  await expect(page.locator('.ads-ledger')).toHaveAttribute('data-preserved','yes')
  expect(await page.locator('.ads-ledger').evaluate(el=>el.scrollLeft)).toBe(600)
  expect(navigations).toBe(0)
  await page.getByRole('link',{name:'Tổng hợp sản phẩm',exact:true}).click()
  await expect(page.getByRole('link',{name:'Tổng hợp sản phẩm',exact:true})).toHaveAttribute('aria-current','page')
  // A slow previous selection must not overwrite the latest tab.
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true });await page.getByRole('link',{name:'LINHTX',exact:true}).click()
  await page.getByRole('link',{name:'Tổng hợp sản phẩm',exact:true}).click()
  await expect(page.locator('.product-report-data')).toHaveAttribute('aria-busy','false')
  await page.waitForTimeout(1000)
  await expect(page.getByRole('link',{name:'Tổng hợp sản phẩm',exact:true})).toHaveAttribute('aria-current','page')
  failEmployee=true
  await page.locator('.report-person-menu').evaluate((d: HTMLDetailsElement) => { d.open = true });await page.getByRole('link',{name:'LINHTX',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('QA nguồn tạm lỗi')
  await expect(page.locator('.ads-ledger')).toHaveAttribute('data-preserved','yes')
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('LINHTX')
  await page.getByRole('button',{name:'Thử lại',exact:true}).click()
  await expect(page.locator('.report-ads-tab[aria-current=page]')).toHaveText('LINHTX')
  await page.getByRole('button',{name:'Căn cứ CPQC SALADS AND COLD DISHES · 01/10',exact:true}).click()
  await expect(page.getByRole('dialog')).toContainText('LINHTX-VIT-SALADS-TEST')
  await page.keyboard.press('Escape')
  const previous=requests;version='2';await expect.poll(()=>requests,{timeout:35000}).toBeGreaterThan(previous)
  expect(metadataQueries.length).toBeGreaterThan(0)
  expect(metadataQueries.every(q=>!new URLSearchParams(q).get('employee'))).toBe(true)
  await page.screenshot({path:'../../../tmp/product-summary-desktop.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.getByRole('button',{name:'Toàn màn hình',exact:true}).click();await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'Toàn màn hình',exact:true})).toBeVisible()
  await page.screenshot({path:'../../../tmp/product-summary-mobile.png',fullPage:true})
  await page.getByRole('link',{name:'Xem đơn SALADS AND COLD DISHES · Tổng kỳ',exact:true}).first().click()
  await expect(page).toHaveURL(new RegExp(`/crm/orders\\?.*report_product=${product}`))
  await expect.poll(()=>orderQuery).toContain(`report_product=${product}`)
  await expect(page.getByText('Số tổng lịch sử', {exact:false})).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/tab=products/)
})
