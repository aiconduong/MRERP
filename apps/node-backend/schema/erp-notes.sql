-- ADR-0146 (08/12/2026): Ghi chú chép từ work.mrecom.vn. Chỉ tạo bảng mới, không đụng bảng cũ.
-- Dùng cho cả test (platform/testing.ts nạp sau erp-work.sql) và migration prod (chạy một lần trong mrerp_node, user mrerp).
-- Người dùng là nhân sự ERP (people_domain_employee.uuid). Nội dung ghi chú là HTML của trình soạn thảo (như work.mrecom).
SET search_path = public;

CREATE TABLE IF NOT EXISTS notes_domain_folder (
    uuid uuid PRIMARY KEY,
    name character varying(120) NOT NULL,
    icon character varying(16) NOT NULL DEFAULT '📁',
    color character varying(7) NOT NULL DEFAULT '#6366f1',
    category character varying(16) NOT NULL DEFAULT 'personal',
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT notes_folder_category_ck CHECK (category IN ('personal', 'work'))
);
CREATE INDEX IF NOT EXISTS notes_domain_folder_owner_idx ON notes_domain_folder (owner_id);

CREATE TABLE IF NOT EXISTS notes_domain_note (
    uuid uuid PRIMARY KEY,
    title character varying(300) NOT NULL DEFAULT '',
    content text NOT NULL DEFAULT '',
    color character varying(7) NOT NULL DEFAULT '#ffffff',
    is_pinned boolean NOT NULL DEFAULT false,
    is_archived boolean NOT NULL DEFAULT false,
    folder_id uuid REFERENCES notes_domain_folder(uuid) ON DELETE SET NULL,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_domain_note_owner_idx ON notes_domain_note (owner_id, is_archived);
CREATE INDEX IF NOT EXISTS notes_domain_note_folder_idx ON notes_domain_note (folder_id);

CREATE TABLE IF NOT EXISTS notes_domain_foldershare (
    uuid uuid PRIMARY KEY,
    folder_id uuid NOT NULL REFERENCES notes_domain_folder(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    permission character varying(8) NOT NULL DEFAULT 'view',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT notes_foldershare_uniq UNIQUE (folder_id, shared_with_id),
    CONSTRAINT notes_foldershare_perm_ck CHECK (permission IN ('view', 'edit'))
);
CREATE INDEX IF NOT EXISTS notes_domain_foldershare_who_idx ON notes_domain_foldershare (shared_with_id);

CREATE TABLE IF NOT EXISTS notes_domain_noteshare (
    uuid uuid PRIMARY KEY,
    note_id uuid NOT NULL REFERENCES notes_domain_note(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    permission character varying(8) NOT NULL DEFAULT 'view',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT notes_noteshare_uniq UNIQUE (note_id, shared_with_id),
    CONSTRAINT notes_noteshare_perm_ck CHECK (permission IN ('view', 'edit'))
);
CREATE INDEX IF NOT EXISTS notes_domain_noteshare_who_idx ON notes_domain_noteshare (shared_with_id);
