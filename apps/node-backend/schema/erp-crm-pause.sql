-- ADR-0166 (18/12/2026): nút Tạm dừng CRM. One row; no row means CRM is open. Safe to run again.
CREATE TABLE IF NOT EXISTS people_domain_crmpause (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  paused boolean NOT NULL,
  changed_at timestamptz NOT NULL,
  changed_by_id uuid NOT NULL REFERENCES people_domain_employee(uuid)
);
