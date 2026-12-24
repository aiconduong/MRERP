import { test, expect, type BrowserContext } from '@playwright/test'
const people=['Nguyễn Minh Anh','Trần Ngọc Lan','Lê Quốc Bảo','Phạm Thu Hà','Hoàng Gia Huy','Đỗ Thanh Tâm','Nguyễn Hải Yến','Bùi Đức Minh','Ngô Phương Linh','Đặng Tuấn Kiệt'].map((name,i)=>({uuid:`person-${i}`,code:`QA${i+1}`,name,team_uuid:'team-1',job_title:'Nhân sự chạy Ads'}))
const rows=people.map((p,i)=>({key:p.uuid,name:p.name,employee_code:p.code,count:1,value:'100000',ad_cost:i===0?null:'20000'}))
const sample={metrics:{count:10,value:'1000000',ad_cost:'230000'},groups:{employee_date:rows.map(r=>({...r,date:'2026-10-01'})),employee_uuid:[...rows,{key:'unassigned',name:'Đơn chưa phân công / Chi phí chung Team',count:0,value:'0',ad_cost:'50000'}],team_uuid:[{key:'team-1',count:10,value:'1000000',ad_cost:'230000'}],date:[{key:'2026-10-01',count:10,value:'1000000',ad_cost:'230000'}]},definitions:'Dữ liệu giả QA: đơn theo ngày tạo, chi phí theo ngày phát sinh.'}
async function fixture(context:BrowserContext,role='ceo',failure=false){
 const calls:string[]=[]
 await context.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),path=url.pathname
  if(path.endsWith('/auth/session/'))return route.fulfill({json:{authenticated:true,username:'qa',display_name:'Nguyễn Minh Anh',capabilities:[],product_entitlements:[]}})
  if(path.endsWith('/crm/context/'))return route.fulfill({json:{employee_uuid:'person-0',role,team_uuid:'team-1',teams:[{uuid:'team-1',code:'QA-T1',name:'Team Ánh Dương'}],employees:people}})
  if(path.endsWith('/crm/reports/')){calls.push(url.search);if(failure){return route.fulfill({status:503,json:{detail:'Tạm thời không tải được báo cáo QA.'}})}return route.fulfill({json:url.searchParams.get('source')==='NO-MATCH'?{...sample,metrics:{count:0,value:'0',ad_cost:null},groups:{employee_date:rows.map(r=>({...r,date:'2026-10-01'})),employee_uuid:[],team_uuid:[],date:[]}}:sample})}
  if(path.endsWith('/crm/performance/'))return route.fulfill({json:{results:[],computed_totals:{},definitions:'QA'}})
  if(path.endsWith('/crm/orders/'))return route.fulfill({json:{results:[],count:0}})
  return route.fulfill({status:403,json:{detail:'Not in QA fixture'}})
 });return Object.assign(calls,{recover:()=>{failure=false}})
}
// Reports now always use the direct API source and need a Team (CEO default is the EDU code).
const reportRoute='/crm/reports?tab=sales&team=team-1&view=employee_uuid&from=2026-10-01&to=2026-10-09'
test('Sales filters, full totals across pages and URL history',async({page,context})=>{
 const calls=await fixture(context);await page.goto(reportRoute);await expect(page.locator('.crm-sales-total')).toContainText('23,00%');await expect(page.locator('.crm-sales-ledger tbody tr').nth(1)).toContainText('0,00%')
 const n=calls.length;await page.getByLabel('Từ ngày',{exact:true}).fill('2026-10-02');await expect(page).toHaveURL(/from=2026-10-01/);expect(calls.length).toBe(n)
 await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await expect(page).toHaveURL(/from=2026-10-02/);await expect(page.locator('.crm-sales-total')).toBeVisible();await page.goBack();await expect(page.getByLabel('Từ ngày',{exact:true})).toHaveValue('2026-10-01');await page.goForward();await page.reload();await expect(page.getByLabel('Từ ngày',{exact:true})).toHaveValue('2026-10-02')
 const pick = async (label: string, option: string) => { await page.getByRole('combobox', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click() }
 await pick('Dòng mỗi trang', '5');await page.getByRole('button',{name:'Sau',exact:true}).click();await expect(page.locator('.crm-sales-total')).toContainText('1.000.000');await expect(page.locator('.crm-sales-pagination')).toContainText('6–10')
 await pick('Tổng hợp theo', 'Team');await expect(page.locator('.crm-sales-ledger')).toContainText('Team Ánh Dương');await pick('Tổng hợp theo', 'Ngày');await expect(page.locator('.crm-sales-ledger')).toContainText('1/10/2026');await pick('Tổng hợp theo', 'Nhân sự')
 await page.getByRole('button',{name:'Nguyễn Minh Anh',exact:true}).click();await expect(page).toHaveURL(/\/crm\/orders\?.*employee=person-0/)
})
test('Error retry, presets, empty and performance tab',async({page,context})=>{
 const calls=await fixture(context,'ceo',true);await page.clock.setFixedTime(new Date('2026-10-09T12:00:00+07:00'));await page.goto(reportRoute);await expect(page.getByRole('alert')).toContainText('Tạm thời');calls.recover();await page.getByRole('button',{name:'Thử lại',exact:true}).click();await expect(page.locator('.crm-sales-total')).toContainText('23,00%')
 await page.getByRole('button',{name:'Tháng trước',exact:true}).click();await expect(page.getByLabel('Từ ngày',{exact:true})).toHaveValue('2026-09-01');await expect(page.getByLabel('Đến ngày',{exact:true})).toHaveValue('2026-09-30')
 // The Sheet-era 'Nguồn dữ liệu' order filter was removed with the direct API source.
 await page.getByRole('button',{name:'Xóa lọc',exact:true}).click();await expect(page.getByRole('heading',{name:'Chọn Team để xem báo cáo'})).toBeVisible();await expect(page.getByRole('link',{name:'Xếp hạng & hiệu suất',exact:true})).toHaveCount(0)
})
test('Ads peer aggregate has no peer-order action or contact fields',async({page,context})=>{
 await fixture(context,'ads');await page.goto(reportRoute);await expect(page.locator('.crm-sales-ledger')).toContainText('Trần Ngọc Lan');await expect(page.getByRole('button',{name:'Trần Ngọc Lan',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Nguyễn Minh Anh',exact:true})).toBeVisible();await expect(page.locator('.crm-sales-ledger')).not.toContainText('Điện thoại')
})
test('Responsive captures and keyboard filter focus',async({page,context})=>{
 await fixture(context);await page.setViewportSize({width:1440,height:1000});await page.goto(reportRoute);await expect(page.locator('.crm-sales-total')).toBeVisible()
 const shot=async(name:string)=>page.screenshot({path:`../../../.impeccable/review/crm-report-daily-1009/${name}.png`,fullPage:true})
 await shot('desktop');await page.setViewportSize({width:1024,height:768});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await shot('tablet')
 await page.setViewportSize({width:390,height:844});await page.reload();await expect(page.getByRole('button',{name:'Mở bộ lọc',exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await shot('mobile')
 await page.getByRole('button',{name:'Mở bộ lọc',exact:true}).click();await expect(page.locator('#crm-sales-filter-title')).toBeFocused();await shot('mobile-filters');await page.getByRole('button',{name:'Thu gọn bộ lọc',exact:true}).click();await expect(page.getByRole('button',{name:'Mở bộ lọc',exact:true})).toBeFocused()
 await page.setViewportSize({width:1440,height:1000});await page.reload();await page.evaluate(()=>document.documentElement.dataset.theme='dark');await shot('dark')
})

test('Expanded ledger moves up and fullscreen preserves data, focus and Escape',async({page,context})=>{
 await fixture(context);await page.setViewportSize({width:1440,height:1000});await page.goto(reportRoute);await expect(page.locator('.crm-sales-total')).toBeVisible()
 const box=await page.locator('.crm-sales-ledger').boundingBox();expect(box!.y).toBeLessThan(310);expect(box!.width).toBeGreaterThan(990);expect(box!.height).toBeGreaterThan(700)
 await page.getByRole('combobox',{name:'Dòng mỗi trang',exact:true}).click();await page.getByRole('option',{name:'5',exact:true}).click();await page.getByRole('button',{name:'Sau',exact:true}).click()
 const open=page.getByRole('button',{name:'Toàn màn hình',exact:true});await open.click();const modal=page.getByRole('dialog',{name:'Kết quả bán hàng'});await expect(modal).toBeVisible();await expect(page.getByRole('button',{name:'Thoát toàn màn hình',exact:true})).toBeFocused();await expect(modal).toContainText('6–10');await expect(modal.locator('.crm-sales-total')).toContainText('23,00%')
 const full=await modal.boundingBox();expect(full!.x).toBe(0);expect(full!.y).toBe(0);expect(full!.width).toBe(1440);expect(full!.height).toBe(1000)
 await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/fullscreen.png',fullPage:false})
 await page.keyboard.press('Escape');await expect(modal).toHaveCount(0);await expect(open).toBeFocused();await expect(page.locator('.crm-sales-pagination')).toContainText('6–10');expect(await page.evaluate(()=>document.body.style.overflow)).not.toBe('hidden')
 await open.click();await page.getByRole('button',{name:'Thoát toàn màn hình',exact:true}).click();await expect(open).toBeFocused()
 await page.setViewportSize({width:390,height:844});await open.click();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/fullscreen-mobile.png',fullPage:false});await page.keyboard.press('Escape')
})

test('Display-only 60-person sample has paging, scrolling and correct totals without imports',async({page,context})=>{
 const calls=await fixture(context);await page.setViewportSize({width:1440,height:1000});await page.goto(reportRoute);await expect(page.locator('.crm-sales-total')).toContainText('23,00%')
 await expect(page.getByText('Cách tính & nguồn số liệu',{exact:true})).toHaveCount(0);await expect(page.getByText('Giao hàng & các chỉ số bổ sung',{exact:true})).toHaveCount(0)
 const n=calls.length;await page.getByRole('button',{name:'Xem số liệu mẫu',exact:true}).click();await expect(page.getByRole('status')).toContainText('Dữ liệu minh họa');await expect(page.locator('.crm-sales-pagination')).toContainText('1–25 trên 60');await expect(page.locator('.crm-sales-total')).toContainText('287.714.000');await expect(page.locator('.crm-sales-total')).toContainText('1.377.000.000');expect(calls.length).toBe(n)
 await page.getByRole('button',{name:'Sau',exact:true}).click();await expect(page.locator('.crm-sales-pagination')).toContainText('26–50 trên 60');await expect(page.locator('.crm-sales-total')).toContainText('1.377.000.000')
 await page.getByRole('combobox',{name:'Dòng mỗi trang',exact:true}).click();await page.getByRole('option',{name:'100',exact:true}).click();await expect(page.locator('.crm-sales-ledger tbody tr')).toHaveCount(61);await expect(page.getByRole('button',{name:'Nguyễn Minh Anh',exact:true})).toHaveCount(0)
 await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/sample-desktop.png',fullPage:true});await page.getByRole('button',{name:'Toàn màn hình',exact:true}).click();await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/sample-fullscreen.png',fullPage:false})
 await page.keyboard.press('Escape');await page.setViewportSize({width:390,height:844});await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/sample-mobile.png',fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.getByRole('button',{name:'Trở về dữ liệu thật',exact:true}).click();await expect(page.locator('.crm-sales-total')).toContainText('23,00%');await expect(page.locator('.crm-sales-pagination')).toContainText('trên 11');await expect(page.locator('.crm-sales-sample-note')).toHaveCount(0);expect(calls.length).toBe(n+1)
})


test('Legacy summary views and employee dropdown remain available beside approved grouped ledger',async({page,context})=>{
 await fixture(context);await page.goto(reportRoute)
 await expect(page.getByRole('textbox',{name:'Tìm nhân sự',exact:true})).toHaveCount(0)
 const person=page.getByRole('combobox',{name:'Nhân sự',exact:true})
 await person.click();const optCount=await page.getByRole('option').count();expect(optCount).toBe(11)
 await page.getByRole('option',{name:'Trần Ngọc Lan · QA2',exact:true}).click();await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await expect(page).toHaveURL(/employee=person-1/)
 const groupBox=page.getByRole('combobox',{name:'Tổng hợp theo',exact:true});await groupBox.click()
 await expect(page.getByRole('option')).toHaveText(['Bảng Ads theo ngày','Nhân sự','Team','Ngày'])
 await page.getByRole('option',{name:'Ngày',exact:true}).click()
 await expect(page.locator('.crm-sales-ledger')).toContainText('1/10/2026')
 await page.getByRole('button',{name:'Xem số liệu mẫu',exact:true}).click();await groupBox.click();await expect(page.getByRole('option')).toHaveText(['Bảng Ads theo ngày','Nhân sự','Team','Ngày']);await page.getByRole('option',{name:'Nhân sự',exact:true}).click()
 await expect(page.locator('.crm-sales-daily')).toHaveCount(0)
 await person.click();await page.getByRole('option',{name:/Trần Minh Anh/}).click();await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await expect(page.locator('.crm-sales-pagination')).toContainText('1–1 trên 1');await expect(page.locator('.crm-sales-ledger')).toContainText('Trần Minh Anh')
})


test('Sample employees have positive sales, orders and spend on every October day',async({page,context})=>{
 await fixture(context);await page.goto(reportRoute);await page.getByRole('button',{name:'Xem số liệu mẫu',exact:true}).click()
 await page.getByLabel('Từ ngày',{exact:true}).fill('2026-10-01');await page.getByLabel('Đến ngày',{exact:true}).fill('2026-10-31')
 await page.getByRole('button',{name:'Áp dụng',exact:true}).click();await page.getByRole('combobox',{name:'Tổng hợp theo',exact:true}).click();await page.getByRole('option',{name:'Ngày',exact:true}).click();await page.getByRole('combobox',{name:'Dòng mỗi trang',exact:true}).click();await page.getByRole('option',{name:'100',exact:true}).click()
 for(const label of [/Nguyễn Minh Anh · QA1/,/MẪU-050/]){
  await page.getByRole('combobox',{name:'Nhân sự',exact:true}).click();await page.getByRole('option',{name:label}).click();await page.getByRole('button',{name:'Áp dụng',exact:true}).click()
  const daily=page.locator('.crm-sales-ledger tbody tr');await expect(daily).toHaveCount(32)
  expect(await daily.evaluateAll(rows=>rows.slice(1).every(row=>Array.from(row.querySelectorAll('td')).slice(1,4).every(cell=>Number(cell.textContent!.replace(/[^0-9]/g,''))>0)))).toBe(true)
 }
})


test('Existing Nguyễn Hải Yến has distinct day and month sample totals, persists on reload',async({page,context})=>{
 const calls=await fixture(context)
 await page.goto('/crm/reports?tab=sales&view=employee_uuid&sample=1&employee=person-6&from=2026-10-01&to=2026-10-01')
 await expect(page.getByRole('combobox',{name:'Nhân sự',exact:true})).toHaveText(/Nguyễn Hải Yến/)
 await expect(page.locator('.crm-sales-ledger')).toContainText('Nguyễn Hải Yến')
 await expect(page.locator('.crm-sales-total')).toContainText('3.600.000')
 const day=await page.locator('.crm-sales-total').innerText()
 await page.getByLabel('Đến ngày',{exact:true}).fill('2026-10-31');await page.getByRole('button',{name:'Áp dụng',exact:true}).click()
 await expect(page).toHaveURL(/sample=1/)
 await expect(page.locator('.crm-sales-total')).toContainText('85.950.000')
 expect(await page.locator('.crm-sales-total').innerText()).not.toBe(day)
 await page.reload();await expect(page.locator('.crm-sales-total')).toContainText('85.950.000')
 await page.getByRole('combobox',{name:'Tổng hợp theo',exact:true}).click();await page.getByRole('option',{name:'Ngày',exact:true}).click();await page.getByRole('combobox',{name:'Dòng mỗi trang',exact:true}).click();await page.getByRole('option',{name:'100',exact:true}).click()
 const values=await page.locator('.crm-sales-ledger tbody tr').evaluateAll(rows=>rows.slice(1).map(row=>Array.from(row.querySelectorAll('td')).slice(1,4).map(cell=>Number(cell.textContent!.replace(/[^0-9]/g,'')))))
 expect(values.length).toBe(31);expect(values.reduce((n,r)=>n+r[1],0)).toBe(85950000)
 expect(calls.length).toBe(0)
 await page.screenshot({path:'../../../.impeccable/review/crm-report-daily-1009/hai-yen-sample-month.png',fullPage:true})
 await page.goBack();await expect(page.getByRole('combobox',{name:'Tổng hợp theo',exact:true})).toHaveText('Nhân sự');await page.goBack();await expect(page.getByLabel('Đến ngày',{exact:true})).toHaveValue('2026-10-01');await expect(page.locator('.crm-sales-total')).toContainText('3.600.000')
})
