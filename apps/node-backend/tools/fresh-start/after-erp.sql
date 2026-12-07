-- Sau khi chép ERP. Mật khẩu: mặc định giữ nguyên (password_mode=keep, người dùng chốt 07/12/2026). Chỉ khi
-- password_mode=reset mới đặt lại, trừ tài khoản trong bảng tạm keep_password.
-- copy.sh tạo keep_password từ biến KEEP_PASSWORD (danh sách username, cách nhau bằng dấu phẩy).
UPDATE auth_user SET password = '!' || md5(random()::text), last_login = NULL
 WHERE :'password_mode' = 'reset' AND username NOT IN (SELECT username FROM keep_password);
UPDATE people_domain_employeeaccountstate SET must_change_password = true, updated_at = now()
 WHERE :'password_mode' = 'reset';
DROP TABLE keep_password;
