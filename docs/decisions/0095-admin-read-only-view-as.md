# ADR-0095: Admin "xem như" người khác — chỉ xem

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng hỏi "khi đăng nhập vào tài khoản admin, có thể làm cái giống local là switch nhiều danh tính không" và chọn phương án "Chỉ xem như người đó" (19/11/2026).
- Related source of truth: [Identity và authorization](../architecture/identity-and-authorization.md)
- Related open decision: `Không có` (không phải break-glass; OD-03 giữ nguyên)
- Supersedes: `Không có`
- Superseded by: [ADR-0101](0101-admin-act-as-on-test-vps.md) (20/11/2026: làm được như người được chọn, ô chọn luôn hiện)

## Context

Bản local có nút chuyển vai trò, nhưng nút này chỉ bật ở mock identity và môi trường development. Trên hệ thống thật, Admin cần kiểm tra một nhân sự đang thấy gì (menu, quyền, dữ liệu) mà không phải biết mật khẩu của họ.

Nếu cho Admin thao tác thay người khác thì rủi ro cao, ví dụ duyệt tiền dưới tên người khác. Người dùng đã chọn mức **chỉ xem**.

## Decision

- **Ai dùng được:** chỉ tài khoản superuser ERP (Admin, ví dụ MRE0). Người được xem phải đang có tài khoản hoạt động và đang thử việc hoặc chính thức, và không phải chính Admin.
- **Cách hoạt động:** phiên đăng nhập vẫn là của Admin, và kiểm tra phiên native vẫn chạy trên tài khoản Admin. `identity_domain.view_as.ViewAsMiddleware` chỉ đổi người dùng hiển thị sang người được chọn.
- **Chỉ xem, do máy chủ chặn:**
  - Mọi phương thức ghi (POST/PUT/PATCH/DELETE) trả `403 view_as_read_only`, trừ hai thao tác "Thoát xem như" và đăng xuất.
  - Các cầu nối sang sản phẩm khác (`/api/v1/integrations/`, `/api/v1/people/access/crm/`) bị chặn. Lý do: thao tác ghi bên CRM không đi qua ERP.
- **Giới hạn:**
  - Tự hết sau 60 phút.
  - Tự dừng nếu Admin mất quyền superuser, hoặc người được xem bị khoá hoặc nghỉ việc.
- **Nhật ký:** ghi audit `identity.view_as.started` và `identity.view_as.ended` theo tài khoản Admin.
- **Giao diện:**
  - Nút "Xem như" chỉ hiện với Admin, mở hộp chọn nhân sự có ô tìm.
  - Trong lúc xem, băng vàng cố định ở đáy màn hình ghi "Đang xem như … — chỉ xem", kèm tài khoản thật và nút "Thoát xem như".
- **API:**
  - `GET /api/v1/auth/view-as/options/`;
  - `POST /api/v1/auth/view-as/` với `{employee_uuid}`;
  - `DELETE /api/v1/auth/view-as/`.
  - `GET /api/v1/auth/session/` có thêm `can_view_as` và `view_as`.

## Consequences

- Admin xem được dữ liệu cá nhân của người khác, trong phạm vi người đó tự xem được. Đây là quyền đọc mạnh, nên chỉ cấp superuser cho rất ít người.
- Nút chuyển vai trò ở local (mock identity) giữ nguyên, độc lập với tính năng này.
- **Rollback:** bỏ middleware khỏi `MIDDLEWARE`. Phiên đang xem sẽ tự trở về tài khoản Admin.
