import {test,expect} from '@playwright/test'

test('Review states observed conclusions and keeps blocked orders out of accepted totals',async({page,context})=>{
 const fixtures=[
  {uuid:'duplicate',display_id:'1',reason:'suspected_duplicate'},
  {uuid:'missing',display_id:'2',reason:'invalid_customer_phone',reason_label:'Thiếu số điện thoại',reason_detail:'Webcake chưa gửi số điện thoại của khách.'},
  {uuid:'short',display_id:'3',reason:'invalid_customer_phone',reason_label:'Số điện thoại chỉ có 2 chữ số',reason_detail:'Cần kiểm tra số khách đã nhập; chưa thể đối chiếu blacklist hoặc đơn trùng.'},
  {uuid:'blocked',display_id:'4',state:'excluded',reason:'phone_blacklisted'},
  {uuid:'combo',display_id:'5',reason:'book_selection_missing',reason_label:'Chưa đọc được gói sách khách chọn',reason_detail:'Lượt xử lý trước chưa đọc được lựa chọn khách gửi.'},
  {uuid:'ads-data',display_id:'6',reason:'ads_lookup_invalid_data',reason_detail:'Kiểm tra mã quảng cáo, mã chiến dịch và kết nối Facebook, rồi bấm Kiểm tra lại.'},
  {uuid:'ads-owner',display_id:'7',reason:'ads_identity_unverified',reason_detail:'Cần đối chiếu mã Ads và người phụ trách chiến dịch trước khi kiểm tra lại đơn.'},
  {uuid:'future',display_id:'8',reason:'unknown_internal_reason'},
 ].map(r=>({state:'pending',version:1,employee_name:'QA Ads',name:'QA Customer',phone:'0900000001',source_created_at:'2026-11-11T01:00:00Z',product:'QA BOOK',date:'2026-11-11',history:[],normalized:{amount:'699',shipping:'80',currency:'PHP',combo:'Buy 1 Book = 699 PHP + 80 PHP Shipping'},...r}))
 await context.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  expect(route.request().method()).toBe('GET')
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'ceo',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:8,pending_count:8,results:fixtures,can_manage_mapping:true}})
  if(path.endsWith('/company-orders/review/'))return route.fulfill({json:{count:1,results:[{uuid:'file1',version:1,row:{row_number:1,product:'QA FILE BOOK'},matches:[]}]}})
  return route.fulfill({json:{count:0,review_count:9,results:[],version:'1',sales:{}}})
 })
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click()
 const review=page.getByRole('region',{name:'Đơn cần kiểm tra'})
 await expect(review.locator('tbody tr.rv-row')).toHaveCount(9)
 // One block per reason; a row states its own conclusion when it differs from the block's.
 const heading=(t:string)=>review.locator('.rr-title h3').filter({hasText:t})
 await expect(heading('Trùng số điện thoại')).toHaveCount(1)
 await expect(review.getByRole('region',{name:'Trùng số điện thoại'}).locator('.rr-count')).toHaveText('2 đơn')
 await expect(heading('Chưa đọc được số điện thoại')).toHaveCount(1)
 await expect(review.getByText('Thiếu số điện thoại',{exact:true})).toBeVisible()
 await expect(review.getByText('Số điện thoại chỉ có 2 chữ số',{exact:true})).toBeVisible()
 await expect(heading('Số điện thoại trong blacklist')).toBeVisible()
 await expect(heading('Chưa đọc được gói sách khách chọn')).toBeVisible()
 await expect(review.getByText(/Nghi trùng|Số điện thoại thiếu hoặc không hợp lệ|Thiếu combo sách/)).toHaveCount(0)
 await expect(review.getByText(/ads_lookup_invalid_data|ads_identity_unverified|unknown_internal_reason/)).toHaveCount(0)
 await expect(heading('Tài khoản quảng cáo chưa cấp quyền')).toHaveCount(1)
 await expect(heading('Chưa xác định được người chạy quảng cáo')).toHaveCount(1)
 await expect(heading('Cần kiểm tra dữ liệu đơn')).toHaveCount(1)
 await review.getByRole('button',{name:'#6',exact:true}).click()
 // 26/11/2026: an opened order shows short lines only (Mã / Khách / Form / Nguồn), no explanation paragraph.
 await expect(review.locator('.ur-detail .rd').getByText('Webcake #6',{exact:true})).toBeVisible()
 await expect(review.locator('.ur-detail').getByText(/Kiểm tra mã quảng cáo, mã chiến dịch/)).toHaveCount(0)
 await expect(review.getByRole('button',{name:'Kiểm tra lại',exact:true})).toBeDisabled()
 await page.screenshot({path:'../../../tmp/review-conclusions/review-desktop.png'})
 await review.getByRole('button',{name:'#1',exact:true}).click()
 await expect(review.locator('.ur-detail .rd').getByText('Webcake #1',{exact:true})).toBeVisible()
 await expect(review.getByRole('button',{name:'Chấp nhận đơn',exact:true})).toBeDisabled()
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'../../../tmp/review-conclusions/review-mobile.png'})
 await page.getByRole('button',{name:/Đã ghi nhận/}).click()
 await expect(page.getByText('Không có đơn phù hợp.',{exact:true})).toBeVisible()
})
