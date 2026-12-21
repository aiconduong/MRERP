-- ADR-0169, bổ sung 19/12/2026: 7 ô thông tin của quỹ. Chỉ thêm cột có giá trị mặc định; quỹ đang có giữ nguyên.
-- Dùng cho test (platform/testing.ts) và prod (chạy một lần trong mrerp_node, trước khi đổi bản). Chạy lại không sao.
SET search_path = public;

ALTER TABLE rewards_domain_fund
    ADD COLUMN IF NOT EXISTS keeper_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL,
    -- 0 = không đặt.
    ADD COLUMN IF NOT EXISTS budget bigint NOT NULL DEFAULT 0 CHECK (budget >= 0 AND budget <= 999999999999),
    ADD COLUMN IF NOT EXISTS max_spend bigint NOT NULL DEFAULT 0 CHECK (max_spend >= 0 AND max_spend <= 999999999999),
    ADD COLUMN IF NOT EXISTS period character varying(16) NOT NULL DEFAULT '' CHECK (period IN ('', 'month', 'quarter', 'once')),
    ADD COLUMN IF NOT EXISTS source character varying(16) NOT NULL DEFAULT '' CHECK (source IN ('', 'company', 'staff', 'both')),
    ADD COLUMN IF NOT EXISTS status character varying(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed')),
    -- Rỗng = cả công ty.
    ADD COLUMN IF NOT EXISTS team_ids uuid[] NOT NULL DEFAULT '{}';
