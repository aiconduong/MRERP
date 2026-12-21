-- ADR-0170 (19/12/2026): Báo cáo ngày, tuần, tháng của nhân sự. Chỉ tạo bảng mới. Dùng cho test và migration prod (chạy một lần
-- trong mrerp_node). Phạm vi chia sẻ giống Tài liệu (ADR-0152): riêng tư, người (xem/sửa), Team (xem), toàn công ty.
SET search_path = public;

CREATE TABLE IF NOT EXISTS report_domain_report (
    uuid uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(8) NOT NULL,
    period_start date NOT NULL,
    tasks jsonb NOT NULL, -- [{id, text, done, repeat}]; repeat as it was when saved, the living one is in report_domain_routine
    plan jsonb NOT NULL DEFAULT '[]'::jsonb, -- same shape; the next report starts with it
    issues text NOT NULL DEFAULT '',
    visibility character varying(8) NOT NULL DEFAULT 'private',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT report_kind_ck CHECK (kind IN ('day', 'week', 'month')),
    -- a week starts on Monday, a month on day 1
    CONSTRAINT report_period_ck CHECK (kind = 'day' OR (kind = 'week' AND EXTRACT(ISODOW FROM period_start) = 1) OR (kind = 'month' AND EXTRACT(DAY FROM period_start) = 1)),
    CONSTRAINT report_visibility_ck CHECK (visibility IN ('private', 'shared', 'public')),
    CONSTRAINT report_one_per_period UNIQUE (owner_id, kind, period_start)
);
CREATE INDEX IF NOT EXISTS report_domain_report_period_idx ON report_domain_report (kind, period_start);

-- A task its writer repeats. It outlives the reports: each period it falls in, a new report starts with it.
CREATE TABLE IF NOT EXISTS report_domain_routine (
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    task_id uuid NOT NULL,
    kind character varying(8) NOT NULL,
    text character varying(300) NOT NULL,
    repeat jsonb NOT NULL, -- {freq, days?, since}
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, task_id),
    CONSTRAINT report_routine_kind_ck CHECK (kind IN ('day', 'week', 'month'))
);

CREATE TABLE IF NOT EXISTS report_domain_share (
    report_id uuid NOT NULL REFERENCES report_domain_report(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    permission character varying(8) NOT NULL DEFAULT 'view',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, shared_with_id),
    CONSTRAINT report_share_perm_ck CHECK (permission IN ('view', 'edit'))
);
CREATE INDEX IF NOT EXISTS report_domain_share_who_idx ON report_domain_share (shared_with_id);

CREATE TABLE IF NOT EXISTS report_domain_teamshare (
    report_id uuid NOT NULL REFERENCES report_domain_report(uuid) ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES people_domain_team(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, team_id)
);

CREATE TABLE IF NOT EXISTS report_domain_file (
    uuid uuid PRIMARY KEY,
    report_id uuid NOT NULL REFERENCES report_domain_report(uuid) ON DELETE CASCADE,
    original_name character varying(240) NOT NULL,
    storage_key character varying(200) NOT NULL,
    content_type character varying(120) NOT NULL,
    size bigint NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_domain_file_report_idx ON report_domain_file (report_id);
