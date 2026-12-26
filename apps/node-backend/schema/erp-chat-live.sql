-- Tin nhắn, đợt 1 (ADR 20261226-tin-nhan-dot-1): who is in the app, pinned messages, what a link leads to.
-- Run once before the backend that reads them. Safe to run again.
SET search_path = public;

CREATE TABLE IF NOT EXISTS chat_domain_presence (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_domain_pin (
    message_id bigint PRIMARY KEY REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    conversation_id uuid NOT NULL REFERENCES chat_domain_conversation(uuid) ON DELETE CASCADE,
    pinned_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_domain_pin_conversation_idx ON chat_domain_pin (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS chat_domain_link (
    message_id bigint PRIMARY KEY REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    url text NOT NULL,
    title character varying(200) NOT NULL,
    site character varying(120) NOT NULL DEFAULT '',
    image text NOT NULL DEFAULT '',
    description character varying(300) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
