-- ADR-0192 (24/12/2026): đính kèm của Task có thêm link và tài liệu trong mục Tài liệu (như Lịch), không chỉ tệp tải lên.
-- Chỉ thêm cột; đính kèm đang có là tệp ('file'). Link và tài liệu ghi file_path trỏ tới tên không có tệp, nên bản mã cũ vẫn chạy được.
-- Chạy trước khi lên máy chủ mới. Chạy lại không đổi gì.
SET search_path = public;

ALTER TABLE taskboard_domain_attachment ADD COLUMN IF NOT EXISTS kind character varying(8) NOT NULL DEFAULT 'file';   -- 'file' | 'doc' | 'link'
ALTER TABLE taskboard_domain_attachment ADD COLUMN IF NOT EXISTS url text NULL;                                       -- link: URL ngoài; doc: đường mở tài liệu trong app
ALTER TABLE taskboard_domain_attachment ADD COLUMN IF NOT EXISTS document_id uuid NULL;
