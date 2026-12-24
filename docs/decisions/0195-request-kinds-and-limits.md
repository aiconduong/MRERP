# ADR-0195: Loại yêu cầu mới, hạn mức và đường duyệt

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/models.ts`, `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `ADR-0093, ADR-0100, ADR-0104, ADR-0117, ADR-0120 (cho yêu cầu tạo mới), và ADR-0110 (ở bước boss, hr_*, ceo của flow mới)`
- Superseded by: `Không có`
- Status rationale: `User chốt 23/12/2026 thay các loại yêu cầu cũ bằng loại mới kèm hạn mức; ngày 24/12/2026 chốt lại đường duyệt theo sơ đồ mới. Trước khi gộp nhánh, ADR này mang số 0187.`

## Context

- Các luồng cũ (`purchase`, `payment`, `signature`, `other`) có nhiều bước trung gian và vẫn dùng `stand_in` / `handlers` khi thiếu vị trí.
- Hệ thống chuyển sang loại yêu cầu mới chia 2 nhóm (có tiền và không có tiền), áp dụng hạn mức bỏ bước `boss` ("Sếp duyệt"), thêm vị trí `hr_buyer` ("HCNS mua hàng"), và bước `hr_pay` nhập `paid_amount` + bill chuyển khoản.
- Nhân sự đã tự chi trước và nhân sự chưa chi đi chung một luồng, chỉ khác ở bước chuyển tiền.
- Yêu cầu cũ đang dở tiếp tục chạy hết theo luồng cũ; chủ trương cũ (`purchase`) đã duyệt vẫn tạo được `payment` gắn `parent`.

## Decision

1. **Loại và luồng** (luồng cố định theo loại):

   | Loại | Nhãn | Các bước |
   | :-- | :-- | :-- |
   | `buy_material` | Nguyên liệu | `leader` → `boss` → `hr_pay` |
   | `buy_device` | Thiết bị | `hr_check` → `boss` → `hr_pay` |
   | `buy_admin` | Đồ dùng hành chính | `boss` → `hr_pay` |
   | `buy_other` | Khoản khác | `leader` → `hr_check` → `boss` → `hr_pay` |
   | `doc_sign`, `proposal`, `general` | Ký văn bản, Đề xuất chủ trương, Khác | `ceo` hoặc `boss`, đúng một bước người tạo chọn |

   `advance` theo [ADR-0196](0196-fund-deduction-reimburse-advance.md).

2. **Người tạo là ai** (chỉ áp cho 4 loại mua, lấy vai đầu tiên khớp):

   | Vai | Điều kiện | Bỏ bước | Hạn mức (số tiền không quá mốc thì bỏ `boss`) |
   | :-- | :-- | :-- | :-- |
   | `director` | Giữ vị trí Sếp duyệt | `leader`, `hr_check`, `boss` | Không dùng |
   | `hr` | Chức danh HCNS hoặc giữ vị trí `hr_buyer` | `leader`, `hr_check` | `buy_admin` 500.000; loại khác 0 |
   | `lead` | Leader, Trưởng nhóm của Team không có Leader (ADR-0182), CEO, Admin | `leader` | 1.000.000 |
   | `staff` | Còn lại | Không | 500.000; `buy_material` và `buy_other` ở Team không có Leader là 0 |

   - `hr_pay` không bao giờ bị bỏ. Người tạo giữ `hr_buyer` tự làm bước này.
   - Team không có Leader và Trưởng nhóm thì bước `leader` bị bỏ.
   - `buy_admin` chỉ vai `hr` và `director` tạo được.
   - Loại mới không nhận `stand_in`; thiếu người ở bước không bị bỏ thì chặn gửi.

3. **Đã chi hay chưa chi** (`already_paid`, chỉ 4 loại mua): đã chi thì bắt buộc bill mua lúc tạo (`is_bill = true`), `due_date` là ngày đã chi và không ở tương lai, bước cuối là "HCNS trả lại tiền, up bill". Chưa chi thì không bắt buộc tệp. Đường duyệt và hạn mức như nhau.

4. **Trình ký chọn một người duyệt** (`signer`: `ceo` hoặc `director`, bắt buộc): bước còn lại bị bỏ, bước đã chọn không bao giờ bị bỏ tự động, kể cả người tạo là CEO hoặc Admin. Không chọn được chính mình. Trợ lý và người nhận uỷ quyền vẫn duyệt thay CEO như trước.

5. **Trả về, từ chối hẳn và số thực chi**:
   - Mọi bước của loại mới đều trả về được. Bước `leader`, `hr_check`, `boss`, `ceo` có thêm từ chối hẳn (bắt buộc lý do).
   - Bước `hr_pay` cần ít nhất 1 bill (`is_bill = true`) và `1 <= paid_amount <= amount`.
   - Mức độ (`level`) không bắt buộc với loại mới.

6. **Thông báo và quyền xem**:
   - Sếp duyệt và Kế toán BackOffice thấy mọi yêu cầu của 4 loại mua; Sếp duyệt thấy thêm `advance`.
   - Yêu cầu trình ký chỉ hiện trong danh sách của vị trí được chọn (ngoài người tạo, Leader của Team, CEO, Admin). Sếp duyệt và nhóm tài chính vẫn mở được qua Lưu trữ.
   - Khi `boss` bị bỏ vì trong hạn mức, lúc tới `hr_pay` thì báo `Thông tin YC-xxxx` cho Sếp duyệt và Kế toán BackOffice. Yêu cầu do Sếp duyệt tạo thì báo Kế toán BackOffice.

## Security and authorization impact

- Vai người tạo tính ở server mỗi lần xét bước, không nhận từ client. Kiểm tra quyền tạo `buy_admin`, quyền duyệt từng bước, giới hạn `paid_amount <= amount` và `visible_queryset` thực hiện hoàn toàn ở server.

## Data and contract impact

- Bảng `approval_domain_officialrequest` thêm cột `paid_amount`, `already_paid`, `signer`; ràng buộc `official_request_money_fields_v5`, `official_request_already_paid`, `official_request_signer`; `official_request_due_level` thay bằng `official_request_due_level_v2` (loại mới không bắt buộc `level`); `approval_domain_requestfile` thêm `is_bill` qua [erp-request-kinds.sql](../../apps/node-backend/schema/erp-request-kinds.sql).

## Validation

- Kiểm tra bằng `approval_domain/test_request_kinds.test.ts`, typecheck backend/frontend và lint frontend.

## Documentation updates

- Cập nhật [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-23 (hạn mức, bước `hr_pay`), 2026-12-24 (đường duyệt theo sơ đồ mới)
- Bằng chứng/xác nhận: Chốt phương án A và mẫu giao diện trong TASK-035; đường duyệt theo sơ đồ mới trong TASK-CT-002.
