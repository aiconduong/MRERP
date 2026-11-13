# ADR-0042 — Bàn giao tên đăng nhập, tách hồ sơ và lịch sử

- Trạng thái: **Accepted**, xác nhận trực tiếp ngày 22/10/2026: “Giữ tên đăng nhập, tách lịch sử”.
- Phạm vi: MRERP local Mock Identity; OIDC/SSO production chưa hỗ trợ thao tác này.

## Quyết định

1. HR/CEO bàn giao tên đăng nhập của người đã nghỉ việc cho một người mới. Không chuyển UUID Employee hoặc ID Identity của người cũ. Người mới có mã MRE riêng, tên, ngày gia nhập, Team tùy chọn, quyền Staff, trạng thái Thử việc và mật khẩu mới bắt buộc đổi.
2. Đây là ngoại lệ đã được người dùng duyệt đối với quy tắc username trùng mã trong ADR-0040: tên đăng nhập được giữ, mã nhân sự vẫn duy nhất theo hồ sơ. Đổi mã ở hồ sơ đã nhận bàn giao không đổi tên đăng nhập.
3. Người cũ phải ở trạng thái Nghỉ việc trước khi thực hiện. HR nhập ngày nghỉ, ngày gia nhập mới và ghi chú. Ngày nghỉ không trước ngày gia nhập cũ (nếu có), không sau ngày gia nhập mới; không bàn giao cho ngày gia nhập tương lai. Cho phép cùng ngày vì dữ liệu tách theo UUID, không suy lại tác giả từ ngày hay username. Tài khoản mới có hiệu lực khi transaction thành công.
4. Một transaction khóa Employee và User cũ, đổi username cũ thành định danh lưu trữ, vô hiệu hóa mật khẩu/phiên/quyền, tạo Employee/User mới và ghi AccountHandover. Không gán lại account ID, quyền, lịch sử, Team leadership hoặc dữ liệu tích hợp. Hồ sơ cũ không được mở lại, reset mật khẩu hoặc cấp quyền sau bàn giao. Lần gửi lại bị từ chối, không tạo thêm người hoặc lộ lại mật khẩu.
5. Capability bắt buộc: add_employee, change_employee, change_employment_status, manage_employee_account, provision_employee_account và view_hr_detail. Company scope như HR hiện có; cấm tự bàn giao. Server kiểm active account/employment; UI không quyết định quyền. Chi tiết bàn giao chỉ ở projection HR, không ở directory Staff/Leader hoặc profile tự xem.
6. AccountHandover lưu liên kết hai người, ngày nghỉ/gia nhập, người thực hiện, thời gian, ghi chú và username; dữ liệu FK PROTECT. joined_on của Employee cũ chưa biết được để null, HR chỉnh trước bàn giao; sau khi có bàn giao không sửa ngày này qua form thông thường. Không có bước tự quy lại lịch sử chấm công hoặc công việc theo ngày.
7. Mock Identity lưu User cũ với username nội bộ và mật khẩu không dùng được để bảo toàn FK. Credential không nằm trong Employee. API khác và các product tích hợp vẫn nhận diện bằng UUID; không ghi trực tiếp DB product khác. OIDC từ chối trước mọi mutation, không chọn thêm policy IdP.

## Nghiệm thu kỹ thuật

Kiểm tra quyền/ngoài scope/redaction, phiên cũ, lịch sử cũ, rollback, stale version, gửi lặp, date ordering, cấp Staff, đổi mã sau bàn giao, chặn khôi phục account cũ; kiểm tra tranh chấp trên PostgreSQL và form thật trên database QA riêng. Không bàn giao thử người thật.

## Nguồn chịu trách nhiệm

- [People data contract](../architecture/people-data-contract.md)
- [People authorization matrix](../architecture/people-authorization-matrix.md)
- [Account lifecycle acceptance](../testing/people-account-lifecycle-acceptance.md)
