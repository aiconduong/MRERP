-- ADR-0168 (18/12/2026): một người có thể ở 2 Team (2 thị trường), làm cả Ads và Test, và có Nhật ký sự nghiệp.
-- Chỉ thêm cột có giá trị mặc định và 2 bảng mới, không đổi dữ liệu cũ. Chạy lại nhiều lần vẫn an toàn.
-- Dùng cho test (platform/testing.ts) và migration prod (chạy một lần trong mrerp_node).
SET search_path = public;

-- '' = một vị trí. Chỉ nhận cặp một vị trí Ads + Test (job_titles.ts valid_pair).
ALTER TABLE people_domain_employee ADD COLUMN IF NOT EXISTS second_job_title character varying(120) NOT NULL DEFAULT '';

-- Team thứ hai của một người; team_id và market trên hồ sơ vẫn là Team chính.
CREATE TABLE IF NOT EXISTS people_domain_extrateam (
  uuid uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
  team_id uuid NOT NULL REFERENCES people_domain_team(uuid),
  market character varying(8) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  created_by_id integer REFERENCES auth_user(id),
  UNIQUE (employee_id, team_id)
);
CREATE INDEX IF NOT EXISTS people_domain_extrateam_team ON people_domain_extrateam (team_id);

-- Giai đoạn cũ HR/CEO nhập tay. Phần tự ghi dựng từ lịch sử hệ thống (career.ts), không lưu ở đây.
CREATE TABLE IF NOT EXISTS people_domain_careerentry (
  uuid uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
  date_from date,
  date_to date,
  job_title character varying(120) NOT NULL DEFAULT '',
  team_name character varying(120) NOT NULL DEFAULT '',
  market character varying(8) NOT NULL DEFAULT '',
  note character varying(300) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  created_by_id integer REFERENCES auth_user(id),
  CHECK (date_from IS NULL OR date_to IS NULL OR date_from <= date_to)
);
CREATE INDEX IF NOT EXISTS people_domain_careerentry_employee ON people_domain_careerentry (employee_id);
