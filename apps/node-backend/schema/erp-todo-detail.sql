-- ADR-0173, bổ sung 19/12/2026: mở một việc To do ra chi tiết (kiểu Microsoft To Do): các bước và giờ nhắc.
-- Ghi chú dùng description, quan trọng dùng priority, tệp dùng taskboard_domain_attachment đã có.
-- Chỉ thêm cột, Task đang có giữ nguyên. Chạy lại không đổi gì.
SET search_path = public;

ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS steps jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS remind_at timestamptz NULL;
ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS reminded_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS taskboard_domain_task_remind_idx ON taskboard_domain_task (remind_at) WHERE remind_at IS NOT NULL AND reminded_at IS NULL;
