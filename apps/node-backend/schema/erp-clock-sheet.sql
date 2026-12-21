-- Bảng công kiểu lưới tháng (16/12/2026): HR's own mark for one person's day, over what ERP fills in.
-- Deleting the row goes back to the automatic mark; every change is also in clock_domain_audit (sheet_cell).
CREATE TABLE IF NOT EXISTS clock_domain_sheetcell (
  employee_id uuid NOT NULL,
  date date NOT NULL,
  mark varchar(8) NOT NULL,
  note text NOT NULL DEFAULT '',
  by_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, date)
);
