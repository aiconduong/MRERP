-- ADR-0171 (19/12/2026): tiền phạt đi muộn của tháng tự cộng vào Quỹ trà sữa ngày 1 tháng sau.
-- Chỉ thêm cột và bảng mới. Chạy lại không đổi gì. Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node).
SET search_path = public;

-- Quỹ nhận tiền phạt đi muộn: chỉ một quỹ (Quỹ trà sữa có sẵn).
ALTER TABLE rewards_domain_fund ADD COLUMN IF NOT EXISTS takes_late_fines boolean NOT NULL DEFAULT false;
UPDATE rewards_domain_fund SET takes_late_fines = true WHERE uuid = '7ea00000-0000-4000-8000-000000000001' AND NOT takes_late_fines;
CREATE UNIQUE INDEX IF NOT EXISTS rewards_fund_one_late_fines ON rewards_domain_fund (takes_late_fines) WHERE takes_late_fines AND deleted_at IS NULL;

-- Mỗi tháng cộng đúng một lần; danh sách lúc cộng được giữ lại, sửa công về sau không đổi số đã cộng.
CREATE TABLE IF NOT EXISTS rewards_domain_latefinepost (
    month character(7) PRIMARY KEY CHECK (month ~ '^\d{4}-\d{2}$'),
    fund_id uuid NOT NULL REFERENCES rewards_domain_fund (uuid),
    total bigint NOT NULL CHECK (total >= 0),
    people jsonb NOT NULL,
    posted_at timestamp with time zone NOT NULL
);
