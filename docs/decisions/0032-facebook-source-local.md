# ADR-0032 — Facebook source local

- Status: `Accepted`
- Date: `2026-10-12`
- Approval: Người sở hữu sản phẩm yêu cầu trực tiếp triển khai kế hoạch lấy chi phí nguồn Facebook vào app.

CRM sở hữu snapshot chi phí nguồn Facebook, tách hoàn toàn AdCost và báo cáo nghiệp vụ. CEO có CRM grant là người duy nhất được lấy/xem nguồn. Backend/worker gọi GET Marketing API v26.0, không thay tài sản Meta, không dùng lịch 30 phút. Token chỉ ở secret file local phía server; không trong DB, queue, API response, log hoặc Git.

Một tác vụ/tài khoản, tối đa 31 ngày, giới hạn 10 phút, snapshot chỉ hoàn tất khi đủ trang. Tiền Decimal, giữ tiền tệ và múi giờ nguồn. Empty thành công có tổng 0; lỗi không có tổng. Chưa mapping Team/Employee, tỷ giá, công thức Sheet, tự cấp quyền Meta hoặc production. Token từng gửi chat không tự đưa vào cấu hình.

Nguồn: [contract](../architecture/crm-contract.md), [yêu cầu](../product/crm-requirements.md), [acceptance](../testing/crm-acceptance.md), [vận hành](../operations/facebook-source-local.md).


### Bổ sung được duyệt 12/10/2026 — nhập token trong app

Yêu cầu trực tiếp mới cho phép CEO có CRM grant dán Access Token hiển thị rõ vào tab nguồn Facebook, thay bước bắt buộc dùng launcher. Nút Hướng dẫn mở các bước và hyperlink Meta. `POST /api/v1/crm/facebook/token/` kiểm phiên/quyền/CSRF, ghi atomic secret local; không trả token, không lưu DB/log/queue/browser storage. Ô nhập được xóa sau khi lưu thành công; server không có API đọc lại token. Backend mount secret có quyền ghi, worker chỉ đọc. Công cụ local cũ vẫn dùng được. Kiểm thử role/CSRF, token sai, lỗi ghi không lộ secret, nhập/lưu/reload và mobile. Đây là thay thế giới hạn chỉ nhập token bằng công cụ local của ADR-0032, chưa áp dụng production.


### Chốt token chỉ đọc — 12/10/2026

Theo yêu cầu mới, từ chối lưu/sử dụng token chưa xác minh đầy đủ quyền. Chỉ chấp nhận ads_read (bắt buộc) và public_profile (tùy chọn); mọi quyền granted khác, dữ liệu quyền bất thường hoặc lỗi xác minh đều chặn. Xác minh trước lưu và trước khi đọc tài khoản/Insights trong mỗi client backend/worker; token cũ không được miễn kiểm tra. Không tự thu hồi quyền ở Meta. Launcher nhập file trực tiếp ngừng dùng để tránh bỏ qua kiểm tra. Dữ liệu đã lấy vẫn xem được. Đây là hàng rào trong app, không phải cách ly token khỏi agent có toàn quyền máy; chốt cách ly ngoài môi trường Codex chưa triển khai.
