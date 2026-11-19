# ADR-0099: "Đặt lại mật khẩu" trong Nhân sự đặt về một mật khẩu chung

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng chốt ngày 19/11/2026: "khi ấn đặt lại mật khẩu thì tất cả mật khẩu đổi về \"matkhaucuatoi\"".
- Related source of truth: [People data contract](../architecture/people-data-contract.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (bổ sung [ADR-0089](0089-no-forced-password-change.md))
- Superseded by: `Không có`
- Status rationale: Người dùng muốn người được đặt lại mật khẩu đăng nhập bằng một mật khẩu đã biết, không phải chép một chuỗi ngẫu nhiên.

## Decision

- Nút **"Đặt lại mật khẩu"** trong hồ sơ nhân sự ERP đặt mật khẩu của tài khoản về giá trị `EMPLOYEE_RESET_PASSWORD`:
  - mặc định là `matkhaucuatoi`;
  - có thể đổi bằng biến môi trường `MRERP_RESET_PASSWORD`;
  - để trống thì quay lại mật khẩu ngẫu nhiên như trước.
- Quy tắc áp dụng cho cả chế độ đăng nhập native và oidc (hàm `reset_password_value`).
- **Cấp tài khoản mới vẫn tạo mật khẩu ngẫu nhiên.** Chỉ thao tác đặt lại dùng mật khẩu chung.
- Quyền bấm đặt lại không đổi (`can_reset_password`), audit vẫn ghi `people.account.password_reset`.
- Theo ADR-0089, người dùng không bị buộc đổi mật khẩu sau khi được đặt lại; họ có thể tự đổi bất cứ lúc nào.

## Consequences

- **Rủi ro đã được báo cho người dùng:** mật khẩu chung ai cũng biết. Tài khoản vừa được đặt lại có thể bị người khác đăng nhập cho tới khi chủ tài khoản tự đổi mật khẩu. Nên nhắc nhân sự đổi mật khẩu ngay sau khi được đặt lại.
- Giá trị mặc định nằm trong code theo yêu cầu người dùng. Muốn giữ kín thì đặt `MRERP_RESET_PASSWORD` trên máy chủ.
- Rollback: đặt lại image ERP trước, hoặc đặt `MRERP_RESET_PASSWORD` rỗng để quay lại mật khẩu ngẫu nhiên.
