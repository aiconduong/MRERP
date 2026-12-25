-- ADR 20261225 (Check-in và phân quyền báo cáo): Leader chọn ai phải gửi gì và đầu mục; Check-in riêng; người viết tự chọn người nhận.
-- Chỉ thêm bảng và cột mới, chạy lại nhiều lần được.
CREATE TABLE IF NOT EXISTS report_domain_duty (
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    duty character varying(8) NOT NULL,
    is_on boolean NOT NULL,
    since date NOT NULL, -- chỉ tính thiếu từ ngày được chọn
    updated_by_id uuid NULL REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, duty),
    CONSTRAINT report_duty_ck CHECK (duty IN ('checkin', 'day', 'week', 'month', 'role'))
);
CREATE TABLE IF NOT EXISTS report_domain_rule (
    scope character varying(36) NOT NULL, -- uuid của Team, hoặc 'ceo' cho người gửi CEO
    kind character varying(8) NOT NULL,
    chosen boolean NOT NULL DEFAULT false, -- Leader đã chọn người cho loại này: ai không được tích là không phải gửi
    sections jsonb NOT NULL DEFAULT '[]'::jsonb,
    PRIMARY KEY (scope, kind),
    CONSTRAINT report_rule_kind_ck CHECK (kind IN ('day', 'week', 'month'))
);
CREATE TABLE IF NOT EXISTS report_domain_checkin (
    uuid uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    day date NOT NULL,
    link character varying(2000) NOT NULL DEFAULT '',
    body text NOT NULL DEFAULT '',
    first_sent_at timestamp with time zone NULL,
    sent_at timestamp with time zone NULL,
    due_at timestamp with time zone NULL,
    reminded_at timestamp with time zone NULL,
    CONSTRAINT report_checkin_one UNIQUE (owner_id, day)
);
CREATE INDEX IF NOT EXISTS report_domain_checkin_day_idx ON report_domain_checkin (day);

ALTER TABLE report_domain_paper ADD COLUMN IF NOT EXISTS parts jsonb NOT NULL DEFAULT '{}'::jsonb; -- {đầu mục: nội dung}
ALTER TABLE report_domain_paper ADD COLUMN IF NOT EXISTS skip_leader boolean NOT NULL DEFAULT false;
ALTER TABLE report_domain_paper ADD COLUMN IF NOT EXISTS to_chosen boolean NOT NULL DEFAULT false; -- false: lấy người nhận của kỳ gửi trước
ALTER TABLE report_domain_rolepaper ADD COLUMN IF NOT EXISTS skip_leader boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS report_domain_rolechoice (
    owner_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(8) NOT NULL,
    to_leader boolean NOT NULL,
    PRIMARY KEY (owner_id, kind)
);
