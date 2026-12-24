-- ADR-0197 (24/12/2026): vai trò của quỹ (gốc, nguyên liệu, hành chính), dòng sổ chuyển / điều chỉnh và chứng từ.
-- Chỉ thêm cột và nới ràng buộc. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE rewards_domain_fund ADD COLUMN IF NOT EXISTS role character varying(16) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_fund DROP CONSTRAINT IF EXISTS rewards_domain_fund_role_check;
ALTER TABLE rewards_domain_fund ADD CONSTRAINT rewards_domain_fund_role_check CHECK (role IN ('', 'root', 'material', 'admin'));
-- Mỗi vai trò chỉ một quỹ chưa xoá.
CREATE UNIQUE INDEX IF NOT EXISTS rewards_fund_one_per_role ON rewards_domain_fund (role) WHERE role <> '' AND deleted_at IS NULL;

ALTER TABLE rewards_domain_fundentry DROP CONSTRAINT IF EXISTS rewards_domain_fundentry_kind_check;
ALTER TABLE rewards_domain_fundentry ADD CONSTRAINT rewards_domain_fundentry_kind_check CHECK (kind IN (
    'opening', 'manual', 'late_fines', 'request_out', 'advance_in', 'advance_out', 'transfer_out', 'transfer_in', 'adjust'));
ALTER TABLE rewards_domain_fundentry ADD COLUMN IF NOT EXISTS evidence_storage_key character varying(255) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_fundentry ADD COLUMN IF NOT EXISTS evidence_content_type character varying(64) NOT NULL DEFAULT '';
