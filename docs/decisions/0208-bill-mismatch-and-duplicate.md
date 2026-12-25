# ADR-0208: Bill lệch chờ Sếp duyệt, chặn dùng lại ảnh bill

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Một phần ADR-0205: luật "số thực chi không vượt số duyệt" ở bước chi`
- Superseded by: `Không có`
- Status rationale: `Theo đặc tả TASK-CT-013 đã duyệt (Status APPROVED) ngày 25/12/2026.`

## Context

- Theo [ADR-0205](0205-request-kinds-and-limits.md), người chi nhập số cao hơn số duyệt thì bị chặn, nhập thấp hơn thì qua luôn mà không ai xem.
- Không có gì ngăn một ảnh bill được dùng cho hai yêu cầu.

## Decision

Chỉ áp cho bốn loại mua.

1. **Bill lệch**: số thực chi khác số duyệt, cao hơn hoặc thấp hơn, thì người chi phải ghi lý do và đơn chờ Sếp duyệt. Đơn vẫn ở bước chi, chưa trừ quỹ, không thêm bước vào đường duyệt.
2. Trong lúc chờ, chỉ người giữ vị trí Sếp duyệt (không phải người chi) xử lý được, kể cả khi họ là người tạo đơn. Không huỷ đơn, xin tạm ứng hay chi lần hai được.
   - **Đồng ý**: trừ quỹ đúng số thực chi, sổ quỹ ghi tên người chi, đơn hoàn tất. Quỹ con thiếu tiền thì chưa đồng ý được, phải chuyển tiền vào quỹ trước; app không tự tạo tạm ứng.
   - **Trả lại người chi**: bắt buộc nhận xét. Đơn về lại người chi để chi lại, không về người tạo. Người chi thấy nhận xét này tới khi gửi lại, chi xong hoặc trả đơn về người tạo.
3. Sếp duyệt chính là người chi thì vẫn ghi lý do, và hoàn tất luôn. Chưa chọn Sếp duyệt trong Cài đặt thì không gửi được số lệch.
4. **Ảnh bill trùng**: một tệp bill đã dùng ở yêu cầu khác thì bị chặn, và lỗi chỉ nêu mã yêu cầu đó. Áp dụng khi tạo đơn đã chi, trình lại đơn đã chi và ở bước chi. Yêu cầu đã huỷ hoặc không duyệt thì nhả bill; yêu cầu bị trả về vẫn giữ. Gửi lại cùng bill trong chính đơn đó thì được.

## Consequences

- Chỉ bắt được đúng cùng một tệp (so SHA-256 nội dung). Chụp lại, cắt hoặc nén lại ảnh vẫn lọt.
- Bill gửi trước khi có luật này không có dấu SHA-256 nên không so được.
- Bill của lần bị trả lại vẫn nằm trong danh sách tệp của đơn.

## Security and authorization impact

- Người xử lý, quyền xem và các lệnh bị chặn đều kiểm ở server. Người chi xem được đơn mình đã gửi số lệch.
- Nhật ký: `approval.request.mismatch`, `approval.request.mismatch_returned`; `approval.request.approved_step` có `mismatch: true`.

## Data and contract impact

- [erp-request-mismatch.sql](../../apps/node-backend/schema/erp-request-mismatch.sql): `mismatch_pending`, `mismatch_reason`, `mismatch_by_id`, `mismatch_return_note` ở `approval_domain_officialrequest`; `bill_sha256` ở `approval_domain_requestfile`.
- API: xem [approval-contract.md](../architecture/approval-contract.md).

## Rollout and rollback

- Chạy `erp-request-mismatch.sql` sau `erp-request-beneficiary.sql`, trước khi máy chủ mới lên. File chỉ thêm cột và index nên bản cũ vẫn chạy được.
- Trước khi lui, xử hết đơn đang chờ bill lệch: bản cũ không hiểu trạng thái này và sẽ cho người chi chi lại.

## Validation

- `approval_domain/test_request_kinds.test.ts` và `approval_domain/test_auto_advance.test.ts`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Đặc tả TASK-CT-013.
