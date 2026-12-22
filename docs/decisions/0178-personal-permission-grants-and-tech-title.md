# ADR-0178: Chức danh Tech và quyền cấp riêng cho từng người

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Chủ sản phẩm`
- Related source of truth: `apps/node-backend/packages/erp/src/people_domain/grant_services.ts`, `apps/node-backend/packages/erp/src/people_domain/job_titles.ts`
- Related open decision: `Không có`
- Supersedes: `Một phần ADR-0161 (phần không cấp quyền riêng từng người)`
- Superseded by: `Không có`
- Status rationale: `Chủ sản phẩm chốt ngày 22/12/2026: giữ ma trận vai trò nhưng cho phép cấp thêm quyền riêng từng người (có hạn, thu hồi mềm) và thêm chức danh Tech cho Team EDU.`

## Context

Ma trận phân quyền ([ADR-0161](0161-admin-panel-permission-matrix.md)) cấp quyền theo vai trò (cấp bậc, chức danh, vai trò thêm) và trước đây không chọn cấp quyền riêng từng người. Thực tế vận hành cần:

1. Thêm chức danh **Tech** cho nhân sự kỹ thuật thuộc Team `EDU` (mặc định có quyền `people_domain.handle_feedback`, không ghép đôi chức danh).
2. Cho phép cấp thêm quyền riêng cho từng nhân sự (có thể đặt ngày hết hạn hoặc vô thời hạn, thu hồi mềm) mà không phải tạo vai trò thêm cho các trường hợp cá biệt.

## Decision

1. **Chức danh Tech:**
   - Thêm `TECH = 'Tech'` trong `job_titles.ts`, chỉ xuất hiện trong `job_title_options` khi Team của nhân sự có `code` (viết hoa) là `EDU`.
   - Thêm `title:Tech` vào `SEED` của `roles.ts` (trước `extra:admin`) với quyền `people_domain.handle_feedback`.
   - File `erp-tech-title.sql` chỉ chèn `title:Tech` và gắn nhóm `Role · Tech` khi `people_domain_role` đã có dòng (ma trận đã bật).
2. **Quyền cấp riêng từng người (`people_domain_permissiongrant`):**
   - Lưu tại bảng `people_domain_permissiongrant` (`erp-permission-grants.sql`); thu hồi đặt `revoked_at` (không xóa dòng).
   - Một quyền riêng chỉ có hiệu lực khi `revoked_at IS NULL`, `expires_at IS NULL OR expires_at > now()`, nhân sự đang `probation`/`official` và tài khoản `is_active`.
   - Được tính đồng nhất tại `loadPermissions` (qua `registerPermissionSource` trong `@mrerp/core`, không đưa tên bảng ERP vào `core`), `explicit_permission_sql`, `employees_with_permission_sql` và `is_protected_person`.
   - Ngoại lệ: `ensure_someone_manages` không tính quyền riêng để tránh quyền có hạn trở thành người giữ cuối cùng.
   - Không có phạm vi "Team mình/toàn công ty" khi cấp (đã là mã quyền riêng trong `PERMISSION_CATALOG`). Quyền cấp thẳng kiểu cũ trong `auth_user_user_permissions` không quản lý ở đây.
   - Khi cho nghỉ việc (`terminate`) hoặc bàn giao tài khoản, mọi quyền riêng đang hiệu lực của người cũ bị thu hồi tự động trong cùng transaction; tạm nghỉ (`pause`) chỉ làm mất hiệu lực tạm thời trong lúc nghỉ.

## Consequences

- Kiểm soát được người được cấp quyền tạm thời hoặc cá biệt có audit (`people.access.grant_added`, `people.access.grant_revoked`).
- Giao diện quản trị quyền riêng sẽ triển khai ở đợt sau.
