import {test,expect} from '@playwright/test'

test('Review states observed conclusions and keeps blocked orders out of accepted totals',async({page,context})=>{
 const fixtures=[
  {uuid:'duplicate',display_id:'1',reason:'suspected_duplicate'},
  {uuid:'missing',display_id:'2',reason:'invalid_customer_phone',reason_label:'Thiếu số điện thoại',reason_detail:'Webcake chưa gửi số điện thoại của khách.'},
  {uuid:'short',display_id:'3',reason:'invalid_customer_phone',reason_label:'Số điện thoại chỉ có 2 chữ số',reason_detail:'Cần kiểm tra số khách đã nhập; chưa thể đối chiếu blacklist hoặc đơn trùng.'},
  {uuid:'blocked',display_id:'4',state:'excluded',reason:'phone_blacklisted'},
  {uuid:'combo',display_id:'5',reason:'book_selection_missing',reason_label:'Chờ đọc lại lựa chọn mua',reason_detail:'Lượt xử lý trước chưa đọc được lựa chọn khách gửi.'},
 ].map(r=>({state:'pending',version:1,employee_name:'QA Ads',name:'QA Customer',phone:'0900000001',source_created_at:'2026-11-11T01:00:00Z',product:'QA BOOK',date:'2026-11-11',history:[],normalized:{amount:'699',shipping:'80',currency:'PHP',combo:'Buy 1 Book = 699 PHP + 80 PHP Shipping'},...r}))
 await context.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname
  expect(route.request().method()).toBe('GET')
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'QA',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{role:'ceo',employee_uuid:'qa',teams:[{uuid:'edu',name:'EDU',code:'EDU'}],employees:[]}})
  if(path.endsWith('/webcake/review/'))return route.fulfill({json:{count:5,pending_count:5,results:fixtures,can_manage_mapping:true}})
  if(path.endsWith('/company-orders/review/'))return route.fulfill({json:{count:1,results:[{uuid:'file1',version:1,row:{row_number:1,product:'QA FILE BOOK'},matches:[]}]}})
  return route.fulfill({json:{count:0,review_count:6,results:[],version:'1',sales:{}}})
 })
 await page.goto('/crm/orders?team=edu')
 await page.getByRole('button',{name:/Cần kiểm tra/}).click();await page.locator('details.wrg-other > summary').click()
 const review=page.getByRole('region',{name:'Đơn cần kiểm tra'})
 await expect(review.locator('tbody tr')).toHaveCount(6)
 await expect(review.locator('.badge').filter({hasText:'Trùng số điện thoại'})).toHaveCount(2)
 await expect(review.getByText('Thiếu số điện thoại',{exact:true})).toBeVisible()
 await expect(review.getByText('Số điện thoại chỉ có 2 chữ số',{exact:true})).toBeVisible()
 await expect(review.locator('.badge').filter({hasText:'Số điện thoại trong blacklist'})).toBeVisible()
 await expect(review.locator('.badge').filter({hasText:'Chờ đọc lại lựa chọn mua'})).toBeVisible()
 await expect(review.getByText(/Nghi trùng|Số điện thoại thiếu hoặc không hợp lệ|Thiếu combo sách/)).toHaveCount(0)
 await page.screenshot({path:'../../../tmp/review-conclusions/review-desktop.png'})
 await review.getByRole('button',{name:'Kiểm tra',exact:true}).first().click()
 await expect(review.getByText(/Đã tìm thấy đơn khác dùng cùng số điện thoại/)).toBeVisible()
 await expect(review.getByRole('button',{name:'Chấp nhận đơn',exact:true})).toBeDisabled()
 await page.setViewportSize({width:390,height:844})
 await page.screenshot({path:'../../../tmp/review-conclusions/review-mobile.png'})
 await page.getByRole('button',{name:/Đã ghi nhận/}).click()
 await expect(page.getByText('Không có đơn phù hợp.',{exact:true})).toBeVisible()
})
