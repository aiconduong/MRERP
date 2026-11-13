# ADR-0040 — Mã nhân sự, tên đăng nhập và dọn dữ liệu local

- Trạng thái: **Accepted** theo xác nhận trực tiếp của người dùng ngày 22/10/2026.
- Phạm vi thực thi: MRERP local development đang dùng Mock Identity; không chạy trên pilot OIDC hoặc VPS.

## Căn cứ

Người dùng yêu cầu xóa nhân sự không có Team, xác nhận giữ Thế Anh và Team EDU, xóa cứng các hồ sơ còn lại cùng dữ liệu liên quan, kể cả tài khoản CEO/HR đã được nêu rõ. Người dùng yêu cầu mã và tên đăng nhập theo `MRE + số`, HR được chỉnh mã; không tự đánh lại số theo thứ tự tạo. Sau đó cho phép gán tạm `MRE001`, `MRE002`… khi chưa có danh sách mã chính thức.

## Quyết định

1. Mã do HR/CEO nhập và sửa, gồm tiền tố `MRE` và các chữ số ASCII biểu diễn số dương, tối đa 64 ký tự. Chuẩn hóa tiền tố thành chữ hoa, giữ số 0 đầu; ví dụ `MRE001`. Không tự cấp số, không tự đánh lại toàn bộ nhân sự khi tạo hoặc sửa một hồ sơ. Duy nhất không phân biệt hoa/thường như contract hiện tại.
2. Tên đăng nhập trùng mã nhân sự. Create, cấp account sau và chuyển ứng viên đều suy ra username từ mã; username gửi kèm khác mã bị từ chối. CSV tạo hồ sơ áp dụng cùng định dạng.
3. HR/CEO sửa qua capability `people_domain.change_employee`, company scope, có `expected_version` và audit. Staff/Leader không được tự sửa mã qua profile. UUID, password, trạng thái, capability và Team không đổi. Với Mock Identity, đổi mã/username trong cùng transaction; trùng hoặc lỗi phải rollback.
4. OIDC pilot chưa có thao tác rename đồng bộ provider: thay mã của người đã có account bị chặn trước mọi thay đổi local. Không tuyên bố đã hỗ trợ rename IdP; thiết kế retry/compensation thuộc quyết định đang mở về Identity.
5. Dọn local là ngoại lệ một lần đối với giữ lịch sử, không mở endpoint xóa cứng và không đổi `on_delete` của model. Sao lưu DB/media, khôi phục thử, duyệt phạm vi bằng danh sách UUID, chạy thử cleanup trên DB khôi phục trước khi áp dụng. Xóa tập phụ thuộc đã tính, kiểm constraint trước commit; xóa tệp không còn tham chiếu sau commit. Giữ nguyên 7 UUID/account của Thế Anh và 6 thành viên EDU, Team và leadership EDU. Không tự cấp lại quyền CEO/HR cho người còn lại.
6. Dữ liệu do CRM/ASSETCONTROL sở hữu không bị ghi trực tiếp bởi quy trình MRERP. Các liên kết tích hợp tiếp tục theo UUID; lịch sử product khác giữ theo policy riêng.
7. Danh sách persona debug local bám theo account đang có khi đổi username: nhóm `Local Debug Personas` không có permission và chỉ có hiệu lực khi Mock Identity development/test đã bật. Không mở rộng danh sách impersonation sang nhân sự mới.

## Kiểm tra

- Test HR sửa thành công; Staff/Leader/ngoài scope/account không hợp lệ bị chặn; profile không sửa mã; projection không lộ username người khác.
- Kiểm tra định dạng, trùng mã/username, version cũ, rollback, đăng nhập bằng mã mới và giữ hash mật khẩu/UUID/quyền.
- Kiểm tra tạo tài khoản, cấp sau, CSV và conversion dùng chung quy tắc.
- Cleanup phải giữ đúng whitelist, kiểm toàn vẹn FK trong PostgreSQL, giữ leadership/quyền/password và không đụng media thật khi chạy thử.

## Nguồn chịu trách nhiệm

- [People data contract](../architecture/people-data-contract.md)
- [People authorization matrix](../architecture/people-authorization-matrix.md)
- [Acceptance account/lifecycle](../testing/people-account-lifecycle-acceptance.md)
