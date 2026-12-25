-- ADR-0210 (25/12/2026): khoản chi định kỳ. Duyệt một lần, app tự tạo đơn mỗi kỳ ở bước chi.
-- Chỉ thêm bảng, cột và index. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node, sau erp-request-mismatch.sql, trước khi máy chủ mới lên).
SET search_path = public;

CREATE TABLE IF NOT EXISTS approval_domain_recurring (
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    uuid uuid PRIMARY KEY,
    source_request_id uuid NOT NULL UNIQUE REFERENCES approval_domain_officialrequest (uuid) ON DELETE CASCADE,
    period varchar(8) NOT NULL CHECK (period IN ('month', 'year')),
    anchor_date date NOT NULL,
    next_due date NOT NULL,
    stopped_by_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL,
    stopped_at timestamptz NULL
);
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS recurring_id uuid NULL REFERENCES approval_domain_recurring (uuid) ON DELETE SET NULL;
-- Mỗi kỳ của một khoản chỉ có một đơn.
CREATE UNIQUE INDEX IF NOT EXISTS official_request_one_per_period ON approval_domain_officialrequest (recurring_id, due_date) WHERE recurring_id IS NOT NULL;
