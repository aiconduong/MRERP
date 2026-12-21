-- ADR-0154 (bổ sung 16/12/2026): HR lets one person clock in with office wifi only (no phone key), with a reason and an
-- end date — for a phone without Face ID / fingerprint / screen lock, or a broken / lost phone. Adds columns only.
ALTER TABLE clock_domain_workmode ADD COLUMN IF NOT EXISTS wifi_only boolean NOT NULL DEFAULT false;
ALTER TABLE clock_domain_workmode ADD COLUMN IF NOT EXISTS wifi_only_reason text;
ALTER TABLE clock_domain_workmode ADD COLUMN IF NOT EXISTS wifi_only_until date;
ALTER TABLE clock_domain_workmode ADD COLUMN IF NOT EXISTS wifi_only_by_id uuid;
