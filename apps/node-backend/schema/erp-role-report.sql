-- ADR-0174 (19/12/2026): Báo cáo Ads / Báo cáo Test — báo cáo ngày của người Ads và Tester: ảnh + chữ, cả Team đọc.
-- Chỉ thêm cột và bảng. Chạy lại không tạo thêm.
SET search_path = public;

-- Báo cáo ngày / tuần / tháng (ADR-0172) có còn bắt buộc không. ADR-0174 bỏ bắt buộc: khi lên bản này chạy thêm
--   UPDATE report_domain_setting SET owed = false;
ALTER TABLE report_domain_setting ADD COLUMN IF NOT EXISTS owed boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS report_domain_rolepaper (
    uuid uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(4) NOT NULL,
    day date NOT NULL,
    body text NOT NULL DEFAULT '', -- chữ đang viết, chỉ người viết thấy
    sent jsonb NULL, -- bản Team đọc: {text, pictures: [uuid]}, chụp lại mỗi lần gửi
    first_sent_at timestamp with time zone NULL, -- quyết định đúng hạn hay muộn
    sent_at timestamp with time zone NULL,
    due_at timestamp with time zone NULL,
    reminded_at timestamp with time zone NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT report_rolepaper_kind_ck CHECK (kind IN ('ads', 'test')),
    CONSTRAINT report_rolepaper_sent_ck CHECK ((sent IS NULL) = (sent_at IS NULL) AND (sent IS NULL) = (first_sent_at IS NULL) AND (sent IS NULL) = (due_at IS NULL)),
    CONSTRAINT report_rolepaper_one UNIQUE (owner_id, kind, day)
);
CREATE INDEX IF NOT EXISTS report_domain_rolepaper_day_idx ON report_domain_rolepaper (kind, day);

CREATE TABLE IF NOT EXISTS report_domain_rolepicture (
    uuid uuid PRIMARY KEY,
    paper_id uuid NOT NULL REFERENCES report_domain_rolepaper(uuid) ON DELETE CASCADE,
    storage_key character varying(200) NOT NULL,
    content_type character varying(120) NOT NULL,
    size bigint NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_domain_rolepicture_paper_idx ON report_domain_rolepicture (paper_id);

-- Người nhân sự chọn thêm ở "Gửi cho": đọc được báo cáo loại đó của người viết, giữ cho các ngày sau tới khi bị bỏ.
CREATE TABLE IF NOT EXISTS report_domain_rolealso (
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(4) NOT NULL,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, kind, employee_id),
    CONSTRAINT report_rolealso_kind_ck CHECK (kind IN ('ads', 'test')),
    CONSTRAINT report_rolealso_other_ck CHECK (owner_id <> employee_id)
);
CREATE INDEX IF NOT EXISTS report_domain_rolealso_who_idx ON report_domain_rolealso (employee_id, kind);
