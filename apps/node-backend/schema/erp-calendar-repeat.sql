-- Lịch: sự kiện lặp lại như Google Lịch (15/12/2026).
-- recurrence: {"freq":"daily|weekly|monthly|days","days":[0..6],"until":"YYYY-MM-DD"|null}; NULL = không lặp.
-- reminded_through: giờ bắt đầu ("YYYY-MM-DDTHH:mm") của lần lặp gần nhất đã gửi nhắc.
ALTER TABLE calendar_domain_event ADD COLUMN IF NOT EXISTS recurrence jsonb NULL;
ALTER TABLE calendar_domain_event ADD COLUMN IF NOT EXISTS reminded_through character varying(16) NULL;
CREATE INDEX IF NOT EXISTS calendar_domain_event_repeat_idx ON calendar_domain_event (start_at) WHERE recurrence IS NOT NULL;
