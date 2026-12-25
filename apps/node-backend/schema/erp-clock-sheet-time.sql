-- Bảng công: the Administrator sets the Vào / Ra of one person's day (ADR "Admin sửa giờ vào/ra ở Bảng công").
-- What the phone or HR's Excel recorded is not touched; deleting the row goes back to it. `prev` keeps the day mark
-- (clock_domain_sheetcell) the new times replaced. Every change is also in clock_domain_audit (sheet_time).
CREATE TABLE IF NOT EXISTS public.clock_domain_sheettime (
  employee_id uuid NOT NULL,
  date date NOT NULL,
  time_in varchar(5),
  time_out varchar(5),
  note text NOT NULL DEFAULT '',
  prev jsonb,
  by_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, date)
);
