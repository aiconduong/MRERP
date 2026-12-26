# QA nhập đơn hàng công ty — 31/10/2026

Theo [ADR-0056](../../decisions/0056-company-order-file-intake.md), implementation local hoàn tất, chờ người dùng nghiệm thu giao diện/nghiệp vụ.

## Kiểm thử

- 103 backend tests đạt trên PostgreSQL QA riêng: company intake, concurrency, import CRM cũ, performance, báo cáo ngày, identity cookies, Sheet và rewards leaderboard. Sau tách HTTP methods list/detail, chạy lại 11 company intake tests đạt.
- Một luồng Playwright mock API đạt: chọn định dạng, upload, preview, xác nhận, xem đơn liên quan, giữ đơn với lý do; desktop 1280 và mobile 390 px. Bảng cuộn ngang trong vùng bảng, trang không tràn ngang. Không dùng dữ liệu khách thật trong fixture.
- Frontend TypeScript/Vite build đạt. Detector không có finding ở component/CSS mới.
- Kiểm migration drift đạt. Schema export có cảnh báo/error đã tồn tại ở ScheduleView và RewardsSessionBridge; phần endpoint company mới có annotation. Không sửa các API ngoài phạm vi để xóa cảnh báo này.

## Đối chiếu file và local

- File người dùng cung cấp gồm 60 dòng ngày 01/10/2026. Cả sáu mã nguồn ghép đúng Employee UUID/Team EDU qua lịch sử nhận diện; không lỗi mapping.
- Kết quả nhập local: 50 đơn mới, 8 dòng nghi trùng trong hàng chờ, 2 Draft form bị loại, 0 dòng đã có. Không xử lý quyết định giữ/loại thay người dùng.
- Số đơn được nhận theo mã nguồn: DIEPEDU 11, LUYENEDU 14, LINHTX 14, TRUONGEDU 5, TRUNGHM 4, DATNT 2. Tổng 50. Đây chỉ là phần file đã cung cấp, không phải tổng tháng.
- Quyền CEO được lấy mới qua crm_context của MRERP sở hữu identity trước thao tác maintenance đã được người dùng cho phép. CRM xử lý bằng preview/commit cùng service với API và kiểm lại reference; không đọc database product khác.
- Hash nội dung SheetDay trước/sau import giống nhau. Không cập nhật Sheet, công bố ranking hoặc gọi Webcake.
- Sao lưu DB dạng pg_dump custom và media trước migration 0016 trong thư mục private `backups/company-orders-20261031/`; kiểm pg_restore --list đạt. Không tuyên bố đã diễn tập restore production.
- Frontend/backend cập nhật bằng overlay giới hạn file trên image đang chạy, giữ image trước cập nhật. Không reset hoặc seed database, không thay các worker thu thập Facebook đang hoạt động.

## Giới hạn

Chưa có mã đơn Webcake trong file; fingerprint chỉ chống nhập lại dòng nguồn, nghi trùng vẫn cần con người xác minh. Múi giờ Việt Nam là mặc định đã duyệt; có lựa chọn múi giờ nguồn trước nhập. Chưa lấy doanh thu từ gói mua hoặc nối API Webcake. Tài liệu sidecar thiết kế của Impeccable đã cũ so với DESIGN.md; giữ thiết kế hiện hành, chưa tái tạo sidecar ngoài phạm vi.


### Giao diện đơn hàng theo mockup được duyệt

- 18 kiểm thử backend (company orders và identity cookies) đạt: tìm khách/SĐT theo quyền, Ads không suy ra qua tìm kiếm, ngoài Team, phân nhóm và các ca nhập/giữ/loại đã có.
- 5 kiểm thử Playwright đạt với API giả: danh sách/chi tiết, bộ lọc, nhập và commit, so sánh/xử lý nghi trùng, nhóm chung không lặp, thống kê, quyền Ads và desktop/mobile.
- Giao diện sử dụng API thật khi triển khai; kiểm thử UI không xử lý đơn thật. Không có migration hoặc reset dữ liệu trong đợt giao diện này.

### Kiểm chứng Thống kê combo — 31/10/2026
- ADR-0058 áp dụng tại endpoint reports facebook_sheet; frontend build TypeScript/Vite thành công.
- 78 test chạy: 77 pass, 1 skip; bao gồm nhập đơn, overlay ngày/nhân sự, thiếu giá, pending, ngoài Team, không trả PII và hồi quy CPQC/Sheet. Các assertion cũ dùng doanh số Sheet tại endpoint đã được cập nhật; thêm kiểm chứng hàm nguồn ranking vẫn giữ Sheet.
- Đối chiếu read-only DB local với context CEO hợp lệ từ ERP: 50 đơn accepted, 49.750 PHP × 404,1 = 20.103.975 VND. Chỉ 01/10 có count/value; 02–31/10 null. 8 pending không cộng. CPQC 1.196.702.325 VND không thay đổi.
- Đã triển khai image combo-report trên CRM backend và frontend 4173; không migration, không mutation dữ liệu đơn hàng.
- Kiểm tra trình duyệt dừng ở màn hình đăng nhập (phiên IAB chưa đăng nhập); chưa xác minh trực quan ma trận sau đăng nhập trong lượt này.
