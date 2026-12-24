-- ADR-0199 (24/12/2026): Cài đặt nhóm của Tin nhắn: ảnh nhóm, màu, hình nền, kiểu chữ, dòng báo thay đổi. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS logo_key character varying(200) NOT NULL DEFAULT '';
ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS logo_type character varying(100) NOT NULL DEFAULT '';
ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS color character varying(20) NOT NULL DEFAULT '';
ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS wallpaper character varying(20) NOT NULL DEFAULT '';
ALTER TABLE chat_domain_conversation ADD COLUMN IF NOT EXISTS font character varying(20) NOT NULL DEFAULT '';
-- Dòng báo "A đã thêm B", "A đã đổi tên nhóm": một tin nhắn không trả lời, thu hồi hay chuyển tiếp được.
ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS system boolean NOT NULL DEFAULT false;
-- "Xóa lịch sử trò chuyện" chỉ ở phía một người: các tin tới số này không hiện với người đó nữa.
ALTER TABLE chat_domain_member ADD COLUMN IF NOT EXISTS cleared_id bigint NOT NULL DEFAULT 0;

-- Nhắc tên (@): ai được nhắc trong tin nào.
CREATE TABLE IF NOT EXISTS chat_domain_mention (
    message_id bigint NOT NULL REFERENCES chat_domain_message(id) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    PRIMARY KEY (message_id, employee_id)
);
CREATE INDEX IF NOT EXISTS chat_domain_mention_employee_idx ON chat_domain_mention (employee_id, message_id);
