# ADR 20261225: Bỏ hẳn quy trình Yêu cầu cũ, gọi tên người duyệt trình ký

Yêu cầu chỉ còn 8 loại đang dùng; đơn trình ký ghi "Anh Quý" và "Chị Hương"; Lưu trữ theo đúng nhóm xem báo cáo chi.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/approval_domain/models.ts`, `apps/node-backend/packages/erp/src/approval_domain/access.ts`, `docs/product/approval-requirements.md`, `docs/architecture/approval-contract.md`
- Related open decision: `Không có`
- Supersedes: `ADR-0100, ADR-0104, ADR-0110, ADR-0117, ADR-0120; phần đường duyệt và nhóm xem Lưu trữ của ADR-0093; phần chạy tiếp yêu cầu cũ của ADR-0205; câu "Đơn đã có quỹ vẫn chi theo quỹ đó" của ADR 20261225-quy-rieng-cho-yeu-cau`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt TASK-CT-026 ngày 25/12/2026. Yêu cầu cũ đều là đơn thử và đã xóa ở dev và production.`

## Decision

1. Ở Ký văn bản, Đề xuất chủ trương và Khác, `signer = ceo` hiện là "Anh Quý", `signer = director` hiện là "Chị Hương", ở form, đường duyệt, trạng thái chờ và Cài đặt. Đây là chữ ghi cứng; khóa, cột và người giữ vị trí không đổi. Đơn mua và tạm ứng vẫn ghi "Sếp duyệt".
2. Bỏ mã của Đề nghị chi tiền, Phê duyệt thanh toán, Duyệt chủ trương, Đề nghị thanh toán, Trình ký và Khác kiểu cũ, cùng báo giá, nhóm hàng và người mua, loại tài nguyên, mức độ, người xử lý thay do người tạo chọn.
3. Bỏ vị trí Trưởng bộ phận mua, Kế toán tổng hợp và Thủ quỹ. Người chi là người giữ quỹ của đơn. Kế toán thanh toán và Kế toán trưởng ở lại Cài đặt trong nhóm "Đổi thưởng", vì Đổi thưởng đang dùng.
4. Lưu trữ, zip và xem mọi yêu cầu chỉ cho Admin (superuser) và người xem được báo cáo chi: CEO, Sếp duyệt, Kế toán BackOffice. Tài khoản phải đang hoạt động và còn làm việc. Người từng là Thủ quỹ, Kế toán thanh toán và Kế toán trưởng không có quyền này nhờ vị trí.
5. Yêu cầu chỉ chi từ quỹ có `scope = requests`.

## Consequences

- Không xóa bảng hay cột, không sửa file SQL đã có. Giá trị cũ trong ràng buộc của cơ sở dữ liệu còn nguyên.
- Lần lưu Người duyệt đầu tiên sẽ xóa các dòng còn lại của ba vị trí đã bỏ. Trước đó các dòng này bị bỏ qua.
- Người giữ vị trí đổi thì phải sửa chữ ghi cứng ở mã.
