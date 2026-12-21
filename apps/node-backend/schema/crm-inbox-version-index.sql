-- 18/12/2026: the report data stamp (sales_reconciliation._version) counts a Team's whole Webcake inbox on every
-- report, freshness check and ranking. Without this index Postgres read the 329 MB inbox table (168 ms per Team);
-- with it the count, newest receipt and review sum come from the index alone.
-- On prod run it by hand as: CREATE INDEX CONCURRENTLY IF NOT EXISTS ... (same definition).
CREATE INDEX IF NOT EXISTS crm_inbox_team_version_idx
  ON public.crm_domain_webcakewebhookinbox (team_uuid) INCLUDE (last_received_at, review_version, uuid);
