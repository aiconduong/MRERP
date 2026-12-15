-- ADR-0152 (15/12/2026): Tài liệu chép từ work.mrecom.vn (routes/documents.js, doc-folders.js). Chỉ tạo bảng mới, không đụng
-- bảng documents_domain_* cũ (Tuyển dụng vẫn đọc JD ở đó). Dùng cho test và migration prod (chạy một lần trong mrerp_node).
-- Người dùng là nhân sự ERP (people_domain_employee.uuid); "phòng ban" của work được thay bằng Team (people_domain_team).
SET search_path = public;

CREATE TABLE IF NOT EXISTS docs_domain_category (
    uuid uuid PRIMARY KEY,
    name character varying(120) NOT NULL,
    icon character varying(40) NOT NULL DEFAULT '📁',
    color character varying(7) NOT NULL DEFAULT '#3b82f6',
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS docs_domain_categoryshare (
    category_id uuid NOT NULL REFERENCES docs_domain_category(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (category_id, shared_with_id)
);

CREATE TABLE IF NOT EXISTS docs_domain_categoryteamshare (
    category_id uuid NOT NULL REFERENCES docs_domain_category(uuid) ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES people_domain_team(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (category_id, team_id)
);

CREATE TABLE IF NOT EXISTS docs_domain_folder (
    uuid uuid PRIMARY KEY,
    name character varying(160) NOT NULL,
    visibility character varying(8) NOT NULL DEFAULT 'private',
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT docs_folder_visibility_ck CHECK (visibility IN ('private', 'shared', 'public'))
);
CREATE INDEX IF NOT EXISTS docs_domain_folder_owner_idx ON docs_domain_folder (owner_id);

CREATE TABLE IF NOT EXISTS docs_domain_foldershare (
    folder_id uuid NOT NULL REFERENCES docs_domain_folder(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    permission character varying(8) NOT NULL DEFAULT 'view',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (folder_id, shared_with_id),
    CONSTRAINT docs_foldershare_perm_ck CHECK (permission IN ('view', 'edit'))
);
CREATE INDEX IF NOT EXISTS docs_domain_foldershare_who_idx ON docs_domain_foldershare (shared_with_id);

CREATE TABLE IF NOT EXISTS docs_domain_folderteamshare (
    folder_id uuid NOT NULL REFERENCES docs_domain_folder(uuid) ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES people_domain_team(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (folder_id, team_id)
);

CREATE TABLE IF NOT EXISTS docs_domain_document (
    uuid uuid PRIMARY KEY,
    title character varying(300) NOT NULL DEFAULT 'Tài liệu mới',
    content text NOT NULL DEFAULT '',
    doc_type character varying(10) NOT NULL DEFAULT 'richtext',
    visibility character varying(8) NOT NULL DEFAULT 'private',
    is_archived boolean NOT NULL DEFAULT false,
    category_id uuid REFERENCES docs_domain_category(uuid) ON DELETE SET NULL,
    folder_id uuid REFERENCES docs_domain_folder(uuid) ON DELETE SET NULL,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    company_notified_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT docs_document_type_ck CHECK (doc_type IN ('richtext', 'gsheet')),
    CONSTRAINT docs_document_visibility_ck CHECK (visibility IN ('private', 'shared', 'public'))
);
CREATE INDEX IF NOT EXISTS docs_domain_document_owner_idx ON docs_domain_document (owner_id, is_archived);
CREATE INDEX IF NOT EXISTS docs_domain_document_folder_idx ON docs_domain_document (folder_id);
CREATE INDEX IF NOT EXISTS docs_domain_document_public_idx ON docs_domain_document (visibility) WHERE visibility = 'public';

CREATE TABLE IF NOT EXISTS docs_domain_documentshare (
    document_id uuid NOT NULL REFERENCES docs_domain_document(uuid) ON DELETE CASCADE,
    shared_with_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    permission character varying(8) NOT NULL DEFAULT 'view',
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, shared_with_id),
    CONSTRAINT docs_documentshare_perm_ck CHECK (permission IN ('view', 'edit'))
);
CREATE INDEX IF NOT EXISTS docs_domain_documentshare_who_idx ON docs_domain_documentshare (shared_with_id);

CREATE TABLE IF NOT EXISTS docs_domain_documentteamshare (
    document_id uuid NOT NULL REFERENCES docs_domain_document(uuid) ON DELETE CASCADE,
    team_id uuid NOT NULL REFERENCES people_domain_team(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, team_id)
);
CREATE INDEX IF NOT EXISTS docs_domain_documentteamshare_team_idx ON docs_domain_documentteamshare (team_id);
