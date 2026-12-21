-- ADR-0154 bổ sung 17/12/2026: số phút cho phép muộn. Giờ vào/hết ca + phút này dùng chung cho Hôm nay, Lịch sử và Bảng công.
ALTER TABLE clock_domain_office ADD COLUMN IF NOT EXISTS late_grace smallint NOT NULL DEFAULT 3;
