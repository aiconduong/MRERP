# ADR 20261225-gop-y-dong-va-xin-mo-lai: Góp ý đã đóng thì khoá bình luận, muốn làm tiếp phải xin mở lại

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User (Product Owner)`
- Related source of truth: `apps/node-backend/packages/erp/src/feedback_domain/views.ts`, `apps/mrerp/frontend/src/feedback/FeedbackWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `ADR-0177 (một phần: bình luận khi góp ý đã đóng, người nhận thông báo bình luận)`; bổ sung `ADR-0190`
- Superseded by: `Không có`
- Status rationale: `User duyệt ngày 25/12/2026.`

## Context

Theo [ADR-0177](0177-feedback-and-bug-reports.md), góp ý đã đóng vẫn bình luận được, nhưng thông báo bình luận chỉ tới người gửi và người đã bình luận. Người xử lý không được báo nên bỏ sót.

## Decision

1. Góp ý đã đóng không nhận bình luận, trả lời hay ảnh của bất kỳ ai (409 `Góp ý đã đóng`). Bình luận cũ vẫn đọc được.
2. **Xin mở lại** (`ask_reopen`): chỉ khi góp ý `done`, đã đóng và chưa có yêu cầu đang chờ. Ai xem được góp ý đều gửi được, bắt buộc lý do; người có `REVIEW_FEEDBACK` không cần xin vì họ mở thẳng. Góp ý vẫn đóng.
3. **Từ chối mở lại** (`deny_reopen`): chỉ người có `REVIEW_FEEDBACK`, chỉ khi có yêu cầu đang chờ, bắt buộc lý do. Góp ý vẫn đóng, sau đó được xin lại.
4. "Đang chờ mở lại" không có cột riêng: là khi hành động mới nhất trong Lịch sử xử lý là `ask_reopen`. API trả `reopen_pending`.
5. Các đường `reopen` của ADR-0190 giữ nguyên. Góp ý bị từ chối thì khoá và không xin mở lại được.
6. Thông báo (không gửi cho người thực hiện, mỗi người một lần):
   - Bình luận: người gửi, người đã bình luận, người có hành động trong Lịch sử xử lý và mọi người có `HANDLE_FEEDBACK`. Góp ý chưa công khai (`pending`, `rejected`) chỉ báo người gửi và người duyệt, không báo người xử lý.
   - `ask_reopen`: người duyệt và người xử lý. `deny_reopen`: người xin.
   - `reopen` góp ý `done` đã đóng: người gửi, những người đã xin kể từ lần đóng gần nhất và người xử lý.
7. Bấm thông báo góp ý mở đúng góp ý đó qua `?feedback=<uuid>`, kể cả góp ý đang đóng.

## Security and authorization impact

- Quyền và trạng thái kiểm ở server trong transaction đã khoá góp ý: người không xem được nhận 404, thiếu quyền 403, sai trạng thái 409.

## Data and contract impact

- `erp-feedback-reopen-request.sql` chỉ nới CHECK của `feedback_domain_comment.action`, chạy lại nhiều lần được. Phải chạy trước khi lên bản server mới.
- Rollback: bản server cũ vẫn chạy với CHECK mới. Không đặt lại CHECK cũ khi đã có dòng `ask_reopen` / `deny_reopen`.

## Validation

- `feedback_domain/feedback.test.ts`, `e2e/feedback-reopen.spec.ts`.
