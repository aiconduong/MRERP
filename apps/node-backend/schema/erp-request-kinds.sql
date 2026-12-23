-- ADR-0187 (23/12/2026): loại yêu cầu mới, hạn mức và số thực chi bước hr_pay.
-- Chỉ thêm cột và nới ràng buộc. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node).
SET search_path = public;

ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_money_fields_v4;
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_money_fields_v5;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_money_fields_v5 CHECK (
    (amount > 0 AND "group" IS NOT NULL AND kind IN ('payment_request', 'payment_approval'))
    OR (amount IS NULL AND "group" IS NULL AND kind IN ('signature', 'other'))
    OR ("group" IS NULL AND kind = 'purchase' AND parent_id IS NULL)
    OR (amount > 0 AND "group" IS NULL AND kind = 'payment')
    OR (amount > 0 AND "group" IS NULL AND parent_id IS NULL AND kind IN ('buy_digital', 'buy_hard', 'buy_device', 'buy_admin', 'reimburse', 'advance'))
    OR (amount IS NULL AND "group" IS NULL AND parent_id IS NULL AND kind IN ('doc_sign', 'proposal', 'general'))
);

ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS paid_amount bigint NULL CHECK (paid_amount > 0);
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS fund_id uuid NULL REFERENCES rewards_domain_fund (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_requestfile ADD COLUMN IF NOT EXISTS is_bill boolean NOT NULL DEFAULT false;
