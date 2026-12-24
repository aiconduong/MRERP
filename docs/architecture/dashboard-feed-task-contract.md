# Contract Tổng quan, Bảng tin và Công việc

Tài liệu này chịu trách nhiệm chính cho data/API/authorization contract của Dashboard, Feed và Task/Goal theo [ADR-0011](../decisions/0011-dashboard-feed-task-operational-baseline.md).

## Data ownership

**Đã chốt.** MRERP sở hữu Post, audience, Comment, Reaction, Notification, Goal, Task, Recurrence và metadata attachment của ba module. Identity vẫn sở hữu credential/session; People vẫn sở hữu Employee/Team/employment.

Các domain nằm trong cùng Django deployable và chỉ tham chiếu model qua ranh giới đã biết; không tạo database/product riêng.

## Authorization

- Gate chung: authenticated account hoạt động + Employee liên kết + employment `Thử việc` hoặc `Chính thức`.
- Feed: `view/add/comment/react/share`; official và moderation là capability riêng. Read query áp audience ở database. Share cần ACL của cả share và original.
- Task: áp [ma trận Task](task-authorization-matrix.md). Progress chỉ assignee sửa; definition do creator hoặc manager đúng scope sửa; transition fail-closed.
- Goal/Recurrence: Leader giới hạn Team đang lãnh đạo; CEO company scope với action capability.
- File download luôn đánh giá ACL của parent Post/Task; metadata API không chứa filesystem path.

## API v1

- Dashboard: `GET /api/v1/dashboard/`, `POST /notifications/{uuid}/read/`, `POST /notifications/read-all/`.
- App shell tái sử dụng chính các endpoint Dashboard trên cho notification center toàn cục; không thêm endpoint hoặc bảng notification thứ hai.
- Feed: list/create/retrieve/delete Post; comment, reaction, share, audience options và protected attachment download dưới `/api/v1/feed/`.
- Feed (ADR-0131): list nhận `?filter=official|team` trong phạm vi đã được xem (giá trị lạ trả 400); `GET /api/v1/feed/highlights/` trả sinh nhật tháng này (chỉ ngày/tháng) và người vào làm 30 ngày qua, chỉ nhân sự đang làm việc, cần `feed_domain.view_post`.
- Feed (ADR-0132): `PUT`/`DELETE /api/v1/feed/posts/{uuid}/pin/` cần `feed_domain.publish_official_post`, tối đa 3 bài ghim, bài ghim đứng đầu list; `PATCH /api/v1/feed/posts/{uuid}/` chỉ tác giả, chỉ `content`; bài trả `pinned`, `can_pin`, `can_edit`, `edited_at`.
- Feed (ADR-0198): `PUT posts/{uuid}/vote/`, `PUT`/`DELETE posts/{uuid}/save/`, `POST posts/{uuid}/seen/` (người đọc), `GET posts/{uuid}/seen/` và `POST posts/{uuid}/remind/` (cần `feed_domain.publish_official_post`), `GET fresh/?after=`, `GET comments/{uuid}/photo/`, list nhận `?filter=saved`; tạo bài nhận `mentions`, `poll`; bình luận nhận `mentions`, `sticker`, tệp `photo`.
- Feed (ADR-0135): khối Top doanh số đọc `/api/v1/rewards/ranking-snapshot/?kind=ads&sort=revenue` nếu có dữ liệu tháng, không thì `GET /api/v1/crm/rewards-leaderboard/?top=3` (tối đa 1 lần/giờ mỗi trình duyệt), chỉ khi có `rewards_domain.view_rewards`; lỗi thì ẩn khối.
- Task: list/create/patch Task, transition, attachment, Goal và Recurrence commands dưới `/api/v1/tasks/`.
- `GET /api/v1/tasks/tasks/assignment-options/` kiểm account/employment và capability `view_task` + `add_task`; chỉ trả UUID, tên/mã nhân sự, Team và tên Team của người nhận hợp lệ. Staff/HR chỉ có bản thân nếu thuộc Team; Leader có bản thân và nhân sự thuộc các Team đang lãnh đạo; CEO có company scope, loại bản thân. Nhân sự paused/terminated và người chưa có Team không xuất hiện. Danh sách Team để tạo Goal chỉ có Team đang lãnh đạo, hoặc các Team hoạt động với CEO.
- Task trả `can_edit`, `can_add_brief`, `can_add_evidence` từ cùng object rules hiện hữu; completed không có `can_edit`. Recurrence trả `can_manage` theo creator/company và action capability. Đây là gợi ý UI, endpoint mutation vẫn kiểm quyền độc lập.
- Contract chi tiết được sinh và validate tại `apps/mrerp/backend/openapi.yaml`.
- Error dùng envelope `code`, `detail`, `correlation_id`, `errors` tùy chọn và response header `X-Correlation-ID`.

## File contract

- Tối đa 5 file/parent, 10 MB/file.
- Cho JPEG, PNG, WebP, GIF, PDF, TXT, CSV, DOCX, XLSX, PPTX và ZIP.
- Chặn path traversal, extension/MIME mismatch, HTML, SVG, script, executable và signature cơ bản không hợp lệ.
- File lưu bằng UUID ngoài static root. Download dùng authenticated `FileResponse`, `Content-Disposition` an toàn, `nosniff` và `private, no-store`.
- Soft-deleted file purge sau 30 ngày. Persistent media volume phải nằm trong backup.

## Background processing

- Celery Beat phát lịch recurrence mỗi phút, deadline notification mỗi 15 phút và retention purge hằng ngày.
- Redis chỉ là broker; không cấu hình Celery result backend.
- Occurrence unique theo `(recurrence, scheduled_for)`. Monthly giữ anchor day và co về cuối tháng.
- Worker phục hồi backfill toàn bộ kỳ hợp lệ bị lỡ. Redis outage không chặn request CRUD.

## Data model chính

- Feed: `Post`, `PostAttachment`, `Comment`, `PostReaction`, `CommentReaction`.
- Dashboard: `Notification` với recipient, kind, target, read state và deduplication key.
- Work: `Goal`, `Task`, `TaskAttachment`, `Recurrence`; Task occurrence giữ series + scheduled time.
- Audit dùng `people_domain.AuditEvent` hiện hữu với before/after tối thiểu, không lưu file path hoặc nội dung file.
