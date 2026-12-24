-- ADR-0197 / ADR-0198 (24/12/2026): loại yêu cầu mới, đã chi / chưa chi, người duyệt trình ký, số thực chi và quỹ chi.
-- Chỉ thêm cột và nới ràng buộc. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS paid_amount bigint NULL CHECK (paid_amount > 0);
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS fund_id uuid NULL REFERENCES rewards_domain_fund (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS already_paid boolean NOT NULL DEFAULT false;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS signer varchar(16) NULL;
ALTER TABLE approval_domain_requestfile ADD COLUMN IF NOT EXISTS is_bill boolean NOT NULL DEFAULT false;

ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_money_fields_v4;
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_money_fields_v5;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_money_fields_v5 CHECK (
    (amount > 0 AND "group" IS NOT NULL AND kind IN ('payment_request', 'payment_approval'))
    OR (amount IS NULL AND "group" IS NULL AND kind IN ('signature', 'other'))
    OR ("group" IS NULL AND kind = 'purchase' AND parent_id IS NULL)
    OR (amount > 0 AND "group" IS NULL AND kind = 'payment')
    OR (amount > 0 AND "group" IS NULL AND parent_id IS NULL AND kind IN ('buy_material', 'buy_device', 'buy_admin', 'buy_other', 'advance'))
    OR (amount IS NULL AND "group" IS NULL AND parent_id IS NULL AND kind IN ('doc_sign', 'proposal', 'general'))
);

-- Đã chi chỉ có ở 4 loại mua; người duyệt bắt buộc ở 3 loại trình ký và không có ở loại khác.
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_already_paid;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_already_paid CHECK (
    NOT already_paid OR kind IN ('buy_material', 'buy_device', 'buy_admin', 'buy_other')
);
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_signer;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_signer CHECK (
    (kind IN ('doc_sign', 'proposal', 'general') AND signer IS NOT NULL AND signer IN ('ceo', 'director'))
    OR (kind NOT IN ('doc_sign', 'proposal', 'general') AND signer IS NULL)
);

-- Loại mới không bắt buộc mức độ; loại cũ giữ luật cũ.
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_due_level;
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_due_level_v2;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_due_level_v2 CHECK (
    (kind = 'payment_approval' AND due_date IS NULL AND level IS NULL)
    OR (kind <> 'payment_approval' AND due_date IS NOT NULL AND (level IS NOT NULL
        OR kind IN ('buy_material', 'buy_device', 'buy_admin', 'buy_other', 'advance', 'doc_sign', 'proposal', 'general')))
);
