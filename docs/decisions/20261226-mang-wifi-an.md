# ADR 20261226: Mạng wifi ẩn ở Chấm công

Admin (superuser) thêm được một mạng wifi "ẩn" ở màn Mạng văn phòng: mạng đó vẫn cho mọi người chấm công (IP được gộp vào `clock_domain_office.ip_prefixes`) nhưng chỉ Admin thấy và sửa; HR, CEO và người khác không thấy, không sửa, không xoá, và nó không để lại dòng Nhật ký.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/mrerp/frontend/src/clock/ClockNetworks.tsx`, `apps/node-backend/schema/erp-network-hidden.sql`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng hỏi 26/12/2026 cách thêm cấu hình wifi không hiện trên frontend và chọn làm cách bền (cờ ẩn) thay vì chèn tay vào ip_prefixes (mong manh, bị ghi đè khi HR sửa danh sách).`

## Decision

1. Thêm cột `hidden boolean` cho `clock_domain_network`. Dòng `hidden = true` vẫn được gộp vào `ip_prefixes` khi đồng bộ, nên vẫn cho chấm công.
2. Màn Mạng văn phòng chỉ gửi mạng ẩn cho tài khoản Admin (cờ `can_hide`); HR/CEO không thấy trong danh sách, cũng không thấy IP đó ở phần "mạng nhân sự đã dùng".
3. Chỉ Admin tạo được mạng ẩn (cờ `hidden` từ người không phải superuser bị bỏ qua), và chỉ Admin sửa/xoá được (người khác nhận 404 như không có).
4. Thêm/sửa/xoá mạng ẩn không ghi `clock_domain_audit` (không dòng Nhật ký), như Admin sửa Bảng công im lặng.

## Consequences

- Dùng wifi ẩn để cho một địa điểm chấm công mà không lộ cho HR; quay lui bằng cách xoá dòng (Admin) hoặc bỏ cột.
- Chèn tay vào `ip_prefixes` vẫn bị ghi đè khi đồng bộ danh sách — cách ẩn này mới là cách giữ được.
- Không đổi cách tính công.
