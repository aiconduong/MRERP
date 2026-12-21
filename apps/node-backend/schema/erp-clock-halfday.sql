-- ADR-0154 bổ sung 17/12/2026: ca chiều. Vào sau hết ca sáng = nghỉ buổi sáng (muộn tính từ vào ca chiều);
-- ra trước vào ca chiều = nghỉ buổi chiều (sớm tính tới hết ca sáng). Khung 08:00–12:00, 13:30–17:30 đã chốt 19/11 (OD-31).
ALTER TABLE clock_domain_office ADD COLUMN IF NOT EXISTS pm_start character varying(5) NOT NULL DEFAULT '13:30';
ALTER TABLE clock_domain_office ADD COLUMN IF NOT EXISTS am_end character varying(5) NOT NULL DEFAULT '12:00';
