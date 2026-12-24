-- ADR-0196 (24/12/2026): Tin nhắn thêm cảm xúc, nhãn dán, chuyển tiếp, xóa ở phía mình. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS sticker character varying(40) NOT NULL DEFAULT '';
ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS forwarded boolean NOT NULL DEFAULT false;

-- Mỗi người một cảm xúc trên một tin.
CREATE TABLE IF NOT EXISTS chat_domain_reaction (
    message_id bigint NOT NULL REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    emoji character varying(16) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (message_id, employee_id)
);

-- "Xóa ở phía tôi": tin vẫn còn với người khác.
CREATE TABLE IF NOT EXISTS chat_domain_hidden (
    message_id bigint NOT NULL REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (message_id, employee_id)
);
CREATE INDEX IF NOT EXISTS chat_domain_hidden_employee_idx ON chat_domain_hidden (employee_id);
