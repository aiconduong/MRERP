# Kiểm tra lịch lấy dữ liệu CRM — 26/10/2026

Theo [ADR-0055](../../decisions/0055-configurable-crm-daily-collection.md).

- 34 test PostgreSQL biệt lập đạt: lịch, collection, identity; gồm ngày đầu tháng, lấy bù một lần, không trùng với đợt thủ công, tắt/pause giữ checkpoint, quyền bị thu hồi không công bố, và công bố thật trên fixture đi qua outbox hiện hành, không tạo snapshot trùng.
- 3 test ERP đạt: chữ ký/TTL/scope/method/path/hash, thiếu xác thực, account khóa/nghỉ việc, grant bị thu hồi, ngoài Team và chỉ các trường reference cho phép.
- 9 test UI mock đạt: mở cấu hình, mặc định 02:00, bật/đổi giờ/lưu đúng Team/version, mobile, quyền điều khiển và các hành vi refresh trước đó.
- TypeScript/Vite build, Django system check và migration drift check đạt. Backup CRM trước migration 0015; migration additive, không reset dữ liệu.
- Đã xác minh kênh ký thật từ CRM worker đến ERP trong mạng Docker local, không có phiên trình duyệt. Task `crm_domain.run_schedules` đăng ký trong worker; ranking sync vẫn được hẹn trong ERP Beat.
- Worker cũ dừng nhẹ nhàng; collection đang thu thập giữ nguyên và tiếp tục. Không tự tạo dữ liệu Facebook giả hoặc bật lịch thay người quản lý. Mặc định chưa có lịch; người dùng bật/lưu theo Team qua giao diện.

Chưa quan sát một lần chạy thật đúng 02:00 qua đêm; hành vi đến hạn/catch-up được kiểm thử bằng đồng hồ giả và PostgreSQL biệt lập. Chỉ chi phí Facebook tự lấy; Sheet doanh số/số đơn không thay nguồn.
