-- Hủy đơn (18/12/2026): who cancelled a request, when and why. status gets the value 'cancelled'. Safe to run again.
ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS cancelled_by_id uuid NULL REFERENCES people_domain_employee(uuid);
ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS cancelled_at timestamptz NULL;
ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS cancel_note varchar(300) NOT NULL DEFAULT '';
