-- ADR-0215: người nhận Báo cáo Ads / Test đã mở báo cáo lúc nào. Chỉ thêm bảng mới, chạy lại nhiều lần được.
CREATE TABLE IF NOT EXISTS report_domain_roleseen (
    paper_id uuid NOT NULL REFERENCES report_domain_rolepaper(uuid) ON DELETE CASCADE,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    seen_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (paper_id, employee_id)
);
