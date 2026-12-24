# ADR-0190: Góp ý — người xử lý không tự đóng, phải "Bắt đầu làm" rồi mới "Đã xong"

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `User`
- Related source of truth: `apps/node-backend/packages/erp/src/feedback_domain/views.ts`, `apps/node-backend/packages/erp/src/people_domain/permission_catalog.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0177 (một phần: quyền đóng/mở lại và bước Đã xong)`
- Superseded by: `Không có`
- Status rationale: `User chốt phương án B ngày 23/12/2026: "Đã xong" chưa đóng, người duyệt kiểm rồi đóng hoặc trả lại làm tiếp.`

## Context

- Theo [ADR-0177](0177-feedback-and-bug-reports.md), người có quyền xử lý (`HANDLE_FEEDBACK`) có thể bấm `done` ngay từ `approved` và tự đóng bài, đồng thời đóng/mở lại bài đã duyệt.

## Decision

1. Người chỉ có quyền xử lý (`HANDLE_FEEDBACK`) chỉ được `start` (khi `approved`, chưa đóng) và `done` (chỉ khi `in_progress`, chưa đóng); không còn quyền `close` và `reopen` (403).
2. Hành động `done` chuyển `status = 'done'` nhưng **giữ `closed_at = NULL`** (bài vẫn ở tab Đang mở để người duyệt nghiệm thu) và gửi thông báo `Góp ý #N chờ nghiệm thu` cho người gửi và người có `REVIEW_FEEDBACK` (trừ người thao tác).
3. Quyền `close` thuộc về người gửi khi bài còn `pending`, hoặc người có `REVIEW_FEEDBACK` khi bài đang `done` (nghiệm thu). Quyền `reopen` thuộc về người có `REVIEW_FEEDBACK` (và người gửi khi bài còn `pending` đã đóng).

### Cập nhật 24/12/2026

- Nhãn hiển thị: `done` chưa đóng hiện **Chờ nghiệm thu**; `done` đã đóng mới hiện **Đã xong** (ẩn badge `Đã đóng`).
- Nút thao tác: `done` là **Báo xong**; `close` khi `done` là **Duyệt hoàn thành** (`primary`); `reopen` khi `done` chưa đóng là **Làm lại**.
- Người duyệt **không còn** đóng được góp ý ở `pending` (của người khác), `approved`, `in_progress` (server trả 403).
- Thông báo: `done` gửi `Góp ý #N chờ nghiệm thu`; `close` sau `done` gửi `Góp ý #N đã hoàn thành` cho người gửi; `reopen` khi `done` chưa đóng gửi `Góp ý #N cần làm lại` cho người gửi và người có `HANDLE_FEEDBACK`.

## Security and authorization impact

- `canPerform` và `stateAllows` kiểm tra ở server, trả 403 khi người xử lý gọi `close`/`reopen` và 409 khi gọi `done` từ `approved`.

## Validation

- Cập nhật `feedback_domain/feedback.test.ts` và chạy `vitest` (`feedback_domain`, `people_domain/test_permission`), `tsc`, `oxlint`.
