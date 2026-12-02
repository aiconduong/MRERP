import { expect, test, type Page } from '@playwright/test';

const members = ['Nguyễn Minh Anh', 'Trần Quốc Bảo'].map((display_name, i) => ({uuid:`member-${i}`, display_name, employee_code:`DEMO00${i+1}`, team_name:'Team Alpha'}));
function initialReview() {
  return {uuid:'review-1', employee:members[0].uuid, employee_name:members[0].display_name, employee_code:'DEMO001', team_name:'Team Alpha', leader_name:'Leader Alpha', month:'2026-10', status:'draft', status_label:'Bản nháp', total_score:null as string|null, leader_comment:'Hoàn thành mục tiêu.', employee_feedback:'', version:1, can_edit:true, can_reopen:false, can_acknowledge:false, revisions:[], kpis:[{title:'Sản lượng nội dung',weight:'40',completion:'90' as string|null,description:'Theo kế hoạch tháng.',comment:''},{title:'Chất lượng',weight:'35',completion:'80' as string|null,description:'',comment:''},{title:'Tiến độ',weight:'25',completion:'100' as string|null,description:'',comment:''}]};
}
async function fixture(page:Page, role:'leader'|'hr'|'staff'='leader', stale=false) {
  let review=initialReview();
  if(role!=='leader') review={...review,status:'finalized',status_label:'Đã chốt',total_score:'89.00',can_edit:false,can_reopen:role==='hr',can_acknowledge:role==='staff'};
  const writes:Array<{url:string;body:Record<string,unknown>}> = [];
  await page.route('**/api/**',async route=>{
    const req=route.request(), url=new URL(req.url()).pathname;
    if(req.method()!=='GET')writes.push({url,body:req.postDataJSON()});
    if(url==='/api/v1/auth/session/')return route.fulfill({json:{authenticated:true,username:role,display_name:'Demo',employee_uuid:role==='staff'?members[0].uuid:'leader-demo',employee_code:'DEMO',capabilities:role==='leader'?['performance_domain.manage_team_reviews']:role==='hr'?['performance_domain.view_company_reviews']:['performance_domain.view_own_reviews']}});
    if(url.endsWith('/options/')||url.endsWith('/audience-options/'))return route.fulfill({json:members});
    if(url.endsWith('/context/'))return route.fulfill({json:[]});
    if(url.endsWith('/kpi-source/'))return route.fulfill({json:{month:'2026-09',kpis:initialReview().kpis.map(k=>({...k,completion:null,comment:''}))}});
    if(url.endsWith('/finalize/')){review={...review,status:'finalized',status_label:'Đã chốt',can_edit:false,total_score:'89.00',version:review.version+1};return route.fulfill({json:review})}
    if(url.endsWith('/acknowledge/')){review={...review,status:'acknowledged',status_label:'Đã xác nhận',employee_feedback:req.postDataJSON().employee_feedback,can_acknowledge:false,version:review.version+1};return route.fulfill({json:review})}
    if(url.endsWith('/reopen/')){review={...review,status:'draft',status_label:'Bản nháp',can_reopen:false,version:review.version+1};return route.fulfill({json:review})}
    if(req.method()==='PATCH'){
      if(stale)return route.fulfill({status:409,json:{detail:'Phiếu đã thay đổi. Tải lại trước khi lưu.'}});
      expect(req.postDataJSON().version).toBe(review.version);review={...review,...req.postDataJSON(),version:review.version+1};return route.fulfill({json:review});
    }
    if(url==='/api/v1/performance/reviews/'){
      if(req.method()==='POST'){review={...initialReview(),employee:members[1].uuid,employee_name:members[1].display_name,employee_code:members[1].employee_code};return route.fulfill({json:review})}
      return route.fulfill({json:{results:[review],next:null,count:1}});
    }
    return route.fulfill({status:403,json:{detail:'No fixture'}});
  });
  await page.goto('/');await page.getByRole('button',{name:'Đánh giá & Đổi thưởng',exact:true}).click();await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click();await page.getByRole('button',{name:'Phiếu đánh giá',exact:true}).click();await page.getByLabel('Tháng đánh giá',{exact:true}).fill('2026-10');
  return {writes};
}

