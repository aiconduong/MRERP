# ADR-0049: Tự cập nhật bảng xếp hạng sau công bố CRM

- Status: `Accepted`
- Date: `2026-10-23`
- Deciders: Người sở hữu sản phẩm MRERP.

## Nghiệp vụ đã duyệt

CRM công bố dữ liệu thành công thì tự cập nhật Ads và Test; vẫn giữ Làm mới. CEO xem CRM toàn công ty, Leader chỉ Team mình. Không coi bắt đầu thu thập hoặc trạng thái ready là đã công bố. Không tự cấp thưởng.

## Thiết kế đã duyệt

CRM ghi thông báo công bố bền vững cùng transaction dữ liệu (khóa duy nhất nguồn/kỳ). ERP worker kiểm mỗi 30 giây, ghi nhận cursor và gộp các thông báo theo tháng; cập nhật hai snapshot độc lập. Chỉ đọc các kỳ bị thay đổi. Lỗi một nguồn giữ snapshot trước, retry có backoff và không chặn nguồn còn lại. Lease chống worker chạy trùng, revision chống ghi đè kết quả mới. Trình duyệt đọc snapshot mỗi 30 giây khi hiện và khi quay lại; không phụ thuộc việc giữ cửa sổ mở để chạy đồng bộ.

ERP sở hữu snapshot tổng hợp; CRM sở hữu dữ liệu và thông báo công bố, Kanban giữ nguyên API ADR-0048. Không đọc chéo database. Không gọi Meta khi làm mới bảng xếp hạng.

Người dùng đã duyệt và yêu cầu bật kết nối service local ngày 23/10/2026: ERP ký Ed25519 bằng khóa mới dành riêng ranking-sync, CRM giữ public key. JWT tối đa 30 giây, issuer/audience/scope cố định, ràng buộc method/path và SHA256 body. Endpoint CRM chỉ nhận yêu cầu đọc thông báo/kết quả Ads đã công bố; không cấp quyền đơn hàng, dữ liệu khách hoặc lấy Meta. Payload tham chiếu Employee/Team tối thiểu do ERP cung cấp. Không dùng cookie CEO/Leader. CRM thêm PyJWT/cryptography đã dùng ở ERP; khóa nằm ngoài Git, mount chỉ đúng service. HTTP chỉ được dùng trong mạng Docker local đã giới hạn; production transport/SSO ngoài phạm vi.

Manual Làm mới vẫn đọc nguồn hiện hành theo quyền hiện tại, độc lập tác vụ nền. Nguồn API trực tiếp là mặc định bảng Ads ERP; giữ lựa chọn Sheet. Chưa bổ sung lịch Meta 02:00 hoặc tự công bố Meta không người dùng trong ADR này; khi CRM công bố qua bất kỳ luồng nào, hook cùng transaction đều kích hoạt.

## Dữ liệu và nghiệm thu

Migration chỉ thêm outbox/snapshot/state, có bootstrap sự kiện tháng đã có dữ liệu; backup ERP/CRM trước migrate, không reset. Tài khoản khóa/nghỉ việc/thiếu capability không đọc snapshot; service signature sai/missing/expired/body đổi hoặc gọi endpoint khác bị từ chối. Test rollback publication không phát sự kiện, idempotency, mất kết nối, retry, Team scope và redaction. Giữ image/backup quay lui và schema khi rollback code.

Không giả dữ liệu Team chưa có nguồn, không sao chép doanh số EDU hoặc tự áp tỷ giá cho Team khác. Cần kiểm kê account/campaign và file đã nhập trước khi bổ sung nguồn.

## Triển khai local

Đã bật ngày 23/10/2026 sau sao lưu và kiểm thử. [Vận hành](../operations/ranking-sync-local.md) và [biên bản kiểm chứng](../archive/testing/ranking-sync-qa-20261023.md) ghi phạm vi, cách bật/tắt, backup, image và kết quả đối chiếu thật.
