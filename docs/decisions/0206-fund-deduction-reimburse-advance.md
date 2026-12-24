# ADR-0206: Nối yêu cầu với quỹ, khoản đã chi và Đề nghị tạm ứng

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Thay một phần bởi [ADR-0202](0202-fund-roles-and-director-rights.md) (quỹ con không âm) và [ADR-0203](0203-fund-per-request-kind.md) (quỹ và người chi của từng loại mua, quỹ cấp tạm ứng)`
- Status rationale: `User chốt 23/12/2026: thêm Đề nghị tạm ứng và tự ghi sổ thu chi quỹ khi chi hoặc tạm ứng. Ngày 24/12/2026: khoản đã chi trước là một lựa chọn của yêu cầu mua, không phải loại riêng. Trước khi gộp nhánh, ADR này mang số 0188.`

## Context

- Sau [ADR-0186](0186-fund-ledger.md) (quỹ có sổ thu chi, được âm) và [ADR-0205](0205-request-kinds-and-limits.md) (loại yêu cầu mới và hạn mức), bước tiếp theo là nối trực tiếp các yêu cầu liên quan tiền vào sổ thu chi quỹ và bổ sung loại `advance` ("Đề nghị tạm ứng").

## Decision

1. **Khoản đã chi và tạm ứng**:
   - Nhân sự đã tự chi thì chọn "đã chi" (`already_paid`) ngay trong yêu cầu mua, kèm bill mua. Không có loại "Đề nghị duyệt chi" riêng; đường duyệt và hạn mức theo ADR-0205, ở `hr_pay` HCNS trả lại tiền cho người tạo.
   - `advance` (`boss`): tệp tùy chọn; không bỏ `boss` theo tiền; người giữ vị trí `director` không được tạo (403).
2. **Chọn quỹ dùng được (`status = 'active'`, `deleted_at IS NULL`, `keeper_id` = người thao tác)**:
   - Tạo `advance` (chọn "Quỹ nhận"): bắt buộc có quỹ dùng được. Các loại khác không chọn quỹ khi tạo.
   - Duyệt `boss` của `advance`: Sếp chọn "Chuyển từ quỹ" (quỹ cấp, khác quỹ nhận).
   - Duyệt `hr_pay` (4 loại mua, gồm cả Đồ dùng hành chính): người chi chọn "Quỹ chi".
   - `fund_choices` (`{uuid, name, amount}`) chỉ trả cho người đang được quyết ở bước cần chọn quỹ; chi tiết trả `fund` và `source_fund` không kèm số dư.
3. **Ghi sổ thu chi tự động (`post_fund_entry`)**:
   - Trong cùng transaction khi `hr_pay` hoàn tất (`request_out`, `-paid_amount`) hoặc Sếp duyệt `advance` (`advance_out` `-amount` ở quỹ cấp và `advance_in` `+amount` ở quỹ nhận, khóa hai quỹ theo thứ tự `uuid`).
   - Ghi chú dòng sổ: `YC-xxxx · <tiêu đề>`; giữ nguyên dòng sổ nếu Admin xóa yêu cầu. Chỉ quỹ gốc được âm; quỹ khác thiếu tiền thì không chi được ([ADR-0202](0202-fund-roles-and-director-rights.md)).

## Security and authorization impact

- Kiểm tra quyền tạo `advance`, quyền giữ quỹ (`keeper_id`) sau khi `SELECT ... FOR UPDATE`, và ẩn `fund_choices` với người không được quyết ở server.

## Data and contract impact

- Bổ sung `'advance'` vào `official_request_money_fields_v5` và cột `fund_id` trên `approval_domain_officialrequest` trong [erp-request-kinds.sql](../../apps/node-backend/schema/erp-request-kinds.sql).

## Validation

- Kiểm tra bằng `approval_domain/test_request_kinds.test.ts` (và suite `approval_domain` + `rewards_domain`), typecheck, lint và E2E `official-requests`.

## Documentation updates

- Cập nhật [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-23
- Bằng chứng/xác nhận: User duyệt mẫu `quy.html` và các mặc định ngày 23/12/2026 trong TASK-036.
