import {expect,test,Page} from '@playwright/test'
import { chooseLeaveTime } from './helpers/leave-time'
async function login(page:Page,name:string){await page.goto('/');await page.getByLabel('Tài khoản',{exact:true}).fill(name);await page.getByLabel('Mật khẩu',{exact:true}).fill(process.env.E2E_DEMO_PASSWORD??'Playwright-Only-1234!');await page.getByRole('button',{name:'Đăng nhập MRERP'}).click();await expect(page.getByLabel('Xem theo vai trò debug')).toBeVisible()}
async function persona(page:Page,name:string){await page.getByLabel('Xem theo vai trò debug').selectOption(name);await expect(page.getByLabel('Xem theo vai trò debug')).toHaveValue(name)}
async function capture(page:Page,_name:string){for(const [width,height] of [[1440,1000],[390,844]]){await page.setViewportSize({width,height});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()}await page.setViewportSize({width:1440,height:1000})}

test('Tuyển dụng C: kết quả riêng, mở bằng bàn phím và chọn giai đoạn mobile', async ({page})=>{
 await login(page,'leader.demo'); await page.getByRole('button',{name:'Tuyển dụng',exact:true}).click();
 await expect(page.locator('.pipeline-column')).toHaveCount(3);
 await expect(page.locator('.candidate-quick-create')).toHaveCount(0);
 await page.getByLabel('Trạng thái',{exact:true}).selectOption('hired');
 await expect(page.locator('.pipeline-column')).toHaveCount(1);
 await expect(page.locator('.pipeline-column h3')).toHaveText('Đã tuyển');
 await page.getByLabel('Trạng thái',{exact:true}).selectOption('rejected');
 await expect(page.locator('.pipeline-column h3')).toHaveText('Từ chối');
 await page.getByLabel('Trạng thái',{exact:true}).selectOption('');
 const candidate=page.locator('.candidate-card').first(); await candidate.focus(); await page.keyboard.press('Enter');
 await expect(page.locator('.candidate-inspector')).toBeFocused(); await page.keyboard.press('Escape'); await expect(candidate).toBeFocused();
 await page.setViewportSize({width:390,height:844});
 await candidate.focus(); await page.keyboard.press('Enter'); await expect(page.locator('.candidate-inspector')).toBeFocused(); await page.keyboard.press('Escape'); await expect(candidate).toBeFocused();
 await page.getByLabel('Giai đoạn',{exact:true}).selectOption('interview');
 await expect(page.locator('.pipeline-column--interview')).toBeVisible(); await expect(page.locator('.pipeline-column--new')).toBeHidden();
 await page.getByPlaceholder('Tìm ứng viên...').fill('Không có ứng viên này'); await expect(page.getByText('Không có ứng viên phù hợp bộ lọc.')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
})

test('KPI sao chép cấu trúc → chốt → xác nhận → mở lại',async({page})=>{
 await login(page,'leader.demo');await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click();await page.getByRole('button',{name:'Phiếu đánh giá',exact:true}).click();await page.getByLabel('Tháng đánh giá',{exact:true}).fill('2026-10');await page.getByRole('button',{name:'Đánh giá Nguyễn Minh Anh',exact:true}).click();
 if(await page.getByRole('button',{name:'Sửa',exact:true}).count())await page.getByRole('button',{name:'Sửa',exact:true}).click();await page.getByRole('button',{name:'Sao chép tháng trước'}).click();await expect(page.getByLabel('Tên KPI 1',{exact:true})).toHaveValue('Hiệu quả chiến dịch');await expect(page.getByLabel('Hoàn thành KPI 1',{exact:true})).toHaveValue('');await expect(page.getByLabel('Nhận xét tổng kết',{exact:true})).toHaveValue('');
 await page.getByLabel('Hoàn thành KPI 1',{exact:true}).fill('85');await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByLabel('Nhận xét tổng kết',{exact:true}).fill('Hoàn thành mục tiêu chiến dịch.');await capture(page,'performance');await page.getByRole('button',{name:'Chốt đánh giá',exact:true}).click();await expect(page.locator('.performance-panel > header')).toContainText('Đã chốt');await expect(page.locator('.performance-panel')).toContainText('85 / 100');
 await persona(page,'staff.demo');await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click();await page.getByRole('button',{name:'Phiếu đánh giá',exact:true}).click();await page.getByLabel('Tháng đánh giá',{exact:true}).fill('2026-10');await page.getByRole('button',{name:'Xem Nguyễn Minh Anh',exact:true}).click();await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByLabel('Phản hồi của tôi').fill('Đã đọc kết quả.');await page.getByRole('button',{name:'Xác nhận đã đọc'}).click();await expect(page.locator('.performance-panel')).toContainText('Đã xác nhận');
 await persona(page,'hr.demo');await page.getByRole('button',{name:'Đánh giá nhân sự',exact:true}).click();await page.getByRole('button',{name:'Phiếu đánh giá',exact:true}).click();await page.getByLabel('Tháng đánh giá',{exact:true}).fill('2026-10');await page.getByRole('button',{name:'Xem Nguyễn Minh Anh',exact:true}).click();await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByLabel('Lý do mở lại').fill('Rà soát mục tiêu');await page.getByRole('button',{name:'Mở lại phiếu'}).click();await expect(page.locator('.performance-panel')).toContainText('Nháp');await page.getByRole('tab',{name:'Tổng kết'}).click();await page.getByText(/Lịch sử chốt và mở lại/).click();await expect(page.locator('.review-revision').last()).toContainText('Đã đọc kết quả.');
})

test('Lịch phỏng vấn, ghi chú, bộ lọc và lịch sử pipeline',async({page})=>{
 await login(page,'leader.demo');await page.getByRole('button',{name:'Tuyển dụng',exact:true}).click();await page.getByPlaceholder('Tìm ứng viên...').fill('Trần Minh Khôi');await page.locator('.candidate-card').filter({hasText:'Trần Minh Khôi'}).click();await page.getByLabel('Thời gian phỏng vấn').fill('2026-10-05T09:00');await page.getByLabel('Người phụ trách (tên)').fill('Lê Quốc Huy');await page.getByLabel('Ghi chú nội bộ',{exact:true}).fill('Trao đổi kinh nghiệm tối ưu chiến dịch.');await page.getByRole('button',{name:'Lưu lịch & ghi chú'}).click();await expect(page.getByLabel('Ghi chú nội bộ',{exact:true})).toHaveValue('Trao đổi kinh nghiệm tối ưu chiến dịch.');await page.getByRole('button',{name:'Sàng lọc',exact:true}).click();await expect(page.locator('.candidate-inspector')).toContainText('Lịch sử xử lý (1)');await capture(page,'recruitment');await page.getByRole('button',{name:'Đóng chi tiết ứng viên'}).click();await page.getByPlaceholder('Tìm ứng viên...').fill('Không tồn tại');await expect(page.getByText('Không có ứng viên phù hợp bộ lọc.')).toBeVisible();
})

test('Nghỉ nửa ngày thứ Bảy → Leader duyệt → lịch riêng, HR chỉ xem Bảng công',async({page})=>{
 await login(page,'staff.demo');await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:'Đơn của tôi',exact:true}).click();await chooseLeaveTime(page,'2026-10-03','2026-10-03','am','am');await page.getByLabel('Lý do nghỉ').fill('Lý do riêng demo');await capture(page,'leave');await page.getByRole('button',{name:'Gửi đơn xin nghỉ'}).click();await expect(page.locator('.leave-ticket').filter({hasText:'Lý do riêng demo'})).toBeVisible();
 await persona(page,'leader.demo');await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await page.getByRole('button',{name:/Cần duyệt/}).click();await page.locator('.leave-ticket').filter({hasText:'Lý do riêng demo'}).getByRole('button',{name:'Duyệt',exact:true}).click();await page.getByLabel('Ghi chú duyệt nghỉ').fill('Đã bố trí công việc.');await page.getByRole('button',{name:'Xác nhận xử lý'}).click();const calendar=await(await page.request.get('/api/v1/leave/requests/calendar/?month=2026-10')).json();expect(calendar.some((row:{name:string})=>row.name==='Nguyễn Minh Anh')).toBeTruthy();expect(JSON.stringify(calendar)).not.toContain('Lý do riêng demo');await expect(page.getByRole('button',{name:'Lịch nghỉ Team',exact:true})).toHaveCount(0);
 await persona(page,'hr.demo');await page.getByRole('button',{name:'Nghỉ & Công',exact:true}).click();await expect(page.getByText('Tham khảo cho HR',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Xem công dự kiến',exact:true})).toHaveCount(0);const response=await page.request.get('/api/v1/leave/attendance/?month=2026-10');expect(response.ok()).toBeTruthy();const row=(await response.json()).find((r:{employee_code:string})=>r.employee_code==='STF01');expect(Number(row.projected_workdays)).toBe(26.5);expect(Number(row.approved_leave_days)).toBe(0.5);
})
