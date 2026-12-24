-- ADR-0201 (24/12/2026): tạm ứng tự tạo khi quỹ thiếu tiền cho một đơn mua đang chờ chi.
-- Chỉ thêm cột và ràng buộc. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node, sau erp-request-kinds.sql).
SET search_path = public;

ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS advance_for_id uuid NULL REFERENCES approval_domain_officialrequest (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_officialrequest DROP CONSTRAINT IF EXISTS official_request_advance_for;
ALTER TABLE approval_domain_officialrequest ADD CONSTRAINT official_request_advance_for CHECK (advance_for_id IS NULL OR kind = 'advance');
-- Mỗi đơn chờ chi chỉ có một tạm ứng tự tạo đang mở.
CREATE UNIQUE INDEX IF NOT EXISTS official_request_one_open_advance ON approval_domain_officialrequest (advance_for_id)
    WHERE advance_for_id IS NOT NULL AND status IN ('in_review', 'rejected');
