-- ADR-0178: Quyền cấp riêng cho từng nhân sự (có hạn, thu hồi mềm). Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

CREATE TABLE IF NOT EXISTS people_domain_permissiongrant (
    uuid uuid PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
    code character varying(150) NOT NULL,
    expires_at timestamptz NULL,
    note character varying(500) NOT NULL DEFAULT '',
    granted_by_id integer NULL,
    created_at timestamptz NOT NULL,
    revoked_at timestamptz NULL,
    revoked_by_id integer NULL
);
CREATE INDEX IF NOT EXISTS people_domain_permissiongrant_active_idx
    ON people_domain_permissiongrant (employee_id) WHERE revoked_at IS NULL;
