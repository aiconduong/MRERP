# Acceptance Identity pilot

Trạng thái: **Đã kiểm chứng local / Chờ nghiệm thu người dùng**, theo [ADR-0030](../decisions/0030-keycloak-local-pilot.md) và [tiêu chí chung](../04-tieu-chi-nghiem-thu.md). Bằng chứng và giới hạn trong [báo cáo 08/10/2026](../archive/testing/identity-pilot-qa-20261008.md).

- Cấp → mật khẩu tạm → đổi lần đầu → đúng Employee/capability; không tự ghép email.
- Reset/khóa/nghỉ việc vô hiệu phiên; mở lại không hồi sinh phiên cũ. Allowed/missing capability/outside Team/account invalid/field redaction.
- Redirect nội bộ, state/nonce/chữ ký/audience/issuer/expiry/replay, CSRF và backchannel logout.
- Retry/timeout/đồng thời không tạo trùng; IdP lỗi không fallback mock; public careers vẫn đọc được.
- Cookie debug/pilot độc lập, API chuyển vai trò và password mock bị chặn ở pilot.
- CRM bridge xác minh cùng phiên, quyền riêng và CSRF, không đọc DB ERP.
- Build/lint/backend/E2E/schema/drift/docs/diff, tải 5–10 phiên có refresh; backup/restore cô lập ERP/IdP/media và đăng nhập lại.

Bằng chứng thực tế và phần chưa kiểm chứng sẽ ghi vào báo cáo pilot, không tự nâng trạng thái nghiệm thu.
