-- Xin đi muộn (17/12/2026): a late-arrival request lives beside leave requests (same routing, HR follow-up, review).
-- kind = 'late' carries how many minutes late; it is never leave, so Bảng công and phép ignore it.
ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS kind character varying(8) NOT NULL DEFAULT 'leave';
ALTER TABLE leave_domain_leaverequest ADD COLUMN IF NOT EXISTS late_minutes smallint NULL;
ALTER TABLE leave_domain_leaverequest DROP CONSTRAINT IF EXISTS leave_kind_minutes;
ALTER TABLE leave_domain_leaverequest ADD CONSTRAINT leave_kind_minutes CHECK (
  (kind = 'leave' AND late_minutes IS NULL) OR (kind = 'late' AND late_minutes BETWEEN 1 AND 480 AND start_date = end_date));
