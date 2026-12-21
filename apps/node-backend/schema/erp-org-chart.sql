-- ADR-0147 (09/12/2026): Sơ đồ tổ chức có logo Team, Nhóm (gộp nhiều Team dưới một tên, vd Trend Ads + Trend Test
-- = Trend) và cách chia khối trong Team (Ads/Test hoặc Google/Facebook). Chỉ thêm cột có giá trị mặc định, không đổi
-- dữ liệu cũ. Dùng cho test (platform/testing.ts nạp sau erp.sql) và migration prod (chạy một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE people_domain_team ADD COLUMN IF NOT EXISTS group_name character varying(60) NOT NULL DEFAULT '';
-- '' = không chia, 'ads_test' = <Team> Ads / <Team> Test, 'google_facebook' = <Team> Google / <Team> Facebook
ALTER TABLE people_domain_team ADD COLUMN IF NOT EXISTS block_split character varying(16) NOT NULL DEFAULT '';
ALTER TABLE people_domain_team ADD COLUMN IF NOT EXISTS logo_storage_key character varying(255) NOT NULL DEFAULT '';
ALTER TABLE people_domain_team ADD COLUMN IF NOT EXISTS logo_content_type character varying(64) NOT NULL DEFAULT '';
-- Khối Leader/HR chọn cho một người khi vị trí không tự suy ra được (vd Test ở Team chia Google/Facebook). '' = tự động.
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS org_block character varying(16) NOT NULL DEFAULT '';
