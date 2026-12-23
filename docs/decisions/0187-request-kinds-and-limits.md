# ADR-0187: Loại yêu cầu mới, hạn mức và đường duyệt

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/models.ts`, `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0093, ADR-0100, ADR-0104, ADR-0117, ADR-0120 (cho yêu cầu tạo mới), và ADR-0110 (ở bước boss, hr_*, ceo của flow mới)`
- Superseded by: `Không có`
- Status rationale: `User chốt 23/12/2026: thay hẳn các loại yêu cầu cũ bằng 7 loại mới kèm hạn mức duyệt tự động bỏ bước Sếp duyệt và bước HCNS nhập số thực chi + bill.`

## Context

- Các luồng cũ (`purchase`, `payment`, `signature`, `other`) có nhiều bước trung gian và vẫn dùng `stand_in` / `handlers` khi thiếu vị trí.
- Hệ thống chuyển sang 7 loại yêu cầu mới chia 2 nhóm ("Liên quan tiền" và "Không liên quan tiền"), áp dụng hạn mức bỏ bước `boss` ("Sếp duyệt"), thêm vị trí `hr_buyer` ("HCNS mua hàng"), và bước `hr_pay` nhập `paid_amount` + bill chuyển khoản.
- Yêu cầu cũ đang dở tiếp tục chạy hết theo luồng cũ; chủ trương cũ (`purchase`) đã duyệt vẫn tạo được `payment` gắn `parent`.

## Decision

1. **7 loại mới và 4 flow**:
   - `buy_digital`, `buy_hard` (`buy_goods`): `leader` → `boss` → `hr_pay` (bắt buộc tệp bằng chứng).
   - `buy_device` (`buy_device`): `hr_check` → `boss` → `hr_pay`.
   - `buy_admin` (`buy_admin`, chỉ HCNS hoặc `hr_buyer` tạo): `boss`.
   - `doc_sign` (bắt buộc tệp văn bản), `proposal`, `general` (`internal`): `ceo` → `boss`.
2. **Hạn mức và bỏ bước**:
   - `LIMIT_STAFF = 500.000`, `LIMIT_LEADER = 1.000.000`.
   - Với `buy_digital`, `buy_hard`: Leader/Trưởng nhóm (nếu Team không có Leader) hoặc CEO/Admin có hạn mức `1.000.000`; người không có Team hoặc Team chưa có Leader/Trưởng nhóm có hạn mức `0` (luôn qua Sếp); còn lại `500.000`.
   - Với `buy_device`, `buy_admin`: hạn mức `500.000` cho mọi người.
   - Nếu `amount <= limit`, bỏ bước `boss` (`Trong hạn mức.`). `buy_admin` trong hạn mức tự duyệt (`approved`) ngay.
   - `hr_pay` thuộc `NEVER_SKIPPED` và người tạo giữ `hr_buyer` được tự thực hiện bước này.
   - Flow mới không nhận `stand_in`; thiếu `boss` (khi không bỏ), `hr_check`, `hr_pay`, `ceo` thì chặn gửi.
3. **Trả về, từ chối hẳn và thực chi `hr_pay`**:
   - Mọi bước của 4 flow mới đều trả về được (`reject`). Bước `leader`, `hr_check`, `boss`, `ceo` có thêm từ chối hẳn (`refuse`, bắt buộc lý do).
   - Bước `hr_pay` yêu cầu ít nhất 1 tệp bill (`is_bill = true`) và `1 <= paid_amount <= amount`.
4. **Thông báo và quyền xem**:
   - `director` thấy mọi `buy_*` và `internal` từ `boss`, có quyền Lưu trữ (`FINANCE`).
   - Kế toán BackOffice thấy mọi `buy_digital`, `buy_hard` và nhận thông báo `Thông tin YC-xxxx` cùng `director` khi `buy_digital`/`buy_hard` bỏ qua `boss` vì trong hạn mức.

## Security and authorization impact

- Kiểm tra quyền tạo `buy_admin`, quyền duyệt từng bước, giới hạn `paid_amount <= amount` và `visible_queryset` thực hiện hoàn toàn ở server.

## Data and contract impact

- Bảng `approval_domain_officialrequest` thêm cột `paid_amount` và ràng buộc `official_request_money_fields_v5`; `approval_domain_requestfile` thêm `is_bill` qua [erp-request-kinds.sql](../../apps/node-backend/schema/erp-request-kinds.sql).

## Validation

- Kiểm tra bằng `approval_domain/test_request_kinds.test.ts`, typecheck backend/frontend và lint frontend.

## Documentation updates

- Cập nhật [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-23
- Bằng chứng/xác nhận: Chốt phương án A và mẫu giao diện trong TASK-035.
