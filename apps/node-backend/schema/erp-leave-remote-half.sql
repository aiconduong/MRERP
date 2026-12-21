-- ADR-0164 (18/12/2026, addition): a remote day may be opened for one half. 'all' = the person picks whole day or a half. Safe to run again.
ALTER TABLE leave_domain_remotegrant ADD COLUMN IF NOT EXISTS period varchar(3) NOT NULL DEFAULT 'all';
ALTER TABLE leave_domain_remotegrant DROP CONSTRAINT IF EXISTS remotegrant_period;
ALTER TABLE leave_domain_remotegrant ADD CONSTRAINT remotegrant_period CHECK (period IN ('all', 'am', 'pm'));
