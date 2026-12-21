-- ADR-0164 (18/12/2026): Ngày nghỉ chung, Làm remote. Safe to run again.

-- Ngày nghỉ chung: one rule for a span of days. mode '1' / '1.5' / '2' = công credited to the people of the ticked
-- groups; 'leave' = the day is paid leave taken from their balance.
CREATE TABLE IF NOT EXISTS leave_domain_companyday (
  uuid uuid PRIMARY KEY,
  name varchar(80) NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  for_probation boolean NOT NULL,
  for_official boolean NOT NULL,
  mode varchar(8) NOT NULL,
  created_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT companyday_span CHECK (start_date <= end_date AND end_date - start_date <= 30),
  CONSTRAINT companyday_groups CHECK (for_probation OR for_official),
  CONSTRAINT companyday_mode CHECK (mode IN ('1', '1.5', '2', 'leave'))
);
CREATE INDEX IF NOT EXISTS leave_domain_companyday_span ON leave_domain_companyday (start_date, end_date);

-- Làm remote: a day the Leader (or HR / CEO) opened for one person. request_id is set once the person confirmed it.
CREATE TABLE IF NOT EXISTS leave_domain_remotegrant (
  uuid uuid PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
  date date NOT NULL,
  granted_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
  request_id uuid REFERENCES leave_domain_leaverequest(uuid),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT remotegrant_one_a_day UNIQUE (employee_id, date)
);
CREATE INDEX IF NOT EXISTS leave_domain_remotegrant_date ON leave_domain_remotegrant (date);

-- A fifth kind of request: remote (one whole day, no minutes).
ALTER TABLE leave_domain_leaverequest DROP CONSTRAINT IF EXISTS leave_kind_minutes;
ALTER TABLE leave_domain_leaverequest ADD CONSTRAINT leave_kind_minutes CHECK (
  (kind = 'leave' AND late_minutes IS NULL) OR (kind = 'remote' AND late_minutes IS NULL AND start_date = end_date)
  OR (kind IN ('late', 'early', 'out') AND late_minutes BETWEEN 1 AND 480 AND start_date = end_date));

-- Quyền quản lý Ngày nghỉ chung: CEO và HCNS trong ma trận (ADR-0161).
INSERT INTO auth_permission (name, content_type_id, codename)
SELECT 'Quản lý ngày nghỉ chung', ct.id, 'manage_company_days'
FROM django_content_type ct
WHERE ct.app_label = 'leave_domain' AND ct.model = 'leaverequest'
  AND NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = 'manage_company_days');

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT r.group_id, p.id
FROM people_domain_role r
JOIN django_content_type ct ON ct.app_label = 'leave_domain' AND ct.model = 'leaverequest'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'manage_company_days'
WHERE r.key IN ('rank:ceo', 'title:HCNS')
  AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = r.group_id AND x.permission_id = p.id);
