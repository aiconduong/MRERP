-- ADR-0178: wifi clock-in is tied to one registered phone. look = the hardware as every browser on it reports it;
-- look_ok = checked (nobody else's phone looks the same, or HR approved it). Adds columns only.
ALTER TABLE clock_domain_device ADD COLUMN IF NOT EXISTS look character varying(64);
ALTER TABLE clock_domain_device ADD COLUMN IF NOT EXISTS look_model character varying(40);
ALTER TABLE clock_domain_device ADD COLUMN IF NOT EXISTS look_ok boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS clock_device_look_idx ON clock_domain_device (look);
