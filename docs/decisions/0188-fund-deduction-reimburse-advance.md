# ADR-0188: Nối yêu cầu với quỹ, Đề nghị duyệt chi và Đề nghị tạm ứng

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User chốt 23/12/2026 và duyệt mẫu quy.html: thêm Đề nghị duyệt chi (reimburse), Đề nghị tạm ứng (advance) và tự động ghi sổ thu chi quỹ khi hoàn tất chi hoặc tạm ứng.`

## Context

- Sau [ADR-0186](0186-fund-ledger.md) (quỹ có sổ thu chi, được âm) và [ADR-0187](0187-request-kinds-and-limits.md) (loại yêu cầu mới và hạn mức), bước tiếp theo là nối trực tiếp các yêu cầu liên quan tiền vào sổ thu chi quỹ và bổ sung hai loại `reimburse` ("Đề nghị duyệt chi") và `advance` ("Đề nghị tạm ứng").

## Decision

1. **Hai loại mới**:
   - `reimburse` (`hr_check` → `boss` → `hr_pay`): bắt buộc tệp minh chứng; hạn mức bỏ `boss` là `500.000` (với người giữ `hr_buyer` hạn mức là `0` vì họ tự chi).
   - `advance` (`boss`): tệp tùy chọn; không bỏ `boss` theo tiền; người giữ vị trí `director` không được tạo (403).
2. **Chọn quỹ dùng được (`status = 'active'`, `deleted_at IS NULL`, `keeper_id` = người thao tác)**:
   - Tạo `buy_admin` (chọn "Quỹ chi") và tạo `advance` (chọn "Quỹ nhận"): bắt buộc có quỹ dùng được.
   - Duyệt `boss` của `advance`: Sếp chọn "Chuyển từ quỹ" (quỹ cấp, khác quỹ nhận).
   - Duyệt `hr_pay` (mọi loại có `hr_pay`): người chi chọn "Quỹ chi".
   - `fund_choices` (`{uuid, name, amount}`) chỉ trả cho người đang được quyết ở bước cần chọn quỹ; chi tiết trả `fund` và `source_fund` không kèm số dư.
3. **Ghi sổ thu chi tự động (`post_fund_entry`)**:
   - Trong cùng transaction khi `hr_pay` hoàn tất (`request_out`, `-paid_amount`), `buy_admin` thành `approved` (`request_out`, `-amount`), hoặc Sếp duyệt `advance` (`advance_out` `-amount` ở quỹ cấp và `advance_in` `+amount` ở quỹ nhận, khóa hai quỹ theo thứ tự `uuid`).
   - Ghi chú dòng sổ: `YC-xxxx · <tiêu đề>`; giữ nguyên dòng sổ nếu Admin xóa yêu cầu. Quỹ được phép âm.

## Security and authorization impact

- Kiểm tra quyền tạo `advance`, quyền giữ quỹ (`keeper_id`) sau khi `SELECT ... FOR UPDATE`, và ẩn `fund_choices` với người không được quyết ở server.

## Data and contract impact

- Bổ sung `'reimburse'`, `'advance'` vào `official_request_money_fields_v5` và cột `fund_id` trên `approval_domain_officialrequest` trong [erp-request-kinds.sql](../../apps/node-backend/schema/erp-request-kinds.sql).

## Validation

- Kiểm tra bằng `approval_domain/test_request_kinds.test.ts` (và suite `approval_domain` + `rewards_domain`), typecheck, lint và E2E `official-requests`.

## Documentation updates

- Cập nhật [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-23
- Bằng chứng/xác nhận: User duyệt mẫu `quy.html` và các mặc định ngày 23/12/2026 trong TASK-036.
