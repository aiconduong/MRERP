-- Xin ra ngoài (18/12/2026): a fourth kind beside leave, late and early. late_minutes holds the minutes away; one day,
-- several a day allowed. Not leave: Bảng công and phép ignore it (the day keeps its own mark).
ALTER TABLE leave_domain_leaverequest DROP CONSTRAINT IF EXISTS leave_kind_minutes;
ALTER TABLE leave_domain_leaverequest ADD CONSTRAINT leave_kind_minutes CHECK (
  (kind = 'leave' AND late_minutes IS NULL) OR (kind IN ('late', 'early', 'out') AND late_minutes BETWEEN 1 AND 480 AND start_date = end_date));
