-- ADR-0195 (24/12/2026): trang cá nhân (wall). Một cột trên bài Bảng tin: bài viết lên trang của ai.
-- NULL = bài Bảng tin như cũ. Chỉ thêm, chạy lại được nhiều lần.
-- Dùng cho test (platform/testing.ts) và prod (chạy một lần trước khi đổi bản).
SET search_path = public;

ALTER TABLE feed_domain_post ADD COLUMN IF NOT EXISTS wall_owner_id uuid REFERENCES people_domain_employee(uuid);
CREATE INDEX IF NOT EXISTS feed_domain_post_wall_owner_idx ON feed_domain_post (wall_owner_id, created_at DESC) WHERE wall_owner_id IS NOT NULL;
