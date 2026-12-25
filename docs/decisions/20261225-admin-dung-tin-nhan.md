# ADR 20261225: Tài khoản quản trị dùng được Tin nhắn

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/packages/erp/src/chat_domain/chat.test.ts`
- Related open decision: `Không có`
- Supersedes: `Phần "tài khoản quản trị không mở được Tin nhắn" ở mục 5 của ADR-0194`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: "tôi muốn là admin cũng dùng được tính năng tin nhắn".`

## Context

ADR-0194 chặn tài khoản quản trị ở Tin nhắn và ẩn tài khoản này khỏi danh sách người để nhắn.

## Decision

1. Tài khoản quản trị dùng Tin nhắn bằng chính hồ sơ của nó như mọi người đang làm việc: nhắn riêng, tạo nhóm, được thêm vào nhóm, ở trong nhóm Toàn công ty.
2. Mọi người thấy tài khoản quản trị trong danh sách người để nhắn của Tin nhắn.
3. Giữ nguyên: chỉ thành viên đọc được cuộc trò chuyện. Tài khoản quản trị không đọc được tin của người khác.
4. Giữ nguyên: đang "xem với tư cách" người khác thì không mở được Tin nhắn.

## Consequences

- Tài khoản quản trị nhận thông báo của nhóm Toàn công ty, kể cả @Tất cả.
- Các màn khác vẫn ẩn tài khoản quản trị như trước.
- Không đổi dữ liệu, không SQL.
