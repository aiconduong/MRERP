import { test, expect } from '@playwright/test'

for (const mobile of [false, true]) test(`Cost ledger ${mobile ? 'mobile' : 'desktop'}: filters, provenance, update and persisted source`, async ({page,context}) => {
  if(mobile) await page.setViewportSize({width:390,height:844})
  await page.clock.install()
  let fail=false, reads=0
  const posts:Record<string,unknown>[]=[]
  const person={uuid:'person',code:'NV001',name:'Nhân sự QA',team_uuid:'team'}
  const row={key:'row',date:'2026-10-15',product:'SẢN PHẨM QA',employee_name:'Nhân sự QA',employee_code:'NV001',account_name:'Tài khoản QA',account_id:'act_123',currency:'USD',timezone:'Asia/Shanghai',spend:'10',rate:'26250',cpqc:'262500',campaign_count:2}
  await context.route('**/api/**', async route => {
    const url=new URL(route.request().url()), path=url.pathname
    if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
    if(path.endsWith('/crm/context/'))return route.fulfill({json:{employee_uuid:'leader',role:'leader',team_uuid:'team',teams:[{uuid:'team',name:'QA'}],employees:[person],performance_employees:[person]}})
    if(path.endsWith('/cost-details/')) {
      reads++
      if(fail)return route.fulfill({status:503,json:{detail:'Nguồn tạm lỗi'}})
      if(url.searchParams.has('row'))return route.fulfill({json:{results:[{campaign_id:'123',name:'NV001 - VIT - SẢN PHẨM QA',spend:'10',cpqc:'262500',snapshot:'snapshot',basis:'initial',fetched_at:'2026-10-16T00:00:00Z'}],count:1}})
      return route.fulfill({json:{from:'2026-10-01',to:'2026-10-15',results:[row],count:1,page:1,source_signature:'signature',totals:{spend:{USD:'10'},cpqc:'262500'},coverage:{accounts:2,complete_accounts:1,complete:false},accounts:[{uuid:'account',name:'Tài khoản QA',account_id:'act_123'}],products:['SẢN PHẨM QA']}})
    }
    if(path.endsWith('/collections/')) {
      if(route.request().method()==='POST'){posts.push(route.request().postDataJSON());return route.fulfill({json:{uuid:'batch',status:'collecting',expected:2,fetched:1,published:0}})}
      return route.fulfill({json:{collection:null}})
    }
    if(path.endsWith('/reset-progress/'))return route.fulfill({json:{accounts:[]}})
    return route.fulfill({status:403,json:{detail:'Not designated'}})
  })
  await page.goto('/crm/ads?tab=campaigns&team=team')
  await expect(page.getByLabel('Đến ngày',{exact:true})).toHaveValue('2026-10-15')
  await expect(page.locator('.cost-totals')).toContainText('262.500')
  await expect(page.getByText('Tạm tính · 1/2 tài khoản đủ kỳ')).toBeVisible()
  await expect(page.getByRole('region',{name:'Cập nhật chi phí Facebook'})).toHaveCount(0)
  await page.getByRole('combobox',{name:'Nhân sự',exact:true}).selectOption('person')
  await expect(page.locator('.cost-detail-table tbody tr')).toHaveCount(1)
  await page.getByRole('combobox',{name:'Xem theo',exact:true}).selectOption('account')
  await page.getByRole('combobox',{name:'Tài khoản',exact:true}).selectOption('account')
  await page.getByRole('button',{name:'Bộ lọc',exact:false}).click()
  await expect(page.getByRole('combobox',{name:'Nhân sự',exact:true})).toHaveValue('person')
  await page.getByRole('combobox',{name:'Sản phẩm',exact:true}).selectOption('SẢN PHẨM QA')
  await expect(page.locator('.cost-detail-table tbody tr')).toHaveCount(1)
  await page.getByRole('button',{name:'Xem campaign:',exact:false}).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('NV001 - VIT - SẢN PHẨM QA')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button',{name:'Dữ liệu',exact:true}).click()
  await expect(page.getByRole('button',{name:'Lấy lại nguồn của Team trong kỳ',exact:true})).toHaveCount(1)
  await page.getByRole('button',{name:'Lấy lại nguồn của Team trong kỳ',exact:true}).click()
  expect(posts).toEqual([{team:'team',from:'2026-10-01',to:'2026-10-15',refresh:true}])
  await page.reload()
  await expect(page.getByRole('region',{name:'Cập nhật chi phí Facebook'})).toHaveCount(0)
  await expect(page.locator('.cost-totals')).toContainText('262.500')
  const before=reads;fail=true
  await page.clock.fastForward(31000)
  await expect(page.getByRole('alert')).toContainText('Đang giữ bản đã hiển thị')
  await expect(page.locator('.cost-totals')).toContainText('262.500')
  expect(reads).toBeGreaterThan(before)
  fail=false
  await page.getByRole('button',{name:'Thử lại',exact:true}).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.screenshot({path:`../../../tmp/campaign-cost-${mobile?'mobile':'desktop'}.png`,fullPage:false})
})
