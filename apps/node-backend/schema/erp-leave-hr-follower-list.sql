-- 22/12/2026: ai hiện trong ô "Hành chính nhân sự" của đơn xin phép và theo thứ tự nào (position nhỏ nhất là mặc định).
-- Bảng rỗng, hoặc không ai trong bảng còn làm HCNS: ô hiện mọi người có quyền Nghiệp vụ HCNS như trước.
-- Dùng cho test (platform/testing.ts) và chạy một lần ở prod (mrerp_node) TRƯỚC khi đổi backend.
SET search_path = public;

CREATE TABLE IF NOT EXISTS leave_domain_hrfollower (
  employee_id uuid PRIMARY KEY REFERENCES people_domain_employee (uuid) ON DELETE CASCADE,
  position integer NOT NULL UNIQUE CHECK (position > 0)
);
