import {test,expect} from '@playwright/test'
import type {BrowserContext} from '@playwright/test'

async function identity(context:BrowserContext,authenticated=true,assetcontrol=false){
 const session={authenticated:true,username:'crm.fixture',display_name:'Leader minh họa',employee_code:'DEMO-LDR',capabilities:[],product_entitlements:assetcontrol?['assetcontrol']:[]}
 await context.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{employee_uuid:'crm.fixture',role:'leader',team_uuid:'team-qa',teams:[{uuid:'team-qa',code:'QA',name:'Team QA'}],employees:[]}})
  if(path.endsWith('/crm/reports/'))return route.fulfill({json:{metrics:{count:1,value:'100000'},groups:{team_uuid:[],date:[]},definitions:'Dữ liệu fixture UI'}})
  if(path.includes('/crm/orders/')){const row={uuid:'fixture-order',code:'QA-001',date:'2026-10-01',version:1,value:'100000',source:'POS',lines:[{code:'1',product:'Sản phẩm giả',quantity:'1',unit_price:'100000'}]};return route.fulfill({json:path.endsWith('/fixture-order/')?row:{count:route.request().url().includes('nonexistent')?0:1,results:route.request().url().includes('nonexistent')?[]:[row]}})}
  if(path.endsWith('/crm/costs/')||path.endsWith('/crm/settlements/'))return route.fulfill({json:{count:0,results:[]}})
  if(path.endsWith('/auth/session/'))return route.fulfill({json:authenticated?session:{authenticated:false}})
  if(path.endsWith('/auth/login/')){authenticated=true;return route.fulfill({json:session})}
  if(path.endsWith('/auth/logout/')){authenticated=false;return route.fulfill({status:204})}
  return route.fulfill({status:403,json:{detail:'Not provided by this UI fixture'}})
 })
}
test('ERP shortcut opens independent CRM, preserving entitlement and route history',async({page,context})=>{
 await identity(context,true,true);await page.goto('/')
 // User 02/12/2026: products sit in the switcher at the top of the ERP menu.
 await page.getByRole('button',{name:/Chuyển sản phẩm/}).click()
 await expect(page.getByRole('navigation',{name:'Hệ sinh thái MR ECOM'}).getByRole('link',{name:'Tài sản (mở tab mới)'})).toBeVisible()
 // User 26/12/2026: the same products also sit in one row under the logo.
 await expect(page.getByRole('navigation',{name:'Sản phẩm MR ECOM'}).getByRole('link')).toHaveText(['ERP','CRM','Tài sản'])
 const popup=context.waitForEvent('page');await page.getByRole('link',{name:'CRM (mở tab mới)',exact:true}).click();const crm=await popup
 await expect(crm).toHaveURL(/\/crm\/orders(\?|$)/);await expect(page).not.toHaveURL(/\/crm/)
 expect(await crm.evaluate(()=>window.opener===null)).toBe(true)
 await expect(crm.locator('.ps')).toHaveCount(0);await expect(crm.locator('#crm-sidebar')).toContainText('Quản lý đơn hàng');await expect(crm.getByText(/^1 đơn khách gửi( · Theo bộ lọc hiện tại)?$/)).toBeVisible()
 await crm.getByRole('link',{name:'Báo cáo chi phí',exact:true}).click();await expect(crm.getByRole('region',{name:'Kết quả bán hàng'})).toBeVisible()
 await crm.reload();await expect(crm.getByRole('region',{name:'Kết quả bán hàng'})).toBeVisible();await crm.goBack();await expect(crm).toHaveURL(/\/crm\/orders(\?|$)/);await crm.goForward();await expect(crm).toHaveURL(/\/crm\/reports(\?|$)/)
 await crm.getByRole('navigation',{name:'Sản phẩm MR ECOM'}).getByRole('link',{name:'ERP'}).click();await expect(crm.locator('.ps')).toBeVisible()
})
test('direct CRM requires login, retains requested route, theme and logout',async({page,context})=>{
 await identity(context,false);await page.goto('/crm/reports');await expect(page.getByRole('button',{name:'Đăng nhập MRERP'})).toBeVisible();await expect(page.locator('.crm-app')).toHaveCount(0)
 await page.getByLabel('Tài khoản',{exact:true}).fill('crm.fixture');await page.getByLabel('Mật khẩu',{exact:true}).fill('fixture-only');await page.getByRole('button',{name:'Đăng nhập MRERP'}).click();/* the report may add its default filters to the URL */await expect(page).toHaveURL(/\/crm\/reports(\?|$)/)
 await page.getByRole('button',{name:'Cài đặt',exact:true}).click();await page.locator('.theme-toggle').first().click();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await page.locator('.theme-toggle').first().click();await page.keyboard.press('Escape');await page.getByRole('button',{name:/^Tài khoản của/}).click();await page.getByRole('menuitem',{name:'Đăng xuất'}).click();await expect(page.locator('.crm-app')).toHaveCount(0);await expect(page.getByRole('button',{name:'Đăng nhập MRERP'})).toBeVisible()
})
test('orders detail, empty state and mobile keyboard work',async({page,context})=>{
 await identity(context);await page.goto('/crm/orders');await page.getByRole('button',{name:'Chưa có tên campaign',exact:true}).click();await expect(page.locator('.detail')).toContainText('Sản phẩm giả');await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'Chưa có tên campaign',exact:true})).toBeFocused()
 // Orders workspace: search box "Tìm đơn hàng"; clearing it is the reset.
 await page.getByLabel('Tìm đơn hàng',{exact:true}).fill('nonexistent');await expect(page.locator('.empty')).toHaveText('Không có đơn phù hợp.');await page.getByLabel('Tìm đơn hàng',{exact:true}).fill('');await expect(page.getByRole('button',{name:'Chưa có tên campaign',exact:true})).toBeVisible()
 for(const [slug,title] of [['ads','Quảng cáo'],['accounting','Đối soát COD']]){await page.goto(`/crm/${slug}`);await expect(page.getByRole('heading',{name:title,exact:true}).first()).toBeVisible()}
 await page.goto('/crm/unknown');await expect(page.getByRole('heading',{name:'Không tìm thấy trang CRM'})).toBeVisible()
 await page.goto('/crm/orders');await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.getByRole('button',{name:'Chưa có tên campaign',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.keyboard.press('Tab');await expect(page.getByRole('button',{name:'Đóng',exact:true})).toBeFocused();await page.keyboard.press('Escape');await expect(page.locator('.detail')).toHaveCount(0)
})
test('CRM menu collapses on every screen and the choice survives navigation and reload',async({page,context})=>{
 await identity(context);await page.goto('/crm/orders')
 // Dreams shell (local branch): collapsing folds the menu to an icon rail, so the labels hide, not the menu.
 const label=page.locator('#crm-sidebar').getByText('Quản lý đơn hàng',{exact:true})
 await expect(label).toBeVisible()
 await page.getByRole('button',{name:'Thu gọn menu CRM',exact:true}).click()
 await expect(label).toBeHidden()
 await page.reload();await expect(page.locator('.crm-app')).toBeVisible();await expect(label).toBeHidden()
 await page.getByRole('button',{name:'Mở rộng menu CRM'}).click()
 await expect(label).toBeVisible()
 await page.getByRole('link',{name:'Đối soát COD',exact:true}).click()
 await page.getByRole('button',{name:'Thu gọn menu CRM',exact:true}).click();await expect(label).toBeHidden()
})
