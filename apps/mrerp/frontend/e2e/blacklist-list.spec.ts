import { test, expect } from '@playwright/test'

test('Blacklist shows blocked numbers, clear actions and keeps version checks', async ({page,context}) => {
 let version=3
 const rows=[{phone:'639000000001',blocked:true,reason:'Initial import from approved sdt column A, 2026-11-04'},{phone:'0900000002',blocked:true,reason:'QA xác nhận chặn'},{phone:'0900000003',blocked:false,reason:'QA bỏ chặn'}]
 await context.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'ceo',employee_uuid:'qa',team_uuid:null,teams:[{uuid:'edu',code:'EDU',name:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/blacklist/')){
   if(route.request().method()==='POST'){
    const body=route.request().postDataJSON()
    if(body.action==='preview')return route.fulfill({json:{version,valid:body.numbers[0]==='abc'?0:1,duplicates:0,existing:0,invalid_rows:body.numbers[0]==='abc'?[1]:[]}})
    expect(body.version).toBe(version);expect(body.reason).toBe(body.blocked?'Thêm vào blacklist từ Quản lý đơn hàng':'Bỏ chặn từ Quản lý đơn hàng')
    const row=rows.find(r=>r.phone===body.numbers[0])
    if(row)row.blocked=body.blocked
    else rows.push({phone:body.numbers[0],blocked:body.blocked,reason:body.reason})
    version++
    return route.fulfill({json:{version,updated:1}})
   }
   const filtered=rows.filter(r=>r.blocked===(url.searchParams.get('state')==='blocked')&&r.phone.includes(url.searchParams.get('search')||''))
   return route.fulfill({json:{version,count:filtered.length,results:filtered}})
  }
  return route.fulfill({json:{count:0,results:[],version:'1'}})
 })
 await page.goto('/crm/orders?trace=orders&from=2026-11-11&to=2026-11-11')
 await expect(page.getByRole('link',{name:/Về Thống kê|Thống kê đơn hàng/})).toHaveCount(0)
 await page.getByLabel('Thao tác khác').click()
 await page.getByRole('button',{name:'Blacklist',exact:true}).click()
 await expect(page.getByText('2 số đang chặn')).toBeVisible()
 await expect(page.getByText(/Phiên bản 3|Initial import/)).toHaveCount(0)
 await expect(page.locator('.phone-blacklist table')).toHaveCount(0)
 await expect(page.getByText(/Danh sách chặn ban đầu|QA xác nhận chặn|Lý do/)).toHaveCount(0)
 await expect(page.getByText('0900000003',{exact:true})).toHaveCount(0)
 await page.screenshot({path:'../../../tmp/blacklist-list-desktop.png'})
 await page.setViewportSize({width:390,height:844})
 await expect(page.locator('.blacklist-phone').first()).toHaveCSS('white-space','nowrap')
 await page.screenshot({path:'../../../tmp/blacklist-list-mobile.png'})
 await page.getByRole('button',{name:'Bỏ chặn 639000000001',exact:true}).click()
 await page.getByRole('button',{name:'Xác nhận',exact:true}).click()
 await expect(page.getByText('1 số đang chặn')).toBeVisible()
 await page.getByRole('combobox',{name:'Trạng thái blacklist'}).selectOption('unblocked')
 await expect(page.getByText('2 số đã bỏ chặn')).toBeVisible()
 await page.getByRole('searchbox',{name:'Tìm SĐT trong blacklist'}).fill('639000000001')
 await expect(page.getByText('1 số đã bỏ chặn')).toBeVisible()
 await page.getByRole('searchbox',{name:'Tìm SĐT trong blacklist'}).fill('notfound')
 await expect(page.getByText('Không tìm thấy số này.')).toBeVisible()
 await page.getByRole('searchbox',{name:'Tìm SĐT trong blacklist'}).fill('')
 await page.getByRole('combobox',{name:'Trạng thái blacklist'}).selectOption('blocked')
 await page.getByRole('button',{name:'Thêm số',exact:true}).click()
 await page.getByLabel('Số điện thoại',{exact:true}).fill('abc')
 await page.getByRole('button',{name:'Kiểm tra',exact:true}).click()
 await expect(page.getByRole('button',{name:'Thêm vào blacklist',exact:true})).toBeDisabled()
 await page.getByLabel('Số điện thoại',{exact:true}).fill('0900000004')
 await page.getByRole('button',{name:'Kiểm tra',exact:true}).click()
 await page.getByRole('button',{name:'Thêm vào blacklist',exact:true}).click()
 await expect(page.getByText('2 số đang chặn')).toBeVisible()
 await expect(page.getByText('0900000004',{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Bỏ chặn 0900000004',exact:true}).click()
 await page.getByRole('button',{name:'Hủy',exact:true}).click()
 await expect(page.getByText('2 số đang chặn')).toBeVisible()
})
