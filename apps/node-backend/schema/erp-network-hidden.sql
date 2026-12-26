-- 26/12/2026: mạng wifi ẩn. Dòng hidden = true vẫn cho chấm công (được gộp vào clock_domain_office.ip_prefixes)
-- nhưng chỉ Admin (superuser) thấy ở màn "Mạng văn phòng"; HR/CEO không thấy, không sửa, không xoá được.
ALTER TABLE clock_domain_network ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
