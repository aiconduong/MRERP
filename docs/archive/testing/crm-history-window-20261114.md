# CRM: lịch sử ba tháng và hàng chờ theo ngày — 14/11/2026

Phạm vi đã triển khai theo [ADR-0079](../../decisions/0079-crm-history-window-review-days.md).

## Kết quả

- Staff/Ads/Leader Team: tháng hiện tại và hai tháng trước theo giờ Việt Nam. Tháng 11/2026 là 01/09–30/11; tháng 12 là 01/10–31/12. Không hard-code tháng chạy.
- CEO, Backoffice theo company_scope ERP và accountant không bị giới hạn lịch sử; Team scope và quyền ghi không mở rộng.
- Bộ lọc báo cáo MKT, sản phẩm, quảng cáo và đơn hàng có giới hạn. API kiểm kỳ trước cache, lọc danh sách không chọn ngày và chặn UUID chi tiết ngoài kỳ. Context cung cấp history_window; cache có cửa sổ động.
- Cần kiểm tra có bộ lọc ngày riêng, chia theo ngày đặt đơn mới nhất trước, giữ nhóm cùng nguyên nhân và hai nhãn. Sắp trước phân trang; ngày thiếu cuối. Tổng ngày theo toàn bộ kết quả lọc; phần dữ liệu bổ sung chỉ ghi số đơn đã tải.
- Không migration, không thay công thức hoặc chạy lại nguồn dữ liệu.

## Kiểm thử

- Backend local: 155 bài, 153 đạt, 2 bỏ qua vì kiểm khóa PostgreSQL không chạy trên SQLite.
- Image API chính xác: 42 bài, 41 đạt, 1 bỏ qua trên SQLite; container tắt mạng, database riêng. Lượt đầu thiếu module fixture; đã bổ sung fixture ngoài image bằng mount chỉ đọc và chạy lại đạt.
- Giao diện đóng gói production: 5 bài lịch/quyền đạt; 12 bài Quảng cáo đạt; 1 bài nội dung hàng chờ đạt. Bài hàng chờ đổi cách chọn từ dòng đầu thành mã đơn cụ thể vì thứ tự ngày đã thay đổi.
- Kiểm tra nhóm 100 đơn, giữ lựa chọn khi mở/đóng nhóm và desktop/mobile trên bản source đạt. Fixture lịch kiểm tháng 9/10/11 được chọn, tháng 8/12 bị khóa.
- Frontend build, lint (còn cảnh báo hiện hữu), OpenAPI validate và git diff --check đạt.
- Docs checker toàn repo vẫn báo whitespace trong các artifact lỗi E2E cũ dưới tmp/e2e-local/out; không có lỗi trong tài liệu thay đổi của tác vụ. Không xóa artifact của công việc khác.
- Detector Impeccable báo đường gạch nhấn dưới tab ở CSS hiện hữu; giữ đúng thiết kế Yellow Thread, không đổi nhận diện ngoài phạm vi.

## Triển khai và kiểm chứng VPS

API: `mrecrm-vps:history-window-20261114`. Frontend: `mrerp-frontend:history-window-20261114`.

Ghép thay đổi trên bản `review-copy-20261114`, giữ sửa thông báo hàng chờ và layout Quảng cáo đã triển khai ở công việc khác. Sao lưu CRM trước cập nhật; chỉ thay API/frontend. ID container ERP, database, scheduler, Facebook Reader và các worker Facebook/Webcake trước/sau trùng nhau.

Bước kiểm chứng đầu tiên dùng hostname mặc định testserver nên bị Django từ chối 400; cơ chế rollback tự đưa hai dịch vụ web về bản trước. Đã sửa hostname riêng trong tiến trình kiểm thử, triển khai lại và tất cả xác minh sau cập nhật đạt. Không đổi ALLOWED_HOSTS production.

Kiểm API bằng context quyền mô phỏng trong tiến trình trên VPS, transaction chỉ đọc: Staff/Ads/Leader gọi kỳ ngoài cửa sổ nhận 403; CEO/Backoffice Leader/Backoffice Staff/accountant nhận 200. Đây không phải đăng nhập tương tác bằng mật khẩu từng tài khoản. API/frontend/public health đạt.

Tại thời điểm kiểm tra hàng chờ: 90 đơn, 68 nhóm. Trang đầu có các nhóm 14/11 trước 13/11, đúng thứ tự server. Số lượng có thể thay đổi theo đơn mới.

Đối chiếu API báo cáo trước/sau trên cùng snapshot PostgreSQL READ ONLY, kỳ tháng hiện tại, cùng Team:

| Chỉ số | Trước và sau |
| --- | --- |
| Số đơn | 3.408 |
| Doanh số MKT hiển thị | 1.353.032.280 VND |
| CPQC | 497.263.987,5 VND |
| Ô ngày–nhân sự đã đối chiếu | 126 |

Toàn bộ metrics và groups bằng nhau. Hash mã CPQC, doanh số MKT, nhận diện sản phẩm và Webcake reporting cũng giữ nguyên. Không ghi đơn, đổi giá hoặc duyệt hàng chờ trong kiểm chứng.

Bằng chứng vận hành và backup ở thư mục riêng `crm-history-20261114` trên VPS, không đưa database/credential vào Git. Nếu cần rollback, đổi riêng hai image về `review-copy-20261114` và recreate API/frontend; không restore database cũ.
