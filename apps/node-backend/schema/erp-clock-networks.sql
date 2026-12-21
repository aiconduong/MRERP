-- ADR-0154 bổ sung 16/12/2026: nhiều mạng văn phòng có tên, và mạng nhân sự vừa mở trang Chấm công (để HR nhận ra mạng công ty).
-- clock_domain_office.ip_prefixes vẫn được ghi theo bảng này (bản cũ đọc được khi quay lui).
CREATE TABLE IF NOT EXISTS clock_domain_network (
    id serial PRIMARY KEY,
    entry character varying(64) NOT NULL UNIQUE,
    label character varying(60) NOT NULL DEFAULT '',
    added_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    added_at timestamp with time zone NOT NULL DEFAULT now()
);
INSERT INTO clock_domain_network (entry)
SELECT DISTINCT trim(x) FROM clock_domain_office, unnest(string_to_array(ip_prefixes, ',')) AS x
WHERE id = 1 AND trim(x) <> ''
ON CONFLICT (entry) DO NOTHING;

-- Mỗi người, mỗi mạng: lần đầu / lần cuối mở trang Chấm công hoặc chấm. Giữ 30 ngày.
CREATE TABLE IF NOT EXISTS clock_domain_netseen (
    entry character varying(64) NOT NULL,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    first_seen timestamp with time zone NOT NULL DEFAULT now(),
    last_seen timestamp with time zone NOT NULL DEFAULT now(),
    hits integer NOT NULL DEFAULT 1,
    PRIMARY KEY (entry, employee_id)
);
CREATE INDEX IF NOT EXISTS clock_domain_netseen_last ON clock_domain_netseen (last_seen);
