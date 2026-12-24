# ADR-0177: Góp ý & Báo lỗi (Feedback & Bug Reports)

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Chủ sản phẩm`
- Related source of truth: `docs/02-yeu-cau-san-pham.md`, `apps/node-backend/packages/erp/src/feedback_domain/views.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `[ADR-0190](0190-feedback-handler-cannot-close.md) (một phần: đóng/mở lại và bước Đã xong)`
- Status rationale: `Chủ sản phẩm đã duyệt phương án chia 3 đợt ngày 22/12/2026.`

## Context

Công ty chưa có kênh tập trung để nhân viên báo lỗi hoặc đề xuất cải thiện web trong hệ thống ERP.

- **Đã chốt:**
  - Mọi nhân sự đang làm việc (thử việc, chính thức) đều gửi được góp ý; tên người gửi công khai. **Đổi ngày 22/12/2026:** chỉ góp ý đã được duyệt (`approved`, `in_progress`, `done`) mới công khai với mọi người; bài `pending` và `rejected` chỉ người gửi và người có quyền Duyệt góp ý thấy (trả 404 với người khác). Bài `rejected` tự xóa hẳn (cùng bình luận, vote, tệp ảnh) sau 7 ngày kể từ lúc bị từ chối (`closed_at`).
  - Hai quyền mới trong ma trận phân quyền: **Duyệt góp ý** (`people_domain.review_feedback`, mặc định cấp cho CEO) và **Xử lý góp ý** (`people_domain.handle_feedback`, không cấp mặc định cho ai).
  - Duyệt / từ chối cần quyền Duyệt góp ý; chuyển Đang làm / Đã xong cần quyền Xử lý góp ý; từ chối bắt buộc ghi lý do và đóng bài; **đổi ngày 22/12/2026:** người gửi chỉ tự đóng/mở lại được bài của mình khi bài còn `pending` (từ `approved` trở đi chỉ người có quyền Xử lý góp ý mới đóng/mở lại được; bài `rejected` chỉ người có quyền duyệt mới mở lại được).
  - Chia 3 đợt: Đợt 1 (database, API, 2 quyền mới), Đợt 2 (màn danh sách, gửi góp ý, chi tiết), Đợt 3 (nút ▲ "Tôi cũng bị", ảnh đính kèm, thông báo).
- **Không làm trong phạm vi đợt 1:** giao diện frontend, nút ▲, ảnh đính kèm, thông báo, sửa/xóa góp ý hoặc bình luận, liên kết Quản lý Task, `@` người, nhãn tùy chỉnh.

## Decision drivers

- Minh bạch phản hồi nội bộ để tránh báo lỗi trùng lặp.
- Tách bạch quyền duyệt (CEO/người được ủy quyền) và quyền xử lý (kỹ thuật/vận hành) theo mô hình phân quyền hiện có (`auth_permission` + ma trận `people_domain_role`).
- Bảo đảm tính toàn vẹn trạng thái qua transaction (`FOR UPDATE`) và lưu vết đầy đủ trên cùng một luồng bình luận/hành động.

## Options considered

### Option A — Module `feedback_domain` trong MRERP Core, chia 3 đợt

- Mô tả: Tạo module `feedback_domain` với hai bảng `feedback_domain_issue` và `feedback_domain_comment`, API `/api/v1/feedback/`, và 2 quyền trên `people_domain.employee`.
- Ưu điểm: Tận dụng sẵn session, `get_actor_employee`, ma trận phân quyền và test harness PGlite.
- Nhược điểm: Chưa có UI ở đợt 1.
- Rủi ro: Thấp; dễ mở rộng thêm upvote/ảnh/thông báo ở đợt 2 và 3.
- Migration/rollback: File SQL idempotent `erp-feedback.sql`; rollback chỉ cần gỡ route và bảng mới nếu chưa có dữ liệu.

## Decision

Chọn **Option A**: triển khai `feedback_domain` trong MRERP Core (`apps/node-backend/packages/erp/src/feedback_domain/`) với schema `apps/node-backend/schema/erp-feedback.sql`, hai quyền `people_domain.review_feedback` và `people_domain.handle_feedback` trong `permission_catalog.ts`, triển khai theo 3 đợt bắt đầu từ Đợt 1 (database, API, quyền).

## Remaining open questions

- Chi tiết giao diện và luồng thông báo sẽ được chốt khi triển khai Đợt 2 và Đợt 3.

## Consequences

### Positive

- Nhân sự có kênh báo lỗi và đề xuất thống nhất với luồng trạng thái rõ ràng (`pending` → `approved` → `in_progress` → `done`, hoặc `rejected`).

### Negative / trade-offs

- Đợt 1 chỉ có API và quyền; người dùng cuối chưa thao tác được trên web cho tới Đợt 2.

### Risks and mitigations

- Tránh race condition khi nhiều người đổi trạng thái cùng lúc bằng `atomic()` và `SELECT ... FOR UPDATE`.

## Security and authorization impact

- Mọi endpoint yêu cầu đăng nhập và hồ sơ `employment_status` là `probation` hoặc `official` (fail-closed 403).
- Kiểm tra quyền duyệt/xử lý thực hiện ở server qua `ctx.user.hasPerm(...)`.
- Lưu nội dung dạng chữ thuần, không xử lý HTML.

## Data and contract impact

- MRERP Core sở hữu `feedback_domain_issue`, `feedback_domain_comment` và `feedback_domain_attachment`.
- API `/api/v1/feedback/` trả JSON chuẩn DRF-style của node-backend.
- **Ảnh đính kèm (đợt 3a):** bảng mới `feedback_domain_attachment` (`erp-feedback-attachments.sql`) lưu metadata ảnh gắn với góp ý hoặc bình luận; chỉ nhận `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, tối đa 5 ảnh/lần gửi và 5 MB/ảnh; mọi nhân sự đang làm việc (`probation`, `official`) được tải qua `protected_file_response` tại `/api/v1/feedback/attachments/<uuid>/download/`.
- **Nút ▲ "Tôi cũng bị" & thông báo (đợt 3b):**
  - Bảng `feedback_domain_vote` (`erp-feedback-votes.sql`, khóa chính `(issue_id, employee_id)`). Không tự ▲ bài của mình, không ▲ bài đã đóng; hỗ trợ sắp xếp `sort=new|votes`.
  - Thông báo trong web (`kind: 'feedback'`, `target_type: 'feedback'`, không tự gửi cho người thực hiện, gửi sau transaction):
    - Gửi mới → người có `REVIEW_FEEDBACK`.
    - `approve` → người gửi + người có `HANDLE_FEEDBACK`.
    - `reject` (kèm lý do), `start`, `done`, `close`, `reopen` → người gửi.
    - Bình luận → người gửi + những người đã bình luận trước đó.
    - ▲ không tạo thông báo.

## Rollout and rollback

- Chạy `erp-feedback.sql` (an toàn khi chạy lại nhiều lần).
- Rollback: tắt route `/api/v1/feedback/`.

## Validation

- Unit & integration test bằng Vitest + PGlite (`feedback.test.ts`, `test_permission_catalog.test.ts`, `test_role_matrix.test.ts`, `index.test.ts`).

## Documentation updates

- `AGENTS.md`, `docs/glossary.md`, `docs/decisions/0177-feedback-and-bug-reports.md`.

## Approval record

- Người chấp nhận: Chủ sản phẩm
- Ngày chấp nhận: 2026-12-22
- Bằng chứng/xác nhận: Đã duyệt chia 3 đợt trong phiên làm việc ngày 22/12/2026.
