-- ADR-0169 (19/12/2026): tab "Quỹ" trong Đánh giá & Đổi thưởng. Chỉ thêm bảng mới, không đổi dữ liệu cũ.
-- Dùng cho test (platform/testing.ts) và prod (chạy một lần trong mrerp_node). Chạy lại không tạo thêm quỹ mẫu.
SET search_path = public;

CREATE TABLE IF NOT EXISTS rewards_domain_fund (
    uuid uuid PRIMARY KEY,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    name character varying(120) NOT NULL,
    amount bigint NOT NULL CHECK (amount >= 0 AND amount <= 999999999999),
    note character varying(1000) NOT NULL DEFAULT '',
    -- Ảnh có sẵn (public/gifts/<photo>.webp) hoặc ảnh tải lên (photo_storage_key, MEDIA_ROOT/funds/...).
    photo character varying(32) NOT NULL DEFAULT '',
    photo_storage_key character varying(255) NOT NULL DEFAULT '',
    photo_content_type character varying(64) NOT NULL DEFAULT '',
    updated_by_id uuid NULL REFERENCES people_domain_employee (uuid) ON DELETE SET NULL,
    -- Xóa là ẩn đi: giữ dòng để tra lại.
    deleted_at timestamp with time zone NULL
);

INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo)
VALUES ('7ea00000-0000-4000-8000-000000000001', now(), now(), 'Quỹ trà sữa', 0, 'Trà sữa chung cho cả văn phòng.', 'milk-tea')
ON CONFLICT (uuid) DO NOTHING;
