import {test,expect} from '@playwright/test'
test('history preview, safe import, missing rows and reload',async({page})=>{
 let run:any=null
 const base={uuid:'qa-run',date_from:'2026-11-01',until:'2026-11-10T10:00:00Z',expected:5,scanned:5,processed:0,error_code:'',result_count:5}
 await page.route('**/api/v1/crm/webcake/manage/**',route=>{
  const p=new URL(route.request().url()).pathname
  if(p.endsWith('/history/')){
   if(route.request().method()==='POST'){
    const action=route.request().postDataJSON().action
    run={...base,state:action==='import'?'done':'ready',can_import:action!=='import',
     counts:[{code:action==='import'?'imported':'ready',label:action==='import'?'Đã bổ sung':'Có thể bổ sung',count:2},{code:'existing',label:'Đã có trong CRM',count:1},{code:'sheet_overlap',label:'Trùng ô doanh số Sheet',count:1},{code:'test_page_review',label:'Page TEST/QA: cần xác minh',count:1}],
     results:[{reason:'sheet_overlap',page_name:'Books',display_id:'18',date:'2026-11-05',employee:'Nhân sự EDU'},{reason:'test_page_review',page_name:'TEST',display_id:'19',date:'2026-11-05',employee:'Nhân sự EDU'}]}
    return route.fulfill({json:run})
   }
   return route.fulfill({json:{configured:true,run}})
  }
  if(p.endsWith('/pages/'))return route.fulfill({json:{count:0,results:[]}})
  return route.fulfill({json:{teams:[{uuid:'edu',name:'EDU',code:'EDU',pages:0,unassigned:0,attention:0,can_configure:true,page_search:''}],people:[],configurations:[],api_filters:[]}})
 })
 await page.goto('/e2e/fixtures/webcake-management-qa.html');await page.getByRole('button',{name:'Về danh sách Team'}).click()
 await page.getByRole('button',{name:'Xem page'}).click()
 await page.getByRole('button',{name:'Lấy đơn lịch sử',exact:true}).click()
 await page.getByRole('button',{name:'Kiểm tra tháng này'}).click()
 await expect(page.getByRole('term').filter({hasText:'Trùng ô doanh số Sheet'})).toBeVisible()
 for(const width of [1360,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:`.impeccable/review/webcake-history-ready-${width}.png`,fullPage:true})}
 await page.getByRole('button',{name:'Nhập đơn còn thiếu'}).click()
 await expect(page.getByText('Đã bổ sung',{exact:true})).toBeVisible()
 await expect(page.getByRole('button',{name:'Nhập đơn còn thiếu'})).toHaveCount(0)
 await page.getByText('Cần kiểm tra (2)',{exact:true}).click()
 for(const width of [1360,390]){
  await page.setViewportSize({width,height:900})
  await page.screenshot({path:`.impeccable/review/webcake-history-${width}.png`,fullPage:true})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
 }
 await page.getByRole('button',{name:'Đóng',exact:true}).click()
 await expect(page.getByRole('region',{name:'Lấy đơn lịch sử'})).toHaveCount(0)
 await page.getByRole('button',{name:'Lấy đơn lịch sử',exact:true}).click()
 await expect(page.getByText('Đã bổ sung',{exact:true})).toBeVisible()
})
