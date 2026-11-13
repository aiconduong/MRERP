# Contract Identity pilot local

**Đã chốt:** [ADR-0030](../decisions/0030-keycloak-local-pilot.md). Identity sở hữu credential; ERP sở hữu Employee và authorization. Không đọc DB Keycloak từ ERP.

## API và phiên

Giữ `/api/v1/auth/session/`, thêm auth_method/debug_available/csrf_cookie_name. OIDC start/callback/password/backchannel-logout nằm dưới `/api/v1/auth/oidc/`. Login/password mock và debug/switch bị chặn khi OIDC bật. Cookie riêng `mrerp_pilot_session` và `mrerp_pilot_csrf`; CRM chỉ chuyển cookie cấu hình tới context URL cố định.

Backend kiểm state/nonce/PKCE/issuer/audience/chữ ký/hạn dùng. Redirect chỉ nội bộ, token không trả frontend. Introspection và account/employment gate từng request; timeout trả 503, không hạ xuống mock. Phiên idle 30 phút/max 8 giờ, access token 5 phút; refresh có khóa. Logout xóa phiên ERP ngay, rồi backend gọi Keycloak Admin API thu hồi các phiên Identity của người đó (mọi tab/thiết bị pilot); browser chỉ nhận đường dẫn cùng origin, không nhận token. Backchannel JWT kiểm event/audience/issuer/jti và sub hoặc sid. Đây là lựa chọn logout được Keycloak hỗ trợ, không gửi id_token qua URL.

## Account và lỗi xuyên dịch vụ

CEO/HR cấp/khóa/mở/reset theo capability hiện hành; Leader chỉ reset Team được quản lý và không tự reset. Staff đổi mật khẩu tại IdP. Subject không ánh xạ hoặc account/employment không hợp lệ bị chặn. Không tự cấp quyền từ claim role.

Liên kết Identity duy nhất issuer/subject và user. Account operation lưu mã, loại, trạng thái, lỗi an toàn; không lưu password/token vào audit/job. Retry không tạo trùng username/Employee. Cấp ban đầu tạo tài khoản IdP disabled, ghép ERP rồi mới enable. Lỗi không để tài khoản chưa ghép truy cập ERP. Password tạm chỉ trả một lần; mất response phải reset mới. Khóa/nghỉ việc chặn user và phiên ERP trước khi gọi IdP; đồng bộ qua worker khi cần. Mở chỉ sau IdP thành công. Không coi rollback transaction ERP là rollback IdP.

Account commands nhận `Idempotency-Key` dạng UUID. Gửi lại cùng mã không gọi Identity lần hai và không trả lại password tạm. `POST /api/v1/people/employees/{uuid}/account/retry/` dành cho CEO/HR; kiểm thao tác mới nhất để tránh retry khóa cũ ghi đè lần mở mới. `identity_sync_state` hiển thị theo quyền xem account hiện hành: `pending`, `ready`, `retry_required`. Khi tạo Employee kèm account mà IdP lỗi, Employee đã tạo được giữ lại cùng trạng thái đồng bộ; dùng thử lại trong hồ sơ đó, không tạo Employee mới.

## Môi trường và tương thích

Pilot dùng project riêng, bind loopback 4193/8083, DB/media/Redis riêng. Mock adapter và endpoint debug giữ nguyên trong development/test debug. Không migrate/seed DB debug. Migration additive. CRM bridge vẫn development/test; product bên ngoài không đổi. Chọn Keycloak local không tự đóng các quyết định hosting/SSO production.
