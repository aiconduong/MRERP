# QA nhập công tháng — 21/10/2026

Phạm vi: [ADR-0039](../../decisions/0039-hr-month-import.md), triển khai local, không KPI/payroll.

- Backend leave_domain: 84 tests, 80 đạt, 4 bỏ qua trên SQLite (kiểm tra đồng thời).
- Frontend TypeScript/Vite build đạt; lint phần thay đổi không lỗi, còn cảnh báo effect.
- OpenAPI validate: 0 lỗi, 6 cảnh báo enum có sẵn; không migration drift.
- File tháng 9 thật: 80 người, 2.400 dòng ngày, 880 ô ngày được chuẩn hóa theo kỳ/thứ/chuỗi; không lỗi ngày. 9 người chưa nối được tổng HR giữa các sheet.
- Bản thật chỉ ở preview riêng HR; chưa ghép hoặc công bố AttendanceRecord. Không đoán danh tính.
- Trình duyệt desktop: mở preview, xem ngày đến 30/09, lọc đi muộn, đóng chi tiết trả focus. Kiểm thử mobile tương tác chưa thực hiện trong lượt này.
- Backup PostgreSQL local đã tạo và đọc được danh mục archive; giữ image trước triển khai. Chỉ cập nhật backend/frontend ERP.

## HR thực hiện lần đầu

Đăng nhập HR tại localhost:4173 → Nghỉ & Công → Bảng công → tháng 09/2026 → Cả tháng → Kiểm tra và nhập. Chọn nhân sự ERP cho mã chấm công; nếu tổng HR chưa khớp, chọn đúng dòng tổng kết trong cùng file. Có thể lưu nháp, hoặc nhập những người đã ghép; người còn lại giữ chờ. Không cần tạo bảng đối chiếu Excel riêng.

Các tháng sau tải cùng mẫu Excel; liên kết đã xác nhận được dùng lại. Mã mới vẫn cần HR ghép. Công và nghỉ lấy số HR; giờ vào sau 08:03 và giờ ra trước 17:30 chỉ tạo thông tin đối chiếu, không khấu trừ. Thiếu giờ không suy thành vi phạm. HR cần kiểm ca/nghỉ được duyệt trước sử dụng kết quả cho đánh giá.
