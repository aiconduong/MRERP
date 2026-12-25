# ADR-0211: Tổng chi và danh sách chi trong tuần

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/views.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User đã duyệt bản mẫu phần 6 (màn 6a, 6b); đặc tả TASK-CT-018 đã duyệt ngày 25/12/2026.`

## Context

- Muốn biết tháng này chi bao nhiêu, ai chi, cho Team nào thì phải mở từng yêu cầu. Kế toán cần danh sách khoản đã chi mỗi tuần.

## Decision

1. Người xem: Sếp duyệt, CEO và Kế toán BackOffice. Người khác, kể cả Admin không giữ một trong ba vai này, không thấy menu và bị chặn ở server.
2. Tính yêu cầu thuộc 4 loại mua đã hoàn tất. Đã chi là số thực chi; yêu cầu chưa ghi số thực chi thì lấy số được duyệt. Ngày chi là ngày hoàn tất theo giờ Việt Nam. Không tính tạm ứng, vì đó là chuyển tiền giữa các quỹ.
3. **Tổng chi** theo tháng: xem theo Người tạo, Loại hoặc Team thụ hưởng, mỗi dòng có số đơn, tổng chi, số đơn chi trước và số đơn bill lệch, tổng chi lớn xếp trên. Yêu cầu cũ chưa có Team thụ hưởng là "Chưa ghi"; "Toàn công ty" là một dòng riêng.
4. **Chi trong tuần** từ thứ Hai đến Chủ nhật, mặc định tuần trước, tải được Excel cùng các cột.
5. Từ 08:00 thứ Hai, app báo CEO và Kế toán BackOffice một lần là có danh sách tuần trước. Worker dừng đúng thứ Hai thì báo khi chạy lại trong tuần đó. Tuần không có khoản nào thì không báo.

## Consequences

- Chỉ đọc, tính lại mỗi lần mở: yêu cầu bị Admin xoá hẳn thì số tháng cũ giảm theo.
- Đề nghị thanh toán và các loại yêu cầu cũ không nằm trong báo cáo này.
- Thông báo tuần mở màn Yêu cầu, chưa mở thẳng tab Chi trong tuần.

## Security and authorization impact

- Quyền kiểm ở server cho cả ba đường (`access.can_view_report`); tài khoản khoá hoặc nghỉ việc bị chặn.
- Trong Excel, tên người, Team, quỹ là ô chữ, nên chữ bắt đầu bằng `=`, `+`, `-`, `@` không thành công thức.

## Data and contract impact

- Không đổi bảng nào. API: xem [approval-contract.md](../architecture/approval-contract.md).
- Việc nền `approval_domain.weekly_report`, 5 phút một lần, lịch `approval-weekly-report`; chống báo trùng bằng khoá thông báo.

## Rollout and rollback

- Không cần SQL. Lên giữa tuần thì CEO và Kế toán nhận ngay một thông báo của tuần trước (nếu có khoản chi). Lui bản không để lại gì ngoài thông báo đã gửi.

## Validation

- `approval_domain/test_spending.test.ts`, `services/workers/src/schedules.test.ts`, `e2e/official-requests.spec.ts`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Bản mẫu phần 6 và đặc tả TASK-CT-018.
