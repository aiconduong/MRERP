-- ADR-0186 (23/12/2026): quỹ có sổ thu chi, số còn lại được âm.
-- Chỉ thêm ràng buộc và bảng mới. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE rewards_domain_fund DROP CONSTRAINT IF EXISTS rewards_domain_fund_amount_check;
ALTER TABLE rewards_domain_fund ADD CONSTRAINT rewards_domain_fund_amount_check
    CHECK (amount BETWEEN -999999999999 AND 999999999999);

CREATE TABLE IF NOT EXISTS rewards_domain_fundentry (
    id bigserial PRIMARY KEY,
    fund_id uuid NOT NULL REFERENCES rewards_domain_fund (uuid),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    delta bigint NOT NULL CHECK (delta <> 0),
    balance_after bigint NOT NULL,
    kind character varying(24) NOT NULL CHECK (kind IN ('opening', 'manual', 'late_fines', 'request_out', 'advance_in', 'advance_out')),
    note character varying(300) NOT NULL DEFAULT '',
    actor_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL,
    request_id uuid NULL REFERENCES approval_domain_officialrequest (uuid) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS rewards_fundentry_fund ON rewards_domain_fundentry (fund_id, id DESC);
-- Mỗi yêu cầu chỉ ghi một lần cho mỗi quỹ và mỗi loại.
CREATE UNIQUE INDEX IF NOT EXISTS rewards_fundentry_once_per_request ON rewards_domain_fundentry (request_id, fund_id, kind) WHERE request_id IS NOT NULL;

-- Quỹ đang có: một dòng "Số dư đầu" để sổ cộng lại bằng số còn lại.
INSERT INTO rewards_domain_fundentry (fund_id, delta, balance_after, kind, note)
SELECT f.uuid, f.amount, f.amount, 'opening', 'Số dư đầu khi mở sổ'
  FROM rewards_domain_fund f
 WHERE f.amount <> 0 AND NOT EXISTS (SELECT 1 FROM rewards_domain_fundentry e WHERE e.fund_id = f.uuid);
