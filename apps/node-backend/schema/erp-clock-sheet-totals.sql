-- Bảng công tháng (17/12/2026): a number HR / CEO / admin typed over one total column of one person's month
-- (official, probation, t3, leave, holiday, late, early, off). Deleting the row goes back to what ERP counts;
-- every change is also in clock_domain_audit (sheet_total), shown in "Nhật ký".
CREATE TABLE IF NOT EXISTS clock_domain_sheettotal (
  employee_id uuid NOT NULL,
  month date NOT NULL,
  field varchar(16) NOT NULL,
  value numeric(5,1) NOT NULL,
  by_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, month, field)
);
