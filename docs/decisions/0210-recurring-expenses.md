# ADR-0210: Khoản chi định kỳ

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User đã duyệt bản mẫu phần 5 (màn 5a, 5b); đặc tả TASK-CT-017 đã duyệt ngày 25/12/2026.`

## Context

- Gói AI, domain, email phải trả mỗi tháng hoặc mỗi năm. Mỗi kỳ lại tạo và duyệt lại một yêu cầu giống hệt.

## Decision

1. Tạo yêu cầu Nguyên liệu hoặc Khoản khác **chưa chi** thì chọn được Lặp lại: Không, Hằng tháng, Hằng năm.
2. Khoản chỉ bắt đầu chạy khi yêu cầu gốc đã chi xong. Yêu cầu gốc bị huỷ hoặc từ chối hẳn thì không chạy.
3. Hạn mỗi kỳ là ngày cần của yêu cầu gốc cộng số tháng hoặc số năm, giữ ngày gốc; tháng không có ngày đó thì lấy ngày cuối tháng (31/01 → 28/02 → 31/03).
4. Trước hạn 5 ngày, app tạo yêu cầu của kỳ, **đứng thẳng ở bước chi**. Các bước trước ghi bỏ qua với lý do "Khoản định kỳ đã duyệt.". Chép loại, người tạo, Team, nội dung, quỹ, người nhận, Team thụ hưởng, VAT. Mỗi kỳ đúng một yêu cầu; worker dừng vài kỳ thì lúc chạy lại tạo đủ.
5. Số tiền là số thực chi của kỳ gần nhất đã chi xong. Giá đổi thì đi luật bill lệch ([ADR-0208](0208-bill-mismatch-and-duplicate.md)). Quỹ thiếu tiền thì tự tạm ứng ([ADR-0204](0204-auto-advance.md)).
6. Dừng: người tạo, người chi hiện tại của quỹ hoặc Sếp duyệt. Yêu cầu đã tạo giữ nguyên; không mở lại được. Yêu cầu của một kỳ bị huỷ hoặc từ chối không dừng khoản.
7. Người tạo không còn làm việc thì khoản tự dừng và báo Sếp duyệt. Quỹ không dùng được thì vẫn tạo yêu cầu và báo Sếp duyệt.
8. Danh sách "Khoản định kỳ" chỉ có khoản đang chạy: người tạo thấy khoản của mình, người giữ quỹ thấy khoản trừ quỹ mình, Sếp duyệt, CEO, Admin và Kế toán BackOffice thấy tất cả.

## Consequences

- Kỳ sau không ai duyệt lại; người chi và nút Dừng là chỗ kiểm soát.
- Yêu cầu gốc chi trễ hơn một kỳ thì các kỳ đã tới hạn được tạo ngay sau khi chi.
- Admin xoá hẳn yêu cầu gốc thì khoản định kỳ mất theo; yêu cầu các kỳ đã tạo vẫn còn.

## Security and authorization impact

- Quyền xem và quyền dừng kiểm ở server (`access.recurring_scope`, `access.can_stop_recurring`). Không thấy khoản thì 404, thấy mà không được dừng thì 403.
- Worker không có người đăng nhập: nhật ký và quyết định bỏ qua đứng tên người tạo. Nhật ký dừng: `approval.recurring.stopped`.

## Data and contract impact

- [erp-request-recurring.sql](../../apps/node-backend/schema/erp-request-recurring.sql): bảng `approval_domain_recurring`; cột `recurring_id` ở `approval_domain_officialrequest`, unique theo `(recurring_id, due_date)`.
- Việc nền `approval_domain.create_recurring`, 5 phút một lần, lịch `approval-recurring`.
- API: xem [approval-contract.md](../architecture/approval-contract.md).

## Rollout and rollback

- Chạy `erp-request-recurring.sql` sau `erp-request-mismatch.sql`, trước khi máy chủ và worker mới lên. File chỉ thêm nên bản cũ vẫn chạy được.
- Lui bản thì không tạo kỳ mới. Lên lại thì các kỳ bị lỡ được tạo bù; khoản nào không muốn bù thì dừng ngay sau khi lên.

## Validation

- `approval_domain/test_recurring.test.ts`, `services/workers/src/schedules.test.ts`, `e2e/official-requests.spec.ts`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Bản mẫu phần 5 và đặc tả TASK-CT-017.
