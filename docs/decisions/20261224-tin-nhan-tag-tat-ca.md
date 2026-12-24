# ADR 20261224: Nhắc cả nhóm bằng @Tất cả trong Tin nhắn

Mọi nhóm trong Tin nhắn có `@Tất cả` (gõ `@all` cũng được); cả nhóm nhận thông báo, trừ người đã tắt thông báo nhóm đó.

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat-tag-all.sql`, `apps/mrerp/frontend/src/chat/ChatWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần "Chưa làm: nhắc cả nhóm" của ADR-0199`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu làm @all cho mọi nhóm và trả lời "Làm @all" cho đề xuất bên dưới ngày 24/12/2026.`

## Decision

1. Gõ `@` trong nhóm: dòng "Tất cả" đứng đầu danh sách. Gõ thẳng `@all` hoặc `@tất cả` (hoa thường đều được) rồi gửi cũng tính, tin hiện là `@Tất cả`.
2. Có ở nhóm tự lập, nhóm Team và nhóm Toàn công ty. Tin riêng hai người không có.
3. Ai trong nhóm cũng dùng được, kể cả nhóm Toàn công ty (người dùng đổi ngày 24/12/2026: "mở cho mọi người"; trước đó chỉ CEO và HR).
4. Mỗi tin `@Tất cả` là một thông báo "… đã nhắc cả nhóm" trên chuông và điện thoại, thay cho thông báo tin mới thường. Người đã tắt thông báo nhóm thì không nhận, nhưng vẫn thấy dấu @ trong danh sách. Nhắc đích danh vẫn tới người đã tắt thông báo, như ADR-0199.
5. Thu hồi tin thì hết nhắc. Chuyển tiếp chỉ mang chữ đi, không nhắc cả nhóm nơi nhận.

## Consequences

- Phải chạy `erp-chat-tag-all.sql` trước khi đổi bản máy chủ.
- Chưa giới hạn số lần nhắc cả nhóm.
