-- 18/12/2026 (người dùng duyệt mockup ho-so-cong): hồ sơ nhân sự có số điện thoại, email, ngân hàng, số tài khoản, ảnh mã QR
-- ngân hàng và mốc người đó tự xác nhận hồ sơ đúng (một lần). Chỉ thêm cột có giá trị mặc định, không đổi dữ liệu cũ:
-- mọi nhân sự hiện có chưa xác nhận nên sẽ thấy ô xác nhận một lần. Dùng cho test (platform/testing.ts) và prod (chạy một lần).
SET search_path = public;

ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS phone character varying(32) NOT NULL DEFAULT '';
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS email character varying(254) NOT NULL DEFAULT '';
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS bank_name character varying(80) NOT NULL DEFAULT '';
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS bank_account character varying(32) NOT NULL DEFAULT '';
-- Ảnh QR lưu như logo Team (MEDIA_ROOT/bank-qr/...), '' = chưa có.
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS bank_qr_storage_key character varying(255) NOT NULL DEFAULT '';
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS bank_qr_content_type character varying(64) NOT NULL DEFAULT '';
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS profile_confirmed_at timestamp with time zone NULL;
