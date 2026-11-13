# ADR-0030: Keycloak local pilot và bản debug độc lập

- Status: `Accepted`
- Date: `2026-10-08`
- Deciders: `Người sở hữu project MRERP`
- Related source of truth: `docs/architecture/identity-pilot-contract.md`
- Related open decision: `OD-01`, `OD-02`, `OD-19`, `OD-11`
- Supersedes: `Không có; mở rộng ADR-0004 cho pilot riêng`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu PLEASE IMPLEMENT THIS PLAN, chọn dịch vụ riêng và giữ chuyển vai trò trong bản debug riêng.`

## Decision

Keycloak chạy Docker local, database riêng. ERP giữ Employee/Team/capability; liên kết issuer/subject, không tự ghép email. OIDC Authorization Code + PKCE, token phía server, introspection từng request được bảo vệ. Phiên idle 30 phút, tối đa 8 giờ. IdP lỗi fail-closed, public careers không phụ thuộc IdP. Cấp/reset/khóa/mở qua adapter và quyền People hiện hành. Khóa ERP có hiệu lực ngay cả khi IdP lỗi; đồng bộ lỗi có trạng thái và retry.

Pilot tách project/database/media/queue/cookie khỏi debug. Không chuyển dữ liệu hoặc mật khẩu debug; không bật mock trong pilot. CRM dùng cầu nối phiên local, chưa SSO độc lập. Chưa chọn deployment production, SMTP hoặc mở Internet.

## Consequences and validation

Thêm dịch vụ Identity và chi phí vận hành; mất Keycloak chặn request được bảo vệ. Kiểm thử callback/token, ACL account, concurrency/retry, IdP outage, 5–10 phiên và restore DB/media/Identity. Test xanh không thay nghiệm thu.

## Approval record

Người dùng duyệt kế hoạch đầy đủ ngày 08/10/2026 trong chat, sau khi chọn dịch vụ riêng và bản debug riêng.