test('C: tab, sửa KPI, lưu/chốt, bỏ thay đổi và mobile',async({page})=>{
  const {writes}=await fixture(page);await page.getByRole('button',{name:'Đánh giá Nguyễn Minh Anh',exact:true}).click();
  await expect(page.locator('.performance-scoreline')).toContainText('89');
  await page.getByRole('tab',{name:'KPI',exact:true}).focus();await page.keyboard.press('ArrowRight');await expect(page.getByRole('tab',{name:'Thưởng / Phạt'})).toBeFocused();
  await expect(page.getByText('Chưa cấu hình',{exact:true})).toHaveCount(2);expect(writes).toHaveLength(0);
  await page.getByRole('tab',{name:'KPI',exact:true}).click();await page.getByRole('button',{name:'Sửa',exact:true}).click();
  await page.getByLabel('Hoàn thành KPI 1',{exact:true}).fill('101');await expect(page.getByRole('button',{name:'Chốt đánh giá',exact:true})).toBeDisabled();await page.getByLabel('Hoàn thành KPI 1',{exact:true}).fill('90');
  await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByLabel('Nhận xét tổng kết').fill('');await expect(page.getByRole('button',{name:'Chốt đánh giá',exact:true})).toBeDisabled();await page.getByLabel('Nhận xét tổng kết').fill('Nhận xét mới.');
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Đóng phiếu đánh giá'}).click();await expect(page.locator('.performance-panel')).toBeVisible();
  await page.getByRole('button',{name:'Lưu nháp đánh giá',exact:true}).click();await expect.poll(()=>writes.length).toBe(1);expect(writes[0].body.leader_comment).toBe('Nhận xét mới.');
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.getByRole('button',{name:'Chốt đánh giá',exact:true}).click();await expect(page.locator('.performance-identity')).toContainText('Đã chốt');await expect(page.getByRole('button',{name:'Sửa',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Đóng phiếu đánh giá'}).click();await expect(page.locator('.performance-directory')).toBeVisible();
});

test('C: tạo mới và sao chép chỉ ghi khi lưu',async({page})=>{
  const {writes}=await fixture(page);await page.getByRole('button',{name:'Đánh giá Trần Quốc Bảo',exact:true}).click();expect(writes).toHaveLength(0);
  await page.getByRole('button',{name:'Sao chép tháng trước'}).click();await expect(page.getByLabel('Tên KPI 1',{exact:true})).toHaveValue('Sản lượng nội dung');await expect(page.getByLabel('Hoàn thành KPI 1',{exact:true})).toHaveValue('');expect(writes).toHaveLength(0);
  await page.getByRole('button',{name:'Lưu nháp đánh giá',exact:true}).click();await expect.poll(()=>writes.length).toBe(2);expect(writes[0].body.employee_uuid).toBe(members[1].uuid);expect(writes[1].body.kpis).toEqual(initialReview().kpis.map(k=>({...k,completion:null,comment:''})));
});

test('C: stale giữ nội dung và hiển thị lỗi',async({page})=>{
  await fixture(page,'leader',true);await page.getByRole('button',{name:'Đánh giá Nguyễn Minh Anh',exact:true}).click();await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByLabel('Nhận xét tổng kết').fill('Chưa được lưu.');await page.getByRole('button',{name:'Lưu nháp đánh giá',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Phiếu đã thay đổi');await expect(page.getByLabel('Nhận xét tổng kết')).toHaveValue('Chưa được lưu.');
});

for(const role of ['hr','staff'] as const)test(`C: quyền ${role} và thao tác Tổng kết`,async({page})=>{
  const {writes}=await fixture(page,role);await page.getByRole('button',{name:'Xem Nguyễn Minh Anh',exact:true}).click();await expect(page.getByRole('button',{name:'Sửa',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Lưu nháp đánh giá',exact:true})).toHaveCount(0);
  await page.getByRole('tab',{name:'Tổng kết'}).click();await expect(page.getByLabel('Nhận xét tổng kết')).toBeDisabled();
  if(role==='hr'){await expect(page.getByRole('button',{name:'Mở lại phiếu'})).toBeDisabled();await page.getByLabel('Lý do mở lại').fill('Kiểm tra lại.');await page.getByRole('button',{name:'Mở lại phiếu'}).click();await expect(page.locator('.performance-identity')).toContainText('Nháp');expect(writes[0].body.reason).toBe('Kiểm tra lại.')}
  else{await page.getByLabel('Phản hồi của tôi').fill('Đã đọc.');await page.getByRole('button',{name:'Xác nhận đã đọc'}).click();await expect(page.locator('.performance-identity')).toContainText('Đã xác nhận');expect(writes[0].body.employee_feedback).toBe('Đã đọc.')}
});
