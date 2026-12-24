# ADR-0202: Vai trò của quỹ, chỉ Sếp duyệt thay đổi quỹ, quỹ con không âm

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/funds.ts`, `apps/node-backend/packages/erp/src/rewards_domain/fund_ledger.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0169 (một phần: ai được thêm, sửa, xoá quỹ), ADR-0186 (một phần: quỹ được âm, sửa thẳng số còn lại)`
- Superseded by: `Không có`
- Status rationale: `Sơ đồ luồng Yêu cầu (phần 2) giao trong TASK-CT-004 ngày 24/12/2026: chỉ Sếp duyệt tạo, phân bổ, chuyển và điều chỉnh quỹ; quỹ con không được âm, riêng quỹ gốc được âm.`

## Context

- Theo [ADR-0169](0169-reward-funds.md) và [ADR-0186](0186-fund-ledger.md), CEO, HCNS, Kế toán, Leader BackOffice và Sếp duyệt đều thêm, sửa, xoá được quỹ; số còn lại sửa thẳng được và quỹ nào cũng được âm.
- Luồng Yêu cầu cần mỗi loại chi trừ đúng một quỹ. Vì vậy hệ thống phải biết quỹ nào giữ vai trò gì, và số dư phải tin được.

## Decision

1. **Vai trò của quỹ** (`role`): `root` (quỹ gốc), `material` (nguyên liệu), `admin` (hành chính) hoặc để trống. Mỗi vai trò chỉ một quỹ chưa xoá.
2. **Quyền**:
   - Xem không đổi: CEO, HCNS / Kế toán / Leader BackOffice và Sếp duyệt xem mọi quỹ; người giữ quỹ xem quỹ mình.
   - Thay đổi (tạo, sửa, xoá, chuyển, điều chỉnh): **chỉ người giữ vị trí Sếp duyệt** (`director`). Người khác, kể cả CEO, nhận 403. Mỗi quỹ trả `can_edit` để màn hình biết.
   - Danh sách phạt đi muộn giữ quyền xem như cũ.
3. **Số dư chỉ đổi qua sổ**: quỹ mới luôn bằng 0; tạo và sửa quỹ không đổi được số dư. Còn hai thao tác tay:
   - **Chuyển** (`POST funds/transfer/`, cũng dùng để phân bổ): hai quỹ đang dùng, bắt buộc ghi chú, ghi hai dòng `transfer_out` / `transfer_in` trong một giao dịch.
   - **Điều chỉnh** (`POST funds/<uuid>/adjust/`): bắt buộc ghi chú và một chứng từ (PNG, JPG, WebP hoặc PDF, tối đa 5 MB), ghi dòng `adjust`. Ai xem được sổ thì xem được chứng từ.
4. **Quỹ con không âm**: lệnh trừ tiền làm số dư dưới 0 bị từ chối ("Quỹ không đủ số dư."), trừ quỹ `root` và bút toán đính chính phạt đi muộn. Quỹ đang âm từ trước vẫn nhận tiền vào được. Luật này áp cho cả bước chi và tạm ứng của Yêu cầu ([ADR-0206](0206-fund-deduction-reimburse-advance.md)).
5. **Xoá quỹ** bị từ chối khi quỹ đang giữ vai trò, số dư khác 0, hoặc còn yêu cầu đang duyệt (`in_review`) trỏ tới quỹ.

## Trade-offs và giới hạn

- Chưa ai giữ vị trí Sếp duyệt thì không ai thay đổi được quỹ; CEO chọn người ở Cài đặt Yêu cầu.
- Không có ràng buộc số dư ở CSDL vì có thể đang có quỹ âm; máy chủ kiểm khi ghi sổ, sau khi khoá dòng quỹ.
- Dòng sổ `manual` ("Sửa tay") chỉ còn ở dữ liệu cũ.
- Chọn quỹ theo loại yêu cầu và giao diện làm ở các task sau.

## Security and authorization impact

- Máy chủ kiểm vị trí ở từng lệnh ghi; `can_edit` chỉ phục vụ hiển thị. Mỗi thao tác ghi một dòng nhật ký.

## Data and contract impact

- `apps/node-backend/schema/erp-fund-roles.sql`: cột `role` và unique index ở `rewards_domain_fund`; ba loại dòng sổ mới và hai cột chứng từ ở `rewards_domain_fundentry`. Chạy lại được nhiều lần.

## Validation

- `rewards_domain/test_funds.test.ts`, `approval_domain/test_request_kinds.test.ts` và typecheck backend.

## Documentation updates

- Cập nhật [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-24
- Bằng chứng/xác nhận: đặc tả TASK-CT-004 ở trạng thái `APPROVED`.
