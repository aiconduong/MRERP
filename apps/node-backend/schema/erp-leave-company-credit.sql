-- ADR-0164 (19/12/2026, addition): HR types the công of a company day (above 0, up to 10, one decimal). Safe to run again.
ALTER TABLE leave_domain_companyday DROP CONSTRAINT IF EXISTS companyday_mode;
ALTER TABLE leave_domain_companyday ADD CONSTRAINT companyday_mode CHECK (mode ~ '^(leave|10|[1-9](\.[1-9])?|0\.[1-9])$');
