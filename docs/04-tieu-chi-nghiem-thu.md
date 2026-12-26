# 04 — Tiêu chí nghiệm thu

Đây là Definition of Done: cổng đạt/không đạt cho mọi thay đổi. Test case, test pyramid và bằng chứng kỹ thuật được quản lý tại [Test strategy](testing/test-strategy.md).

## Điều kiện đạt chung

Một thay đổi chỉ **Đạt** khi:

- Đáp ứng đúng yêu cầu đã được xác nhận.
- Không tự hiện thực mục **Chưa quyết định**.
- Server kiểm tra authorization, không chỉ ẩn UI.
- Endpoint nhạy cảm có test allowed, thiếu capability, ngoài scope, field redaction và account/employment không hợp lệ.
- Data ownership và contract không bị phá vỡ.
- Migration bảo toàn dữ liệu và có rollback khi thực tế cho phép.
- Không có secret hoặc dữ liệu production trong diff/fixture.
- Contract, tài liệu và ADR liên quan được cập nhật.
- Hành động nhạy cảm có audit.
- Integration lỗi không làm hỏng product khác.
- Có hướng dẫn kiểm tra và vận hành phù hợp với thay đổi.

## Điều kiện không đạt

Một thay đổi **Không đạt** nếu có bất kỳ lỗi nghiêm trọng nào sau đây:

- Chỉ ẩn nút frontend để bảo vệ dữ liệu.
- Product đọc hoặc sửa trực tiếp database của product khác.
- Direct link được coi là tích hợp đầy đủ.
- Resource ASSETCONTROL chỉ có tên/link thủ công nhưng được tuyên bố đã liên kết MKTLogin mà chưa kiểm chứng qua contract/API.
- Dashboard gọi CRM đồng bộ trong request tải trang.
- Tạo nhiều nguồn chuẩn Employee hoặc Task cạnh tranh.
- Hard-code phòng ban/cấp bậc MRE vào lõi permission.
- Truyền access token qua URL hoặc lưu token dài hạn thiếu đánh giá bảo mật.
- Dùng prototype làm bằng chứng đã có backend/auth production.
- Tự lựa chọn Identity Provider hoặc policy chưa chốt.
- Đưa secret/Vault hoặc dữ liệu Nhà ZUZU vào MRERP.

## Bằng chứng

Kèm bằng chứng phù hợp: kết quả test, thay đổi contract, SQL và cách quay lại, ma trận quyền, audit, hướng dẫn kiểm tra. Giao diện bấm được chưa đủ. Test xanh không thay nghiệm thu của người sở hữu sản phẩm.

Tiêu chí riêng từng phần: các file acceptance trong [docs/README.md](README.md). Cách test: [test-strategy](testing/test-strategy.md).
