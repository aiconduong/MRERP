-- 14/12/2026: đơn xin nghỉ có thêm người Hành chính nhân sự theo dõi (nhóm "People HR"). Người này chỉ nhận thông báo và
-- xem đơn, không duyệt. Cột cho phép rỗng: đơn cũ giữ nguyên. Dùng cho test (platform/testing.ts) và chạy một lần ở prod (mrerp_node).
SET search_path = public;

ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS hr_follower_id uuid NULL
  REFERENCES people_domain_employee (uuid) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS leave_domain_leaverequest_hr_follower_idx ON leave_domain_leaverequest (hr_follower_id);
