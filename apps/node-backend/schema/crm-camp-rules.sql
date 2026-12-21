-- ADR-0167 (18/12/2026): how a Team names its campaigns. One row per Team, the whole list is saved at once with a
-- version. A Team without a row uses DEFAULT_RULES (camp_rules.ts). Names are only checked: costs never read this.
CREATE TABLE IF NOT EXISTS public.crm_domain_campnamerules (
    team_uuid uuid PRIMARY KEY,
    rules jsonb NOT NULL,
    version integer NOT NULL DEFAULT 1,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone NOT NULL
);
