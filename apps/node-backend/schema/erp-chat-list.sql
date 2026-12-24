-- ADR-0200 (24/12/2026): ẩn cuộc trò chuyện khỏi danh sách của một người, biệt danh trong cuộc trò chuyện. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

-- Ẩn tới tin số này: có tin mới (số lớn hơn) thì cuộc trò chuyện tự hiện lại. -1 là không ẩn.
ALTER TABLE chat_domain_member ADD COLUMN IF NOT EXISTS hidden_id bigint NOT NULL DEFAULT -1;
-- Biệt danh của người này trong cuộc trò chuyện này (mọi người trong đó cùng thấy). Rỗng là dùng tên thật.
ALTER TABLE chat_domain_member ADD COLUMN IF NOT EXISTS nickname character varying(40) NOT NULL DEFAULT '';
