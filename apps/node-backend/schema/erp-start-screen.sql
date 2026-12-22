-- ADR-0181 (22/12/2026): màn hình mở đầu của từng người. Chỉ thêm một cột; chạy lại được nhiều lần.
-- Prod: chạy TRƯỚC khi đổi backend, vì phiên đăng nhập đọc cột này.
SET search_path = public;

-- '' = mặc định (Bảng tin).
ALTER TABLE preferences_domain_notificationpreference ADD COLUMN IF NOT EXISTS start_screen character varying(20) NOT NULL DEFAULT '';
