-- TASK-024 (ADR-0183): Bảng lương tháng tính trên Bảng công.
SET search_path = public;

CREATE TABLE IF NOT EXISTS payroll_domain_profile (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    base_salary bigint NOT NULL DEFAULT 0,
    responsibility_allowance bigint NOT NULL DEFAULT 0,
    other_allowance bigint NOT NULL DEFAULT 0,
    phone_allowance bigint NOT NULL DEFAULT 0,
    bhxh_enabled boolean NOT NULL DEFAULT false,
    bhxh_salary bigint NOT NULL DEFAULT 5700000,
    official_on date NULL,
    payment_method varchar(8) NOT NULL DEFAULT 'transfer' CHECK (payment_method IN ('transfer', 'cash')),
    updated_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payroll_domain_entry (
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    month date NOT NULL,
    kpi_win bigint NOT NULL DEFAULT 0,
    kpi_ads bigint NOT NULL DEFAULT 0,
    bonus_holiday bigint NOT NULL DEFAULT 0,
    bonus_week_month bigint NOT NULL DEFAULT 0,
    bonus_quarter bigint NOT NULL DEFAULT 0,
    add_other bigint NOT NULL DEFAULT 0,
    add_other_reason text NOT NULL DEFAULT '',
    minus_other bigint NOT NULL DEFAULT 0,
    minus_other_reason text NOT NULL DEFAULT '',
    reduce_85 boolean NOT NULL DEFAULT false,
    reduce_reason text NOT NULL DEFAULT '',
    paid bigint NOT NULL DEFAULT 0,
    note text NOT NULL DEFAULT '',
    days_official numeric(5,1) NULL,
    days_probation numeric(5,1) NULL,
    days_t3 numeric(5,1) NULL,
    late_count int NULL,
    company_transfer bigint NULL,
    updated_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, month)
);

CREATE TABLE IF NOT EXISTS payroll_domain_month (
    month date PRIMARY KEY,
    locked_at timestamptz NOT NULL,
    locked_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    rows jsonb NOT NULL
);

INSERT INTO auth_permission (name, content_type_id, codename)
SELECT 'Quản lý bảng lương', ct.id, 'manage_payroll'
FROM django_content_type ct
WHERE ct.app_label = 'people_domain' AND ct.model = 'employee'
  AND NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = 'manage_payroll');

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT DISTINCT g.id, p.id
FROM auth_group g
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'manage_payroll'
WHERE (
    g.name = 'People CEO'
    OR EXISTS (
        SELECT 1 FROM auth_group_permissions agp
        JOIN auth_permission hp ON hp.id = agp.permission_id
        WHERE agp.group_id = g.id AND hp.content_type_id = ct.id AND hp.codename = 'hr_operations'
    )
    OR EXISTS (SELECT 1 FROM people_domain_role r WHERE r.group_id = g.id AND r.key = 'rank:ceo')
)
  AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = g.id AND x.permission_id = p.id);

