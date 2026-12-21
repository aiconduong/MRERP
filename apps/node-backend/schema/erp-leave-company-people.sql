-- ADR-0164 (18/12/2026, addition): a company day may name people, next to or instead of the groups. Safe to run again.
ALTER TABLE leave_domain_companyday ADD COLUMN IF NOT EXISTS people uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE leave_domain_companyday DROP CONSTRAINT IF EXISTS companyday_groups;
ALTER TABLE leave_domain_companyday ADD CONSTRAINT companyday_groups CHECK (for_probation OR for_official OR cardinality(people) > 0);
