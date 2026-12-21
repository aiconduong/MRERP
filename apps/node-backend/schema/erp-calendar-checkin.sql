-- ADR-0170 (19/12/2026): loại lịch "Check-in". kind = 'checkin' thì sự kiện bắt buộc lặp theo ngày, tuần hoặc tháng và mỗi
-- lần lặp ứng với một kỳ Báo cáo. Đặt sau "Đào tạo". Chỉ thêm cột và một dòng; chạy lại không tạo thêm.
SET search_path = public;
ALTER TABLE calendar_domain_eventtype ADD COLUMN IF NOT EXISTS kind character varying(16) NULL;
DO $$ BEGIN
  ALTER TABLE calendar_domain_eventtype ADD CONSTRAINT calendar_eventtype_kind_ck CHECK (kind IS NULL OR kind = 'checkin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS calendar_eventtype_one_checkin ON calendar_domain_eventtype (kind) WHERE kind IS NOT NULL;
DO $$ DECLARE after_order integer; BEGIN
  IF EXISTS (SELECT 1 FROM calendar_domain_eventtype WHERE kind = 'checkin') THEN RETURN; END IF;
  SELECT COALESCE((SELECT min(sort_order) FROM calendar_domain_eventtype WHERE name = 'Đào tạo'), (SELECT max(sort_order) FROM calendar_domain_eventtype), 0) INTO after_order;
  UPDATE calendar_domain_eventtype SET sort_order = sort_order + 1 WHERE sort_order > after_order;
  INSERT INTO calendar_domain_eventtype (uuid, name, color, sort_order, created_by_id, created_at, kind) VALUES (gen_random_uuid(), 'Check-in', '#0891B2', after_order + 1, NULL, now(), 'checkin');
END $$;
