-- 26/12/2026: hồ sơ phải được HCNS duyệt một lần thì mới dùng được app (docs/decisions/20261226-duyet-ho-so-truoc-khi-dung-app.md).
-- Chỉ thêm cột, không đổi dữ liệu cũ: chưa ai được duyệt, nên khi đổi backend mọi người (trừ CEO, Admin và HCNS) phải chờ duyệt.
-- Chạy trên prod (mrerp_node) TRƯỚC khi đổi backend. Chạy lại không sao.
SET search_path = public;

ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS profile_approved_at timestamp with time zone NULL;
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS profile_approved_by_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL;
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS profile_return_note character varying(300) NOT NULL DEFAULT '';
