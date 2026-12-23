-- ADR-0184 (23/12/2026): thông báo ra màn hình khoá điện thoại. Chỉ thêm bảng và cột; chạy lại được nhiều lần.
-- Prod: chạy TRƯỚC khi đổi backend.
SET search_path = public;

-- Khoá ký của máy chủ (VAPID), tự tạo lần đầu; phần bí mật đã mã hoá bằng MRERP_SECRET_KEY.
CREATE TABLE IF NOT EXISTS push_domain_key (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key text NOT NULL,
  private_key_sealed text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

-- Mỗi dòng là một điện thoại đã bấm "Bật thông báo". auth_mark đổi theo mật khẩu: đổi mật khẩu thì máy cũ hết nhận.
CREATE TABLE IF NOT EXISTS push_domain_device (
  uuid uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh character varying(120) NOT NULL,
  auth character varying(40) NOT NULL,
  auth_mark character varying(64) NOT NULL,
  created_at timestamp with time zone NOT NULL,
  seen_at timestamp with time zone NOT NULL
);
CREATE INDEX IF NOT EXISTS push_domain_device_employee_idx ON push_domain_device (employee_id);

-- NULL = mặc định (nghỉ phép và yêu cầu, chấm công, công việc).
ALTER TABLE preferences_domain_notificationpreference ADD COLUMN IF NOT EXISTS push_groups text[];

-- Bảng thông báo là hàng chờ gửi: pushed_at trống = chưa xét gửi.
ALTER TABLE dashboard_domain_notification ADD COLUMN IF NOT EXISTS pushed_at timestamp with time zone;
CREATE INDEX IF NOT EXISTS dashboard_domain_notification_to_push_idx ON dashboard_domain_notification (created_at) WHERE pushed_at IS NULL;
