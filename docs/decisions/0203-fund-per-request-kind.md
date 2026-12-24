# ADR-0203: Mỗi loại mua trừ đúng một quỹ, người giữ quỹ đó chi

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: `apps/node-backend/packages/erp/src/approval_domain/services.ts`, `apps/node-backend/packages/erp/src/approval_domain/access.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0201 (một phần: HCNS chọn quỹ lúc chi, quỹ cấp tạm ứng phải do Sếp duyệt giữ)`
- Superseded by: `Không có`
- Status rationale: `Sơ đồ luồng Yêu cầu (phần 2) giao trong TASK-CT-005 ngày 24/12/2026: mỗi loại chi trừ đúng một quỹ và người giữ quỹ đó chi; thiết bị thì HCNS đi mua.`

## Context

- Theo [ADR-0201](0201-fund-deduction-reimburse-advance.md), HCNS chi mọi loại mua và chọn quỹ mình giữ ngay lúc chi, nên một loại chi có thể trừ nhiều quỹ khác nhau.
- [ADR-0202](0202-fund-roles-and-director-rights.md) đã cho quỹ vai trò gốc, nguyên liệu, hành chính.

## Decision

1. **Quỹ của đơn mua** (`fund_id`), theo người tạo ([ADR-0200](0200-request-kinds-and-limits.md)) và loại:

   | Người tạo | Loại | Quỹ | Khi nào ghi |
   | :-- | :-- | :-- | :-- |
   | Không phải Sếp duyệt | Nguyên liệu | quỹ nguyên liệu | lúc tạo |
   | Không phải Sếp duyệt | Đồ dùng hành chính | quỹ hành chính | lúc tạo |
   | Không phải Sếp duyệt | Thiết bị | quỹ gốc | lúc tạo |
   | Nhân sự, Leader | Khoản khác | HCNS chọn, không được chọn quỹ gốc | khi duyệt bước HCNS kiểm tra |
   | HCNS | Khoản khác | người tạo chọn, không được chọn quỹ gốc | lúc tạo |
   | Sếp duyệt | cả 4 loại | người tạo chọn, kể cả quỹ gốc | lúc tạo |

   Quỹ chọn được phải đang dùng và có người giữ đăng nhập được. Đổi vai trò quỹ về sau không đổi quỹ của đơn đã tạo.
2. **Quỹ theo vai trò chưa sẵn** thì không tạo được loại đó, máy chủ báo rõ thiếu quỹ nào; loại khác vẫn tạo được. Quỹ gốc không cần người giữ, vì HCNS mua thiết bị.
3. **Người chi** ở bước `hr_pay` là người đang giữ quỹ của đơn. Ngoại lệ: Thiết bị do người khác Sếp duyệt tạo thì HCNS mua hàng chi. Đổi người giữ khi đơn đang chờ thì người mới chi. Người tạo đồng thời là người chi thì vẫn chi được. Không ai chi thay.
4. **Bước chi không nhận quỹ nữa**: trừ thẳng quỹ của đơn; quỹ phải đang dùng và đủ tiền.
5. **Tạm ứng**: Sếp duyệt lấy tiền từ bất kỳ quỹ đang dùng nào trừ quỹ nhận, không cần tự giữ quỹ đó.
6. **Quyền xem**: người giữ quỹ không cần giữ vị trí nào vẫn thấy, mở và chi đơn đang chờ mình, và vẫn mở được đơn mình đã chi. HCNS mua hàng không còn thấy Nguyên liệu và Đồ dùng hành chính chỉ vì đơn tới bước chi.

## Trade-offs và giới hạn

- Tên khoá bước vẫn là `hr_pay` để không đổi dữ liệu và API; chỉ nhãn bước đổi.
- Đơn mua tạo trước quyết định này chưa có quỹ thì không chi được: người tạo huỷ rồi tạo lại.
- Quỹ thiếu tiền thì bước chi bị từ chối. Tự tạm ứng khi quỹ thiếu làm ở task sau.

## Security and authorization impact

- Máy chủ tính người chi từ quỹ ở mỗi lần duyệt. Danh sách quỹ để chọn chỉ kèm số dư khi người xem được xem quỹ đó (`amount` là `null` nếu không).

## Data and contract impact

- Không có SQL mới. `form-options/` thêm `create_fund_choices`; `fund_choices` ở chi tiết chỉ còn ở bước HCNS kiểm tra của Khoản khác và bước duyệt tạm ứng; `decide/` ở `hr_pay` từ chối `fund_uuid`.

## Validation

- `approval_domain/test_request_kinds.test.ts`, `rewards_domain/test_funds.test.ts` và typecheck backend.

## Documentation updates

- Cập nhật [ADR-0201](0201-fund-deduction-reimburse-advance.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-24
- Bằng chứng/xác nhận: đặc tả TASK-CT-005 ở trạng thái `APPROVED`.
