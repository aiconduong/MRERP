-- ADR-0207 (25/12/2026): yêu cầu mua có người nhận món đồ, Team thụ hưởng (hoặc Toàn công ty) và có VAT hay không.
-- Chỉ thêm cột. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node, trước khi máy chủ mới lên).
-- Không có CHECK bắt buộc: đơn cũ để trống và bản mã đang chạy vẫn ghi được.
SET search_path = public;

ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS recipient_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS beneficiary_team_id uuid NULL REFERENCES people_domain_team (uuid) ON DELETE SET NULL;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS beneficiary_company boolean NOT NULL DEFAULT false;
ALTER TABLE approval_domain_officialrequest ADD COLUMN IF NOT EXISTS has_vat boolean NULL;
