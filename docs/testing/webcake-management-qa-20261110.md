# Kết nối Webcake trong CRM local — 10/11/2026

## Kết quả

Đã triển khai `/crm/webcake` theo mockup được duyệt. Dữ liệu hiện hành: 18 page thuộc 12 nhân sự có kết nối; 14 nhân sự hiển thị gồm 2 người chưa có page. CEO sử dụng được 3 cấu hình cá nhân/Team đã tồn tại. Không tạo dữ liệu mẫu để điền giao diện.

Danh sách nhân sự → page, tìm tên/URL, lọc cần kiểm tra, phân trang 20 page. Lần nhận đơn lấy từ ledger accepted (loại known_test); thời điểm nhận dữ liệu lấy từ inbox, không dùng thời điểm tạo registry. Tên API trong CRM là nhãn kết nối, không chứng minh tên cấu hình đã lưu bên Webcake. Nhân sự chọn cấu hình có cùng URL/header trong Webcake; page tự được nhận qua webhook như trước.

Check chỉ đọc bằng chứng, không HTTP tới URL nhập, không ghi page/đơn hoặc chuyển nhân sự. Khóa Team chỉ CEO/Leader trong write scope; chỉ đưa mã Ads đã nhận diện duy nhất vào danh sách dùng API Team. Cấp API cá nhân giữ guard chuyển nguồn cũ. Staff/Backoffice đọc rộng không được lấy khóa nhờ quyền đọc.

## Kiểm chứng

- 181 kiểm thử `test_webcake*.py` qua PostgreSQL QA cô lập đạt. Lượt cuối 35 kiểm thử manage/setup trên SQLite đạt. Kiểm tiếp chính image đã triển khai trên PostgreSQL QA: 12 kiểm thử quản lý đạt.
- Bao phủ trên 100 page, phân trang/tìm kiếm, scope/đoán UUID, viewer/Ads/Leader chỉ đọc, alias chưa xác minh, sai chủ page, URL không hợp lệ, no-store/audit không secret và loại đơn known_test.
- CUA trên app local: nhóm nhân sự, LINHTX 5 page, check trả đúng trạng thái chờ và hai thời điểm; chọn API Team hiện mã Ads; đọc cấu hình hiện có, header mặc định che, Escape đóng drawer. Desktop 1360×900, mobile 390×844, bộ lọc gọn, đóng ghim. Không gửi form Webcake hoặc tạo kết nối mới trên dữ liệu thật.
- Frontend lint/build đạt; còn cảnh báo hook và bundle lớn. OpenAPI validate, docs checker và diff check đạt.
- Hash 9 bảng trước/sau giống hoàn toàn: Order 99, OrderLine 101, AdCost 10, SheetDay 16, WebcakeReportOrder 39, WebcakeReportBinding 17, WebcakeSourceOrder 42, WebcakeEmployeeConnection 12, WebcakeConnectedPage 18. Đọc cấu hình ghi audit theo hợp đồng, không sửa tiền.

## Triển khai và giới hạn

Chỉ cập nhật frontend/API CRM local trên image nền đang chạy; giữ thay đổi Quảng cáo từ chat song song. Worker/beat/reader/gateway/tunnel không restart; không migration, sửa webhook hay bật polling. Dừng Vite native trùng cổng 4173 gọi API 8010 không được publish; Docker frontend phục vụ 4173 qua proxy nội bộ.

Tại lần nghiệm thu local này chưa triển khai lên VPS. Check là bằng chứng đã nhận, không chứng minh page đang mở hoặc đơn mới chắc chắn gửi thành công. Chưa gửi thêm đơn thật để nghiệm thu page mới; auto-discovery đã regression trên database riêng.

Bằng chứng local ngoài Git: `tmp/webcake-manage-deploy/` có log kiểm thử/build/schema, hash trước/sau, ảnh `overview.jpg`. Image rollback: `mrerp-webcake-backend-base:20261110`, `mrerp-webcake-frontend-base:20261110`; rollback frontend cần giữ thay đổi Quảng cáo độc lập. Không phục hồi database để rollback tính năng này.

## Bổ sung: triển khai VPS và mở EDU — 10/11/2026

Người dùng đã xác nhận “Mở cho Team EDU”. Đã triển khai tại `https://crm.hdglab1131.online/crm/webcake`: 14 nhân sự đủ điều kiện, 18 page hiện hữu, 2 cấu hình API khả dụng cho CEO. Bật lại 10 kết nối EDU đã có; hai kết nối thử đã bật từ trước. Không tự cấu hình page bên Webcake hoặc gửi đơn thật trong nghiệm thu này.

- 185 kiểm thử Webcake đạt trên PostgreSQL QA cô lập, gồm mode Team, mã Ads thiếu/không nhận diện, khác Team, quyền đọc/cấp cấu hình và chống trùng. Lượt SQLite có một lỗi khóa bảng ở test đồng thời; đã chạy lại toàn bộ bằng PostgreSQL và đạt.
- Đã backup database CRM và cấu hình riêng trước thay đổi. Hash toàn bảng Order, OrderLine, AdCost, SheetDay, WebcakeReportOrder, WebcakeReportBinding, WebcakeSourceOrder giống trước/sau. Chỉ thay cờ kết nối và cấu hình nhận theo Team; không migration, replay inbox lịch sử hoặc tính lại doanh số.
- CUA trên HTTPS với phiên CEO: danh sách nhóm nhân sự thật; LINHTX 5 page; Gắn page mới đọc cấu hình thành công, có nút sao chép header và không báo lỗi. Không công bố secret trong ảnh/log. API và frontend healthy sau triển khai.
- CRM API/worker Webcake dùng `mrecrm-vps:webcake-manage-20261110`; frontend `mrerp-frontend:webcake-manage-20261110`, giữ workspace Quảng cáo mới. Chỉ restart ba dịch vụ này. Giữ overlay Facebook VPS, không restart worker/beat/reader Facebook hoặc bật Facebook local.
- Nhân sự mới dùng mốc nhận báo cáo 10/11/2026 theo ngày triển khai, các binding đã có giữ nguyên mốc. API chung vẫn cần mã Ads nhận diện được và ERP xác nhận thuộc Team; mã chưa ghép giữ chờ.

Bằng chứng ngoài Git: `tmp/webcake-vps-manage/` (log PostgreSQL/build, ảnh `overview.jpg`); VPS lưu database dump, cấu hình và hash tại thư mục backup được ghi trong `/home/admin/mrerp-vps-test/webcake-manage/backup-path`. Quay lại tính năng bằng image tương thích và cấu hình đã backup, không restore database đè đơn mới. Page mới phải chọn cấu hình trỏ đúng VPS bên Webcake; kiểm tra lịch sử nhận chưa thay thế kiểm chứng một lần gửi thật từ page mới.
