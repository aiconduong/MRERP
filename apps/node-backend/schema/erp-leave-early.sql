-- Xin về sớm (17/12/2026): a third kind beside leave and late. late_minutes holds the minutes of a time request:
-- minutes late for 'late', minutes early for 'early'. Neither is leave, so Bảng công and phép ignore both.
ALTER TABLE leave_domain_leaverequest DROP CONSTRAINT IF EXISTS leave_kind_minutes;
ALTER TABLE leave_domain_leaverequest ADD CONSTRAINT leave_kind_minutes CHECK (
  (kind = 'leave' AND late_minutes IS NULL) OR (kind IN ('late', 'early') AND late_minutes BETWEEN 1 AND 480 AND start_date = end_date));
