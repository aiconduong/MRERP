-- ADR-0145 (07/12/2026): Lịch và Quản lý Task chép từ work.mrecom.vn. Chỉ tạo bảng mới, không đụng bảng cũ.
-- Dùng cho cả test (platform/testing.ts nạp sau erp.sql) và migration prod (chạy một lần trong mrerp_node, user mrerp).
-- Người dùng là nhân sự ERP (people_domain_employee.uuid). Thời gian sự kiện và hạn task giữ dạng chuỗi giờ Việt Nam như
-- work.mrecom: "YYYY-MM-DDTHH:mm" (sự kiện) và "YYYY-MM-DD" hoặc "YYYY-MM-DDTHH:mm" (hạn task).
SET search_path = public;

CREATE TABLE IF NOT EXISTS calendar_domain_eventtype (
    uuid uuid PRIMARY KEY,
    name character varying(60) NOT NULL,
    color character varying(7) NOT NULL DEFAULT '#0F766E',
    sort_order integer NOT NULL DEFAULT 0,
    created_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);

INSERT INTO calendar_domain_eventtype (uuid, name, color, sort_order)
SELECT v.uuid::uuid, v.name, v.color, v.sort_order FROM (VALUES
    ('a1c0e000-0000-4000-8000-000000000001', 'Họp', '#2563EB', 0),
    ('a1c0e000-0000-4000-8000-000000000002', 'Phỏng vấn', '#7C3AED', 1),
    ('a1c0e000-0000-4000-8000-000000000003', 'Đào tạo', '#059669', 2),
    ('a1c0e000-0000-4000-8000-000000000004', 'Deadline', '#DC2626', 3),
    ('a1c0e000-0000-4000-8000-000000000005', 'Sự kiện', '#D97706', 4),
    ('a1c0e000-0000-4000-8000-000000000006', 'Khác', '#64748B', 5)
) AS v(uuid, name, color, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM calendar_domain_eventtype);

CREATE TABLE IF NOT EXISTS calendar_domain_event (
    uuid uuid PRIMARY KEY,
    title character varying(200) NOT NULL,
    description text,
    type_id uuid REFERENCES calendar_domain_eventtype(uuid) ON DELETE SET NULL,
    start_at character varying(16) NOT NULL,
    end_at character varying(16) NOT NULL,
    all_day boolean NOT NULL DEFAULT false,
    location character varying(300),
    meeting_link text,
    reminder_minutes integer NOT NULL DEFAULT 15,
    reminder_sent boolean NOT NULL DEFAULT false,
    created_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calendar_domain_event_start_idx ON calendar_domain_event (start_at);
CREATE INDEX IF NOT EXISTS calendar_domain_event_creator_idx ON calendar_domain_event (created_by_id);

CREATE TABLE IF NOT EXISTS calendar_domain_attendee (
    uuid uuid PRIMARY KEY,
    event_id uuid NOT NULL REFERENCES calendar_domain_event(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    status character varying(10) NOT NULL DEFAULT 'pending',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (event_id, employee_id)
);
CREATE INDEX IF NOT EXISTS calendar_domain_attendee_employee_idx ON calendar_domain_attendee (employee_id);

CREATE TABLE IF NOT EXISTS calendar_domain_attachment (
    uuid uuid PRIMARY KEY,
    event_id uuid NOT NULL REFERENCES calendar_domain_event(uuid) ON DELETE CASCADE,
    kind character varying(8) NOT NULL,            -- 'file' | 'doc' | 'link'
    title character varying(200),
    url text,                                      -- link: URL ngoài; doc: đường mở tài liệu trong app
    file_path text,                                -- file: đường tương đối trong MEDIA_ROOT, chỉ tải qua route có kiểm quyền
    mime_type character varying(120),
    size bigint,
    document_id uuid,
    created_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calendar_domain_attachment_event_idx ON calendar_domain_attachment (event_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_group (
    uuid uuid PRIMARY KEY,
    name character varying(120) NOT NULL,
    description text,
    icon character varying(16) NOT NULL DEFAULT '📋',
    color character varying(7) NOT NULL DEFAULT '#6366f1',
    category character varying(10) NOT NULL DEFAULT 'personal',   -- 'personal' | 'work'
    created_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS taskboard_domain_groupmember (
    uuid uuid PRIMARY KEY,
    group_id uuid NOT NULL REFERENCES taskboard_domain_group(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    role character varying(10) NOT NULL DEFAULT 'member',          -- 'owner' | 'member'
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (group_id, employee_id)
);
CREATE INDEX IF NOT EXISTS taskboard_domain_groupmember_employee_idx ON taskboard_domain_groupmember (employee_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_type (
    uuid uuid PRIMARY KEY,
    group_id uuid NOT NULL REFERENCES taskboard_domain_group(uuid) ON DELETE CASCADE,
    name character varying(120) NOT NULL,
    color character varying(7) NOT NULL DEFAULT '#6366f1',
    icon character varying(16) NOT NULL DEFAULT '📌',
    description text,
    fields_schema jsonb NOT NULL DEFAULT '[]'::jsonb,
    create_permission character varying(12) NOT NULL DEFAULT 'all', -- 'all' | 'owner_only'
    require_approval boolean NOT NULL DEFAULT false,
    created_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS taskboard_domain_task (
    uuid uuid PRIMARY KEY,
    title character varying(300) NOT NULL,
    description text,
    status character varying(12) NOT NULL DEFAULT 'todo',   -- todo | in_progress | review | done | on_hold | cancelled
    priority character varying(8) NOT NULL DEFAULT 'normal', -- low | normal | high | urgent
    due_date character varying(16),
    created_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    group_id uuid REFERENCES taskboard_domain_group(uuid) ON DELETE SET NULL,
    type_id uuid REFERENCES taskboard_domain_type(uuid) ON DELETE SET NULL,
    custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
    completed_at timestamp with time zone,
    deadline_notified_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS taskboard_domain_task_creator_idx ON taskboard_domain_task (created_by_id);
CREATE INDEX IF NOT EXISTS taskboard_domain_task_group_idx ON taskboard_domain_task (group_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_assignee (
    uuid uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES taskboard_domain_task(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    assigned_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    assigned_at timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (task_id, employee_id)
);
CREATE INDEX IF NOT EXISTS taskboard_domain_assignee_employee_idx ON taskboard_domain_assignee (employee_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_attachment (
    uuid uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES taskboard_domain_task(uuid) ON DELETE CASCADE,
    original_name character varying(255) NOT NULL,
    file_path text NOT NULL,                       -- tương đối trong MEDIA_ROOT, chỉ tải qua route có kiểm quyền
    file_size bigint NOT NULL DEFAULT 0,
    mime_type character varying(120),
    uploaded_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    uploaded_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS taskboard_domain_attachment_task_idx ON taskboard_domain_attachment (task_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_comment (
    uuid uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES taskboard_domain_task(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    content text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS taskboard_domain_comment_task_idx ON taskboard_domain_comment (task_id);

CREATE TABLE IF NOT EXISTS taskboard_domain_subscription (
    uuid uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES taskboard_domain_task(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (task_id, employee_id)
);
