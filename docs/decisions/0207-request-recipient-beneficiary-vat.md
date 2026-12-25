# ADR-0207: Yêu cầu mua có người nhận, Team thụ hưởng và VAT

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Theo đặc tả TASK-CT-012 đã duyệt (Status APPROVED) ngày 25/12/2026.`

## Context

- Yêu cầu mua ([ADR-0205](0205-request-kinds-and-limits.md)) chưa ghi món đồ giao cho ai, chi cho Team nào và khoản chi có VAT hay không.

## Decision

1. Bốn loại mua (Nguyên liệu, Thiết bị, Đồ dùng hành chính, Khoản khác), cả đã chi và chưa chi, bắt buộc có khi tạo:
   - **Người nhận** (`recipient`): nhân sự đang làm việc nhận món đồ, không phải người nhận tiền; được là chính người tạo.
   - **Team thụ hưởng** (`beneficiary`): một Team đang hoạt động, hoặc `company` là Toàn công ty.
   - **VAT** (`has_vat`): có hoặc không. Không gửi là thiếu, không tự hiểu là "không".
2. Các loại khác không có ba trường này; gửi lên thì báo lỗi. Tạm ứng tự tạo ([ADR-0204](0204-auto-advance.md)) không có ba trường.
3. Trả về rồi gửi lại thì ba trường giữ nguyên, không sửa được. Máy chủ không tự điền mặc định.
4. Chỉ nhập VND; người tạo tự đổi nếu mua bằng ngoại tệ. Phân loại chi là bốn loại mua sẵn có, không thêm danh mục.
5. Không đổi đường duyệt, hạn mức và quỹ.

## Consequences

- Yêu cầu tạo trước đó để trống ba trường, vẫn xem, duyệt và chi được.
- Form cũ không gửi ba trường nên không tạo được yêu cầu mua: máy chủ và giao diện phải lên cùng lúc.

## Security and authorization impact

- Không thêm quyền. Người nhận và Team được kiểm ở server; nhật ký `approval.request.created` ghi cả ba trường.
- Mọi người tạo yêu cầu thấy tên các Team đang hoạt động trong `form-options`.

## Data and contract impact

- `approval_domain_officialrequest` thêm `recipient_id`, `beneficiary_team_id`, `beneficiary_company`, `has_vat` trong [erp-request-beneficiary.sql](../../apps/node-backend/schema/erp-request-beneficiary.sql).
- Chi tiết yêu cầu trả thêm `recipient`, `beneficiary_name`, `has_vat`; `form-options` trả thêm `teams`.

## Rollout and rollback

- Chạy `erp-request-beneficiary.sql` trước khi máy chủ mới lên. File chỉ thêm cột nên bản cũ vẫn chạy được khi lui.

## Validation

- `approval_domain/test_request_kinds.test.ts` và `approval_domain/test_auto_advance.test.ts`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Đặc tả TASK-CT-012.
