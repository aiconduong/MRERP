-- User 16/12/2026 (Báo cáo chi phí → Mục tiêu tuần / Mục tiêu tháng): a sales target per person. A month row (period
-- 'month', start = 1st of the month) is set by the Team's Leader or CEO; a week row (period 'week', start = Monday) is
-- only an override — without one the week target is the month target spread over the month's days. Display only.
CREATE TABLE IF NOT EXISTS public.crm_domain_personsalestarget (
    uuid uuid PRIMARY KEY,
    team_uuid uuid NOT NULL,
    employee_uuid uuid NOT NULL,
    period character varying(8) NOT NULL,
    start date NOT NULL,
    target numeric(18,0) NOT NULL,
    version integer NOT NULL DEFAULT 1,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT crm_person_target_period CHECK (period IN ('month', 'week')),
    CONSTRAINT crm_person_target_positive CHECK (target >= 0),
    CONSTRAINT crm_person_target_one UNIQUE (team_uuid, employee_uuid, period, start)
);
