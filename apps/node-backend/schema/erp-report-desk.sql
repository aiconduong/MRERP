-- ADR-0172 (19/12/2026): Báo cáo là việc phải gửi Leader mỗi ngày, tuần, tháng; danh sách việc lấy từ Quản lý Task.
-- Chỉ thêm bảng và cột. Các bảng report_domain_report / routine / share / teamshare / file của ADR-0170 giữ nguyên (không còn
-- được đọc), để quay lui được. Chạy lại không tạo thêm.
SET search_path = public;

-- Task lặp lại: mỗi lần là một Task riêng, cùng series_id.
ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS repeat jsonb NULL; -- {freq, days?, since}
ALTER TABLE taskboard_domain_task ADD COLUMN IF NOT EXISTS series_id uuid NULL;
CREATE INDEX IF NOT EXISTS taskboard_domain_task_series_idx ON taskboard_domain_task (series_id) WHERE series_id IS NOT NULL;

-- Ngày đầu tiên phải gửi báo cáo: hôm sau ngày chạy tệp này. Trước ngày đó không ai bị ghi thiếu.
CREATE TABLE IF NOT EXISTS report_domain_setting (
    id smallint PRIMARY KEY DEFAULT 1,
    start_on date NOT NULL,
    CONSTRAINT report_setting_one CHECK (id = 1)
);
INSERT INTO report_domain_setting (id, start_on) VALUES (1, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + 1) ON CONFLICT (id) DO NOTHING;

-- Kiểu viết người đó dùng lần trước: danh sách việc hay viết tự do.
CREATE TABLE IF NOT EXISTS report_domain_preference (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    mode character varying(4) NOT NULL,
    CONSTRAINT report_preference_mode_ck CHECK (mode IN ('list', 'text'))
);

CREATE TABLE IF NOT EXISTS report_domain_paper (
    uuid uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(8) NOT NULL,
    period_start date NOT NULL,
    -- bản đang viết, chỉ người viết thấy
    mode character varying(4) NULL,
    body text NOT NULL DEFAULT '',
    issues text NOT NULL DEFAULT '',
    -- bản người nhận đọc: {mode, text, issues, tasks, next, files}, chụp lại mỗi lần gửi
    sent jsonb NULL,
    first_sent_at timestamp with time zone NULL, -- quyết định đúng hạn hay muộn
    sent_at timestamp with time zone NULL,
    due_at timestamp with time zone NULL, -- hạn lúc gửi lần đầu; đổi giờ hết ca sau này không làm báo cáo cũ thành muộn
    reminded_at timestamp with time zone NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT report_paper_kind_ck CHECK (kind IN ('day', 'week', 'month')),
    CONSTRAINT report_paper_mode_ck CHECK (mode IS NULL OR mode IN ('list', 'text')),
    CONSTRAINT report_paper_period_ck CHECK (kind = 'day' OR (kind = 'week' AND EXTRACT(ISODOW FROM period_start) = 1) OR (kind = 'month' AND EXTRACT(DAY FROM period_start) = 1)),
    CONSTRAINT report_paper_sent_ck CHECK ((sent IS NULL) = (sent_at IS NULL) AND (sent IS NULL) = (first_sent_at IS NULL) AND (sent IS NULL) = (due_at IS NULL)),
    CONSTRAINT report_paper_one UNIQUE (owner_id, kind, period_start)
);
CREATE INDEX IF NOT EXISTS report_domain_paper_period_idx ON report_domain_paper (kind, period_start);

-- Người nhận thêm ngoài Leader; đọc được từ lúc báo cáo được gửi.
CREATE TABLE IF NOT EXISTS report_domain_recipient (
    paper_id uuid NOT NULL REFERENCES report_domain_paper(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (paper_id, employee_id)
);
CREATE INDEX IF NOT EXISTS report_domain_recipient_who_idx ON report_domain_recipient (employee_id);

CREATE TABLE IF NOT EXISTS report_domain_paperfile (
    uuid uuid PRIMARY KEY,
    paper_id uuid NOT NULL REFERENCES report_domain_paper(uuid) ON DELETE CASCADE,
    original_name character varying(240) NOT NULL,
    storage_key character varying(200) NOT NULL,
    content_type character varying(120) NOT NULL,
    size bigint NOT NULL,
    dropped boolean NOT NULL DEFAULT false, -- bỏ khỏi bản đang viết nhưng bản đã gửi còn giữ; xóa hẳn ở lần gửi sau
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_domain_paperfile_paper_idx ON report_domain_paperfile (paper_id);

-- Báo cáo đã viết bằng màn cũ thành bản nháp viết tự do của chính người đó; không tự gửi cho ai.
INSERT INTO report_domain_paper (uuid, owner_id, kind, period_start, mode, body, issues, created_at, updated_at)
SELECT r.uuid, r.owner_id, r.kind, r.period_start, 'text',
  concat_ws(E'\n\n',
    NULLIF((SELECT string_agg(CASE WHEN (x.v->>'done')::boolean THEN '[x] ' ELSE '[ ] ' END || (x.v->>'text'), E'\n' ORDER BY x.n) FROM jsonb_array_elements(r.tasks) WITH ORDINALITY x(v, n)), ''),
    'Kế hoạch:' || E'\n' || NULLIF((SELECT string_agg('- ' || (x.v->>'text'), E'\n' ORDER BY x.n) FROM jsonb_array_elements(r.plan) WITH ORDINALITY x(v, n)), '')),
  r.issues, r.created_at, r.updated_at
FROM report_domain_report r ON CONFLICT DO NOTHING;
INSERT INTO report_domain_paperfile (uuid, paper_id, original_name, storage_key, content_type, size, created_at)
SELECT f.uuid, f.report_id, f.original_name, f.storage_key, f.content_type, f.size, f.created_at FROM report_domain_file f
WHERE EXISTS (SELECT 1 FROM report_domain_paper p WHERE p.uuid = f.report_id) ON CONFLICT DO NOTHING;
