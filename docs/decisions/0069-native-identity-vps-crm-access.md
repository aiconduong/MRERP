# ADR-0069 — Identity Django và phạm vi CRM production

- Status: `Accepted`
- Date: 2026-11-09
- Approval: Người dùng duyệt toàn bộ kế hoạch chuẩn bị VPS, đăng nhập và quyền CRM trong chat; xác nhận mở cả liên hệ khách trong phạm vi đọc.

## Quyết định

Identity native Django thuộc deployable ERP sở hữu credential và phiên chung ERP–CRM. Giữ password hash và Employee UUID; không di chuyển sang Keycloak. ADR-0030 chỉ còn là pilot riêng, không phải hướng production của đợt này. OD-01/02/19 được chốt cho ERP–CRM: phiên 8 giờ, idle 30 phút, mất khả năng xác minh thì fail-closed; account lifecycle tiếp tục do ERP quản trị có kiểm quyền.

Mọi nhân sự probation/official có account hoạt động được vào CRM. Phạm vi đọc là Team hiện tại; Leader thêm Team đang lãnh đạo; CEO và thành viên Team Backoffice cấu hình bằng UUID có phạm vi công ty. Bao gồm đơn, tên và số điện thoại khách. Không có Team thì không có dữ liệu. Tách read scope khỏi vai trò thao tác cũ: quyền nhập/sửa/nguồn/secret không tự mở rộng. Designated UUID cấu hình Facebook giữ nguyên. Thay baseline grant bắt buộc và own-only read của ADR-0029/0034 trong phạm vi này.

ERP–CRM cùng origin, cookie server-side; bridge qua API có chữ ký ngắn hạn, ràng buộc mục đích/request, nonce chống phát lại và key ID để rotation. Không DB chéo, không token URL/localStorage. Keycloak/debug không mở production.

Docker Compose, Caddy HTTPS, Gunicorn và frontend production; chỉ HTTP/HTTPS public. Chốt OD-15 cho reverse proxy Caddy, chưa chọn dịch vụ monitoring bên ngoài. Secret ngoài image/Git. Backup mã hóa ngoài VPS mỗi đêm, 14 bản ngày/8 bản tuần, mục tiêu RPO24h/RTO4h phải đo. Máy chủ/domain/kho backup thật cung cấp khi cutover.

## Triển khai và nghiệm thu

Đây là quyết định đã chốt, không phải tuyên bố triển khai hoàn tất. Theo dõi [bàn giao VPS](../archive/operations/vps-production-readiness.md). Chỉ local/staging, không đổi webhook thật, không bật scheduler thứ hai. Giữ dữ liệu, lịch/chốt tháng hiện tại và công thức. Cherry-picking người/ngày để sau, nhắc khi bàn giao hoàn tất.
