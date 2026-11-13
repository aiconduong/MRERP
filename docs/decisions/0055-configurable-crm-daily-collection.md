# ADR-0055 — Lịch lấy dữ liệu CRM cấu hình trên giao diện

- Status: `Accepted`
- Date: `2026-10-26`
- Approval: Người dùng duyệt chạy nền CRM → ERP kiểm quyền trước khi lấy/công bố; CEO mọi Team, Leader Team mình; mặc định 02:00 Việt Nam, đầu tháng đến hết hôm qua, thành công cập nhật Ads/Test.

Thay phần chưa bật lịch đêm tại ADR-0037. Thống kê → Dữ liệu có cấu hình theo Team: bật/tắt, giờ HH:mm, trạng thái, lần bắt đầu gần nhất và lần chạy tiếp theo. Múi giờ cố định Asia/Ho_Chi_Minh. Lịch mặc định chưa bật; người quản lý bật và lưu. Mỗi Team một lịch, version chống ghi đè, lưu audit. Việc lưu giờ mới tính lần chạy tiếp theo; không đổi kỳ của đợt đang chạy.

CRM sở hữu lịch và liên kết collection. Beat kiểm mỗi phút, worker tạo đợt bằng pipeline hiện hành. Một đợt đang mở chặn đợt trùng. Khi Docker nghỉ qua giờ hẹn, chạy bù một lần với kỳ mới nhất đến hôm qua, không tạo mỗi đợt cho từng ngày bỏ lỡ. Ngày đầu tháng lấy tháng vừa kết thúc. Tắt lịch dừng khởi tạo/công bố tự động và tạm dừng collection theo lịch đang collecting, giữ checkpoint. Pause/blocked không tự resume.

CRM dùng khóa Ed25519 riêng cho kênh chỉ đọc `POST /api/v1/integrations/crm/automation-context/` ở ERP: TTL tối đa 30 giây, ràng buộc issuer/audience/scope/method/path/hash body. Không dùng cookie, không dùng khóa ranking hoặc token Meta, không đọc chéo DB. ERP kiểm tài khoản còn hoạt động, employment hợp lệ, CRM grant và Team leadership hiện tại; chỉ trả reference Team đã yêu cầu, không trường HR nhạy cảm. Khóa private chỉ CRM backend/worker; ERP chỉ giữ public key. Chỉ triển khai local Docker trong lần này.

Trước tạo/công bố phải lấy context mới. Thiếu quyền hoặc ERP/reader lỗi: không công bố, giữ báo cáo cũ, hiện lỗi lịch và thử lại; worker raw hiện hành vẫn giữ checkpoint. Publication kiểm source revision/scope và dùng transaction/outbox cũ để Ads/Test nhận thay đổi; không cộng thêm một nguồn số liệu. Chỉ chi phí Facebook được lấy tự động; doanh số/số đơn Sheet vẫn theo import đã có.

Sao lưu CRM trước migration additive. Rollback: tắt lịch, dừng task scheduler, dùng image cũ; giữ schema/dữ liệu và snapshot. Không reset database. Khi triển khai dừng worker nhẹ nhàng để giữ đợt hiện hành.
