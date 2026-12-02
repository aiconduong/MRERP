# ADR-0101: "Xem như" của Admin dùng ERP như người được chọn, giống ô Vai trò ở local

- Status: `Accepted`
- Date: `2026-11-20`
- Deciders: Người dùng chốt ngày 20/11/2026:
  - "cái xem như đang rất tệ, chọn 1 danh tính là ko đổi được lại";
  - "hãy tìm y hệt cái xem như ở local, vì vps hiện tại chỉ để test, chưa triển khai toàn diện cho công ty";
  - chọn "Làm được như người đó" thay vì "Vẫn chỉ xem".
- Related source of truth: [Identity và authorization](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`. Đây không phải break-glass; OD-03 giữ nguyên.
- Supersedes: [ADR-0095](0095-admin-read-only-view-as.md), phần "chỉ xem" và phần ẩn nút chọn khi đang xem.
- Superseded by: `Không có`
- Status rationale: VPS hiện chỉ dùng để thử. Admin cần đổi danh tính qua lại để thử từng luồng, giống ô "Vai trò" ở local, kể cả thao tác như người đó.

## Decision

- Ô **Xem như** trên thanh trên cùng là một ô chọn giống ô "Vai trò" ở local. Ô này **luôn hiện** cho Admin (superuser), kể cả khi đang xem như người khác.
- Mục đầu tiên của ô là "Tài khoản của tôi". Admin đổi thẳng sang người khác, hoặc về tài khoản của mình, bất cứ lúc nào.
- Khi đã chọn một người, Admin **làm được mọi việc như người đó**: duyệt, tạo, sửa, và mở CRM. Máy chủ không còn chặn thao tác ghi, và không còn đóng cầu nối sang CRM.
- Phiên thật vẫn là của Admin:
  - Admin mất quyền superuser thì việc xem như kết thúc ngay;
  - quá 12 giờ thì tự về tài khoản Admin;
  - chỉ chọn được nhân sự đang làm việc và có tài khoản hoạt động.
- Mỗi lần đổi người được ghi `identity.view_as.started`. Mỗi lần về được ghi `identity.view_as.ended`.
- Trong lúc xem như, mọi dòng nhật ký hệ thống (`AuditEvent`) đều có thêm `acting_admin` là tên đăng nhập Admin. Mỗi thao tác ghi cũng được ghi log máy chủ kèm tên Admin.
- Dải vàng ở cuối màn hình ghi rõ đang dùng ERP như ai và tài khoản thật là ai, kèm nút "Về tài khoản của tôi".

## Consequences

- Thao tác làm trong lúc xem như mang tên người được chọn. Nhật ký vẫn truy ra được Admin qua `acting_admin`.
- Khi triển khai toàn công ty, cần quyết định lại có giữ quyền này không. Đó là một quyết định mới, không suy ra từ ADR này.
- Test `identity_domain.test_view_as` kiểm tra:
  - thao tác ghi đi qua và mang tên người được chọn;
  - nhật ký có `acting_admin`;
  - đổi thẳng sang người khác;
  - về tài khoản Admin;
  - chỉ Admin dùng được;
  - hết hạn hoặc mất superuser thì kết thúc.
