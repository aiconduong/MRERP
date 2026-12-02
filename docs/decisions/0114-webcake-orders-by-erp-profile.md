# ADR-0114: Đơn Webcake/LadiPage nhận người theo hồ sơ ERP, không cần tài khoản đăng nhập

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: `Người dùng (CEO)`
- Related source of truth: `docs/architecture/crm-contract.md`, `apps/mrecrm/backend/crm_domain/webcake_order_attribution.py`
- Related open decision: `Không có`
- Supersedes: `Phần "chỉ nhân sự có webcake_eligible" của ADR-0068/ADR-0098 khi chia đơn theo mã Ads trên form`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt 28/11/2026: "làm, tôi nghĩ là trước tiên cứ để một cái nhận diện, sau đó HR có thể tạo tài khoản ERP sau rồi lúc đó liên kết cũng chưa muộn".`

## Context

ADR-0098 chia đơn Webcake theo mã Ads khách chọn trên form. CRM chỉ nhận mã của người có `webcake_eligible=true`, tức là có tài khoản đăng nhập ERP đang hoạt động. Quy tắc này có từ lúc mỗi nhân sự tự gắn API riêng (ADR-0068).

Ngày 28/11/2026, DONGNT (Nguyễn Thành Đồng, MRE089, team Trend Ads, đang thử việc) có hồ sơ ERP, chưa có tài khoản đăng nhập, mã đã gắn trong CRM. 7 đơn của người này vẫn bị giữ ở lý do `radio_identity_unverified`.

Chi phí quảng cáo đã theo ADR-0102: có hồ sơ ERP là đủ, người đã nghỉ vẫn giữ chi phí các ngày còn chạy. Đơn Webcake đi theo quy tắc khác.

- **Đã chốt:** ERP là nguồn chuẩn của Employee (AGENTS §5). CRM không tự tạo người ngoài ERP. Mã Ads không cấp lại (ADR-0102).
- **Chưa quyết định:** không có.

## Decision

1. Khi chia đơn theo mã Ads trên form (Webcake và LadiPage), CRM nhận **mọi hồ sơ ERP đang làm** (thử việc, chính thức) của đúng Team, có hay không có tài khoản đăng nhập. HR mở tài khoản sau, không ảnh hưởng đơn.
2. **Người đã nghỉ** (`former_employees` ERP đã gửi theo ADR-0102) được nhận các đơn có ngày đặt (giờ Việt Nam, theo quy ước giờ nguồn khi ghi đơn) **không sau ngày nghỉ**. Đơn sau ngày nghỉ bị giữ với lý do mới `employee_left_before_order`, người duyệt chọn người nhận như các lý do mã Ads khác.
3. Mã chưa có ai trong ERP (ví dụ THANHNN) vẫn giữ chờ. HR tạo hồ sơ (người mới) hoặc hồ sơ lưu trữ (người đã nghỉ, ADR-0102), Leader gắn mã, rồi đơn tự vào.
4. Không đổi: hồ sơ Team khác không bao giờ được dùng. Mã trùng hai người vẫn không đoán. `webcake_eligible` vẫn dùng cho cấu hình API riêng từng nhân sự và chủ page (không có `attribution_key`).

## Consequences

- Đơn của người có hồ sơ mà chưa có tài khoản vào CRM ngay.
- `publish_orders` chấp nhận người đã nghỉ chỉ khi đơn đi theo mã Ads (`attribution_key`). Ngày nghỉ đã được kiểm ở bước nhận diện.
- Không đổi ERP: context đã gửi `employees` (mọi hồ sơ đang làm) và `former_employees` (kèm `left_on`).
- Rollback: trả lại bộ lọc `webcake_eligible` trong `references()`. Không có migration.

## Verification

- `crm_domain.test_webcake_profile_attribution`: hồ sơ không tài khoản nhận đơn; người nghỉ nhận đơn đến đúng ngày nghỉ, đơn sau đó giữ `employee_left_before_order`; hồ sơ Team khác không dùng.
- `crm_domain.test_webcake_order_attribution`: alias của người không có tài khoản giờ được nhận; alias Team khác vẫn bị chặn.
