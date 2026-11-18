# ADR-0089: Bỏ bắt buộc đổi mật khẩu khi đăng nhập lần đầu

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng yêu cầu trực tiếp ngày 18/11/2026: "tắt cái lần đầu đăng nhập bắt phải đổi mật khẩu cho tất cả nhân sự".
- Related source of truth: [Identity và authorization](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: phần "đổi mật khẩu tạm bắt buộc" của [ADR-0069](0069-native-identity-vps-crm-access.md) và [ADR-0010](0010-people-account-and-employment-lifecycle.md).
- Superseded by: `Không có`
- Status rationale: Người dùng muốn nhân sự vào dùng ngay bằng mật khẩu được cấp.

## Decision

- Tạo tài khoản, đặt lại mật khẩu và bàn giao tên đăng nhập không còn bật cờ `must_change_password`. Tài khoản Keycloak pilot cũng không còn đặt mật khẩu `temporary`.
- Migration `people_domain.0013_no_forced_password_change` tắt cờ cho mọi nhân sự đang bị bắt đổi.
- Giữ nguyên:
  - Nhân sự vẫn tự đổi mật khẩu trong Hồ sơ khi muốn.
  - Mật khẩu do server sinh, chỉ trả một lần, không ghi vào audit/log.
  - Phiên 8 giờ, idle 30 phút, throttle đăng nhập.
- Máy chủ vẫn giữ phần chặn API khi cờ đang bật. Không còn nơi nào bật cờ, nên phần này chỉ là lớp an toàn, không ảnh hưởng ai.

## Consequences

- **Rủi ro:** người cấp tài khoản (HR, CEO, Leader) biết mật khẩu của nhân sự cho tới khi nhân sự tự đổi. Người dùng chấp nhận. Nên nhắc nhân sự tự đổi mật khẩu trong Hồ sơ.
- **Rollback:** đặt lại image cũ. Cờ đã tắt không tự bật lại; muốn bắt đổi lại thì phải đặt lại mật khẩu bằng bản cũ.
