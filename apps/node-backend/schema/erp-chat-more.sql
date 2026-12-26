-- ADR 20261226-tin-nhan-dot-2: ghim cuộc trò chuyện, nhãn, lưu tin, Cloud của tôi, tin nhắn nhanh, bình chọn, nhắc hẹn.
-- Chạy lại được. Chỉ thêm cột, bảng và nới ràng buộc; bản mã cũ không bị ảnh hưởng.
SET search_path = public;

ALTER TABLE chat_domain_member ADD COLUMN IF NOT EXISTS pinned_at timestamptz NULL;
ALTER TABLE chat_domain_member ADD COLUMN IF NOT EXISTS label character varying(12) NOT NULL DEFAULT '';

-- Thêm loại 'cloud': cuộc trò chuyện một người, của riêng người đó.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'chat_domain_conversation'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' LOOP
    EXECUTE format('ALTER TABLE chat_domain_conversation DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE chat_domain_conversation ADD CONSTRAINT chat_domain_conversation_kind_check CHECK (kind IN ('direct', 'group', 'team', 'company', 'cloud'));
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS chat_domain_conversation_cloud_uq ON chat_domain_conversation (created_by_id) WHERE kind = 'cloud';

CREATE TABLE IF NOT EXISTS chat_domain_saved (
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    message_id bigint NOT NULL REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (employee_id, message_id)
);

CREATE TABLE IF NOT EXISTS chat_domain_quick (
    id bigserial PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    shortcut character varying(20) NOT NULL,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (employee_id, shortcut)
);

CREATE TABLE IF NOT EXISTS chat_domain_poll (
    message_id bigint PRIMARY KEY REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    question character varying(200) NOT NULL,
    options jsonb NOT NULL,
    multiple boolean NOT NULL DEFAULT false,
    closed_at timestamptz NULL
);
CREATE TABLE IF NOT EXISTS chat_domain_poll_vote (
    message_id bigint NOT NULL REFERENCES chat_domain_poll(message_id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    option smallint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (message_id, employee_id, option)
);

CREATE TABLE IF NOT EXISTS chat_domain_reminder (
    id bigserial PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES chat_domain_conversation(uuid) ON DELETE CASCADE,
    created_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    text character varying(200) NOT NULL,
    due_at timestamptz NOT NULL,
    fired_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_domain_reminder_due_idx ON chat_domain_reminder (due_at) WHERE fired_at IS NULL;
