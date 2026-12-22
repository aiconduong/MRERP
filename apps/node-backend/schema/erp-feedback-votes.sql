-- ADR-0177 (22/12/2026): Nút ▲ "Tôi cũng bị" cho Góp ý & Báo lỗi. Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

CREATE TABLE IF NOT EXISTS feedback_domain_vote (
    issue_id uuid NOT NULL REFERENCES feedback_domain_issue(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (issue_id, employee_id)
);
