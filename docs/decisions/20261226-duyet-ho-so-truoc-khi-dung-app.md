# Hồ sơ phải được HCNS duyệt một lần thì mới dùng được app

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/schema/erp-profile-approval.sql`, `apps/node-backend/packages/erp/src/people_domain/profile_approval.ts`, `apps/node-backend/packages/erp/src/platform/identity.ts`, `apps/mrerp/frontend/src/profile/RequiredProfile.tsx`, `apps/mrerp/frontend/src/people/ProfileApprovals.tsx`
- Related open decision: `Không có`
- Supersedes: `ADR-0163 điểm 3 (xác nhận một lần nhưng các menu khác vẫn bấm được)`
- Superseded by: `Không có`
- Status rationale: `Người dùng 26/12/2026: "các thông tin cá nhân buộc phải điền đầy đủ", "thêm ô HCNS duyệt", "bắt buộc phải cập nhật tất cả sau đó tickbox đã xong + HCNS duyệt thì mới được dùng app", "toàn bộ chỉ cần làm 1 lần duy nhất"; chọn một trong hai HCNS duyệt là đủ và khóa hết trong lúc chờ; duyệt mockup duyet-ho-so: "Duyệt, làm thật".`

## Context

Từ ADR-0163 mỗi người xác nhận hồ sơ một lần, nhưng hồ sơ thiếu vẫn xác nhận được và không ai kiểm lại. Nhiều hồ sơ vì vậy còn thiếu, nhất là ảnh QR ngân hàng.

## Decision

1. Bắt buộc đủ 8 mục: họ tên, ngày sinh, số điện thoại, email, địa chỉ, ngân hàng, số tài khoản, ảnh QR ngân hàng. Thiếu một mục thì không gửi được.
2. Thứ tự: điền đủ → tích "Tôi đã kiểm tra và xác nhận đúng" → HCNS duyệt → app mở. Chỉ làm một lần; sau khi đã duyệt, sửa hồ sơ không bị khóa lại.
3. Trong lúc chưa được duyệt, app chỉ có màn hồ sơ và nút Đăng xuất, kể cả Chấm công cũng khóa. Máy chủ từ chối mọi API khác (`profile_approval_required`), CRM cũng vậy vì CRM hỏi quyền qua ERP.
4. Người duyệt là danh sách HCNS theo dõi đơn nghỉ (`leave_domain_hrfollower`), không ghi mã người trong code. Một người duyệt là đủ. Danh sách trống thì mọi người có quyền Nghiệp vụ HCNS duyệt được.
5. HCNS duyệt từng người hoặc cả loạt ở Nhân sự → Duyệt hồ sơ, hoặc trả lại kèm lý do. Trả lại thì nhân sự sửa và gửi lại.
6. CEO, Admin và chính các HCNS duyệt không bị khóa, để luôn có người mở được cho người khác.
7. Ai đã xác nhận từ trước và đủ 8 mục thì vào thẳng Chờ duyệt. Đã xác nhận nhưng còn thiếu thì phải điền nốt rồi gửi.

## Trade-offs và giới hạn

- Ngày đầu áp dụng, mọi người đều khóa cho tới khi HCNS duyệt, nên không chấm công được. Nên đổi bản ngoài giờ làm.
- HCNS chưa có thông báo khi có hồ sơ mới; số đang chờ hiện trên tab Duyệt hồ sơ.
- Đăng nhập giả lập ở máy lập trình (`mock`) không bị khóa.

## Vận hành

Chạy `erp-profile-approval.sql` trên `mrerp_node` trước khi đổi backend, rồi đổi backend, sau đó đổi giao diện.
