-- ADR-0179 (22/12/2026): ảnh đại diện nhân sự. Bảng riêng, chỉ thêm, không đụng bảng nhân sự; chạy lại được nhiều lần.
-- Dùng cho test (platform/testing.ts) và prod (chạy một lần trước khi đổi bản).
SET search_path = public;

CREATE TABLE IF NOT EXISTS people_domain_employeeavatar (
  employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
  -- MEDIA_ROOT/avatars/...; '' = không có ảnh (đã gỡ).
  storage_key character varying(255) NOT NULL DEFAULT '',
  -- Lý do HCNS/CEO gỡ ảnh, hiện ở Hồ sơ tới khi người đó đặt ảnh mới; '' = không có.
  removed_reason character varying(200) NOT NULL DEFAULT '',
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);
