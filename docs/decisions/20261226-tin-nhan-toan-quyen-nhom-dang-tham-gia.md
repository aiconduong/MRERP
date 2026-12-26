# ADR 20261226: Toàn quyền trong nhóm Tin nhắn đang tham gia

CEO, HCNS, Admin và người được cấp quyền làm được mọi việc trong các nhóm Tin nhắn mình đang ở, kể cả nhóm Toàn công ty.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/packages/erp/src/people_domain/permission_catalog.ts`, `apps/node-backend/schema/erp-chat-full-rights.sql`
- Related open decision: `Không có`
- Supersedes: `Phần "Nhóm Toàn công ty: chưa ai đổi" của ADR-0199 và ADR-0201`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 26/12/2026: "full quyền với tất cả các nhóm tham gia ( kể cả đổi biệt danh , các thứ các thứ ) thì 3 nhóm đối tượng trên + admin cũng được ( admin phải xem được tin nhắn )".`

## Context

Nhóm Toàn công ty khóa đổi tên, ảnh và giao diện với mọi người. MRE061 (Vận hành) cần đổi ảnh và hình nền của nhóm này nhưng không ai làm được.

## Decision

1. Thêm quyền `people_domain.manage_joined_chats` ("Toàn quyền trong nhóm đang tham gia"), nhóm Tin nhắn ở ma trận phân quyền, loại nhạy cảm.
2. Mặc định CEO và HCNS có quyền này; Admin có sẵn mọi quyền. Người khác (như MRE061) được cấp ở Quản trị hệ thống.
3. Người có quyền, trong nhóm mình đang ở:
   - Nhóm Toàn công ty: đổi tên, ảnh, màu, hình nền, kiểu chữ.
   - Nhóm tự lập: làm được việc của quản lý nhóm (mời ra, chỉ định hoặc gỡ quản lý, giải tán) dù không phải quản lý.
4. Biệt danh giữ như cũ: ai trong cuộc trò chuyện cũng đặt được.
5. Quyền này không mở cuộc trò chuyện mình không ở: vẫn trả "không tìm thấy" như ADR-0194. Admin đọc tin nhắn của các nhóm mình ở như mọi người (ADR 20261225).
6. Thành viên nhóm Team và nhóm Toàn công ty vẫn theo ERP.

## Consequences

- Giao diện nhóm Toàn công ty áp cho cả công ty; chỉ người có quyền đổi được.
- Người có quyền giải tán được nhóm tự lập mình đang ở; tin và tệp của nhóm đó mất theo, như khi quản lý nhóm giải tán.
- Cần chạy `erp-chat-full-rights.sql` trước khi máy chủ mới lên. Bản mã cũ không dùng quyền này nên chạy trước an toàn.
