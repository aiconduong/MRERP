-- ADR-0198 (24/12/2026): tương tác Bảng tin: nhắc tên, bình chọn, bình luận có ảnh/nhãn dán, lưu bài, ai đã xem.
-- Chỉ thêm, chạy lại được nhiều lần. Chạy trước khi đổi bản máy chủ.
SET search_path = public;

ALTER TABLE feed_domain_comment ADD COLUMN IF NOT EXISTS sticker character varying(40) NOT NULL DEFAULT '';
ALTER TABLE feed_domain_comment ADD COLUMN IF NOT EXISTS photo_key character varying(500) NOT NULL DEFAULT '';
ALTER TABLE feed_domain_comment ADD COLUMN IF NOT EXISTS photo_name character varying(255) NOT NULL DEFAULT '';
ALTER TABLE feed_domain_comment ADD COLUMN IF NOT EXISTS photo_type character varying(120) NOT NULL DEFAULT '';

-- Chỉ thông báo chính thức đăng từ bản này mới đếm người xem; bài cũ không có số.
ALTER TABLE feed_domain_post ADD COLUMN IF NOT EXISTS track_seen boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS feed_domain_seen (
    post_id uuid NOT NULL REFERENCES feed_domain_post(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL,
    PRIMARY KEY (post_id, employee_id)
);

CREATE TABLE IF NOT EXISTS feed_domain_saved (
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    post_id uuid NOT NULL REFERENCES feed_domain_post(uuid) ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (employee_id, post_id)
);

-- comment_id NULL = nhắc trong bài.
CREATE TABLE IF NOT EXISTS feed_domain_mention (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    post_id uuid NOT NULL REFERENCES feed_domain_post(uuid) ON DELETE CASCADE,
    comment_id uuid REFERENCES feed_domain_comment(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    name character varying(255) NOT NULL
);
CREATE INDEX IF NOT EXISTS feed_domain_mention_post_idx ON feed_domain_mention (post_id);

CREATE TABLE IF NOT EXISTS feed_domain_poll (
    post_id uuid PRIMARY KEY REFERENCES feed_domain_post(uuid) ON DELETE CASCADE,
    multiple boolean NOT NULL DEFAULT false,
    closes_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_domain_polloption (
    uuid uuid PRIMARY KEY,
    post_id uuid NOT NULL REFERENCES feed_domain_poll(post_id) ON DELETE CASCADE,
    position smallint NOT NULL,
    text character varying(80) NOT NULL,
    UNIQUE (post_id, position)
);
CREATE TABLE IF NOT EXISTS feed_domain_pollvote (
    option_id uuid NOT NULL REFERENCES feed_domain_polloption(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (option_id, employee_id)
);
