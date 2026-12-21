-- Giải trình quên chấm công (17/12/2026, theo Lark): staff send a short text form (which punch was forgotten, the real time,
-- a reason) to HCNS; HCNS / CEO / admin approve or reject. An approved row is read by recomputeDay and fills the missing
-- first-in / last-out of that day. A rejected one may be sent again (a new row).
CREATE TABLE IF NOT EXISTS clock_domain_fix (
  id bigserial PRIMARY KEY,
  employee_id uuid NOT NULL,
  date date NOT NULL,
  kind varchar(4) NOT NULL,
  time_in varchar(5),
  time_out varchar(5),
  reason text NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by_id uuid,
  decided_by_name varchar(80),
  decided_at timestamptz,
  note text
);
CREATE INDEX IF NOT EXISTS clock_domain_fix_emp_date ON clock_domain_fix (employee_id, date);
CREATE INDEX IF NOT EXISTS clock_domain_fix_status ON clock_domain_fix (status, created_at);
