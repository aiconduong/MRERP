-- ADR-0208 (25/12/2026): số thực chi lệch số duyệt thì chờ Sếp duyệt xử; dấu SHA-256 của bill để chặn dùng lại một tệp.
-- Chỉ thêm cột và index. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node, trước khi máy chủ mới lên).
-- Bill cũ để trống bill_sha256. Index không unique: đơn huỷ hoặc không duyệt thì nhả bill (services._claim_bills).
SET search_path = public;

ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS mismatch_pending boolean NOT NULL DEFAULT false;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS mismatch_reason varchar(500) NULL;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS mismatch_by_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS mismatch_return_note varchar(2000) NULL;
ALTER TABLE approval_domain_requestfile ADD COLUMN IF NOT EXISTS bill_sha256 varchar(64) NULL;
CREATE INDEX IF NOT EXISTS approval_requestfile_bill_sha256 ON approval_domain_requestfile (bill_sha256) WHERE bill_sha256 IS NOT NULL;
