-- ADR 20261224-tin-nhan-tag-tat-ca: tin nhắn nhắc cả nhóm (@Tất cả). Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

ALTER TABLE chat_domain_message ADD COLUMN IF NOT EXISTS tag_all boolean NOT NULL DEFAULT false;
