# ADR 20261225-hcns-cung-theo-doi-don: Hai bạn Hành chính nhân sự cùng theo dõi mọi đơn, bỏ ô chọn

Thay phần "chọn người theo dõi" của ADR-0162 ngày 22/12: bỏ ô chọn Hành chính nhân sự trên form xin phép, mọi người trong danh sách theo dõi cùng xem, cùng nhận thông báo và cùng có quyền hủy đơn đã duyệt.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User (Product Owner)`
- Related source of truth: `apps/node-backend/packages/erp/src/leave_domain/`, `apps/mrerp/frontend/src/leave/LeaveWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần chọn người theo dõi trong ADR-0162 (22/12/2026)`
- Superseded by: `Không có`
- Status rationale: `User chốt hai bạn Hành chính nhân sự cùng theo dõi mọi đơn để không phải chọn một người và không sót thông báo.`

## Context

Trước đây mỗi đơn chỉ chọn một người theo dõi (`hr_follower_id`), dẫn đến bạn còn lại không thấy đơn trên màn hình Theo dõi, không nhận thông báo và không hủy giúp đơn đã duyệt được.

## Decision drivers

- Hai bạn Hành chính nhân sự cùng nắm mọi đơn nghỉ phép, đi muộn, về sớm, ra ngoài và làm remote.
- Giảm thao tác chọn trên form xin phép, không đổi cấu trúc bảng dữ liệu.
- Không mở rộng quyền duyệt đơn cho người chỉ theo dõi.

## Options considered

### Option A — Chọn 1 người theo dõi trên form (cũ)

- Mô tả: Form có combobox chọn 1 người HCNS, lưu vào `hr_follower_id`.
- Ưu điểm: Đã có sẵn.
- Nhược điểm: Bạn HCNS còn lại không thấy đơn, không nhận thông báo, không hủy giúp được.

### Option B — Mọi người trong danh sách HCNS cùng theo dõi, bỏ ô chọn (chọn)

- Mô tả: Xác định tập người theo dõi theo `hr_follower_options(người gửi)` (`leave_domain_hrfollower` còn làm việc và có quyền HR, fallback mọi người HCNS, luôn trừ người gửi). Form chỉ hiển thị tên dạng chỉ đọc.
- Ưu điểm: Không cần migration DB (`hr_follower_id` vẫn giữ giá trị mặc định cho tương thích); cả hai bạn đều thấy đơn, nhận thông báo và hủy được đơn đã duyệt.
- Nhược điểm: Không chọn riêng một người theo dõi cho từng đơn (đúng yêu cầu nghiệp vụ).

## Decision

1. Người theo dõi của một đơn là toàn bộ danh sách `hr_follower_options(người gửi)` từ `leave_domain/routing.ts` (không ghi cứng tên hay mã nhân viên).
2. Mọi người theo dõi đều thấy mọi đơn (`visible_leave_queryset`), có quyền hủy đơn đã duyệt (`can_cancel_request`, vẫn cần lý do và giới hạn ngày), và **không** có quyền duyệt.
3. Tạo đơn, xác nhận remote và hủy đơn đã duyệt gửi thông báo tới tất cả người theo dõi (mỗi người một lần, không gửi cho chính người vừa gửi/hủy).
4. `LeaveRequestSerializer` trả thêm `hr_follower_uuids` và `hr_follower_name` nối bằng `, `; form xin phép chỉ hiển thị tên dạng chỉ đọc và không gửi `hr_follower_uuid`.

## Consequences

### Positive

- Cả hai bạn HCNS cùng theo dõi, nhận thông báo và xử lý hủy đơn đã duyệt đồng nhất.
- Form xin phép gọn hơn, bỏ được một combobox.

### Negative / Trade-offs

- Cột `hr_follower_id` chỉ còn giữ giá trị mặc định để tương thích ngược, không phản ánh danh sách đầy đủ.
