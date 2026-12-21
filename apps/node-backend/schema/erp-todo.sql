-- ADR-0173 (19/12/2026): To do của Quản lý Task. Việc nhỏ của một người: là Task như thường nhưng không hiện ở Trello / Danh sách.
-- Chỉ thêm một cột; Task đang có giữ nguyên (todo_for trống). Chạy lại không đổi gì.
SET search_path = public;

ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS todo_for uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS taskboard_domain_task_todo_idx ON taskboard_domain_task (todo_for, status) WHERE todo_for IS NOT NULL;
