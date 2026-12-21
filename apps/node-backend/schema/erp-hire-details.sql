-- ADR-0155 (15/12/2026): hồ sơ nhân sự có link CV và nguồn tuyển (HR nhập khi thêm nhân sự). Chỉ thêm cột có giá trị
-- mặc định, không đổi dữ liệu cũ. Dùng cho test (platform/testing.ts nạp sau erp.sql) và migration prod (chạy một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS cv_url character varying(500) NOT NULL DEFAULT '';
-- Khóa trong danh mục people_domain/hire_sources.ts ('' = chưa ghi).
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS hire_source character varying(32) NOT NULL DEFAULT '';
