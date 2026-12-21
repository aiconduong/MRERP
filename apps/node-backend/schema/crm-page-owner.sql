-- ADR-0148: the holder of a Team's landing page (or whole landing domain). One holder per page in a Team.
CREATE TABLE IF NOT EXISTS public.crm_domain_pageowner (
    uuid uuid PRIMARY KEY,
    team_uuid uuid NOT NULL,
    page_key character varying(300) NOT NULL,
    employee_uuid uuid NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    reason text NOT NULL DEFAULT '',
    CONSTRAINT crm_page_owner_one_per_team UNIQUE (team_uuid, page_key)
);
