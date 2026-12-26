-- ADR 20261226-tin-tu-huy-va-story: tin tự hủy theo cuộc trò chuyện, story 24 giờ.
-- Chạy lại được. Chỉ thêm cột và bảng; bản mã cũ không bị ảnh hưởng.
SET search_path = public;

ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS vanish_seconds integer NOT NULL DEFAULT 0;
ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS expires_at timestamptz NULL;
ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS vanished boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS chat_domain_message_expires_idx ON chat_domain_message (expires_at) WHERE expires_at IS NOT NULL AND NOT vanished;

CREATE TABLE IF NOT EXISTS chat_domain_story (
    id bigserial PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    body character varying(300) NOT NULL DEFAULT '',
    color character varying(12) NOT NULL DEFAULT '',
    storage_key character varying(300) NOT NULL DEFAULT '',
    content_type character varying(100) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_domain_story_live_idx ON chat_domain_story (expires_at);
CREATE TABLE IF NOT EXISTS chat_domain_story_view (
    story_id bigint NOT NULL REFERENCES chat_domain_story(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (story_id, employee_id)
);
