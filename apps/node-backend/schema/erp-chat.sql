-- ADR-0194 (24/12/2026): Tin nhắn trong ERP. Một "cuộc trò chuyện" cho cả tin riêng và nhóm. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

CREATE TABLE IF NOT EXISTS chat_domain_conversation (
    uuid uuid PRIMARY KEY,
    kind character varying(10) NOT NULL CHECK (kind IN ('direct', 'group', 'team', 'company')),
    name character varying(60) NOT NULL DEFAULT '',
    team_id uuid NULL REFERENCES people_domain_team(uuid) ON DELETE CASCADE,
    direct_key character varying(80) NULL,
    created_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    last_message_id bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Mỗi cặp người một cuộc riêng, mỗi Team một nhóm, cả công ty một nhóm.
CREATE UNIQUE INDEX IF NOT EXISTS chat_domain_conversation_direct_uq ON chat_domain_conversation (direct_key) WHERE direct_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_domain_conversation_team_uq ON chat_domain_conversation (team_id) WHERE kind = 'team';
CREATE UNIQUE INDEX IF NOT EXISTS chat_domain_conversation_company_uq ON chat_domain_conversation (kind) WHERE kind = 'company';

CREATE TABLE IF NOT EXISTS chat_domain_member (
    conversation_id uuid NOT NULL REFERENCES chat_domain_conversation(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    role character varying(10) NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
    last_read_id bigint NOT NULL DEFAULT 0,
    muted boolean NOT NULL DEFAULT false,
    joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (conversation_id, employee_id)
);
CREATE INDEX IF NOT EXISTS chat_domain_member_employee_idx ON chat_domain_member (employee_id);

CREATE TABLE IF NOT EXISTS chat_domain_message (
    id bigserial PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES chat_domain_conversation(uuid) ON DELETE CASCADE,
    sender_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
    body text NOT NULL DEFAULT '',
    reply_to_id bigint NULL REFERENCES chat_domain_message(id) ON DELETE SET NULL,
    recalled_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_domain_message_conversation_idx ON chat_domain_message (conversation_id, id);

CREATE TABLE IF NOT EXISTS chat_domain_attachment (
    uuid uuid PRIMARY KEY,
    message_id bigint NOT NULL REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    original_name character varying(240) NOT NULL,
    storage_key character varying(255) NOT NULL,
    content_type character varying(100) NOT NULL,
    size integer NOT NULL,
    position smallint NOT NULL DEFAULT 0,
    removed_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_domain_attachment_message_idx ON chat_domain_attachment (message_id);
CREATE INDEX IF NOT EXISTS chat_domain_attachment_kept_idx ON chat_domain_attachment (created_at) WHERE removed_at IS NULL;
