-- ADR-0154 (15/12/2026): chấm công bằng điện thoại, chép từ work.mrecom.vn (routes/attendance-clock.js).
-- Chỉ tạo bảng mới, không đụng bảng cũ. Dùng cho test và migration prod (chạy một lần trong mrerp_node, user mrerp).
-- Giờ vào/ra ghi vào bảng công qua leave_domain_attendancerecord (đợt nhập "Chấm công điện thoại" mỗi tháng).
SET search_path = public;

-- Thiết lập chung (một dòng): wifi văn phòng, cách chấm, mốc mã nhân sự phải chấm công, ca làm.
CREATE TABLE IF NOT EXISTS clock_domain_office (
    id integer PRIMARY KEY CHECK (id = 1),
    ip_prefixes text NOT NULL DEFAULT '',
    quick_mode boolean NOT NULL DEFAULT true,
    selfie_required boolean NOT NULL DEFAULT true,
    required_from_code character varying(64) NOT NULL DEFAULT 'MRE003',
    work_start character varying(5) NOT NULL DEFAULT '08:00',
    work_end character varying(5) NOT NULL DEFAULT '17:30',
    updated_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);
INSERT INTO clock_domain_office (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Hình thức làm việc từng người (không có dòng = Văn phòng).
CREATE TABLE IF NOT EXISTS clock_domain_workmode (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    work_mode character varying(8) NOT NULL DEFAULT 'office' CHECK (work_mode IN ('office', 'remote')),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clock_domain_consent (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    version character varying(32) NOT NULL,
    accepted_at timestamp with time zone NOT NULL DEFAULT now(),
    ip character varying(64) NOT NULL DEFAULT '',
    user_agent character varying(300) NOT NULL DEFAULT ''
);

-- Thiết bị: mỗi người một máy đang dùng; khóa Face ID / vân tay (passkey) lưu khóa công khai dạng JWK.
CREATE TABLE IF NOT EXISTS clock_domain_device (
    id bigserial PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    device_id character varying(64) NOT NULL,
    label character varying(60) NOT NULL DEFAULT '',
    status character varying(10) NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'blocked', 'replaced')),
    first_seen timestamp with time zone NOT NULL DEFAULT now(),
    last_seen timestamp with time zone NOT NULL DEFAULT now(),
    token_hash character varying(64),
    fp_hash character varying(64),
    photo bytea,
    reason character varying(300),
    credential_id character varying(512),
    public_key text,
    alg integer,
    counter bigint NOT NULL DEFAULT 0,
    transports jsonb NOT NULL DEFAULT '[]',
    passkey_at timestamp with time zone,
    CONSTRAINT clock_device_uniq UNIQUE (employee_id, device_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS clock_device_cred_uniq ON clock_domain_device (credential_id) WHERE credential_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS clock_device_token_idx ON clock_domain_device (token_hash);

-- Thử thách dùng một lần (2 phút): kind 'punch' (chấm công) hoặc 'register' (tạo khóa).
CREATE TABLE IF NOT EXISTS clock_domain_challenge (
    nonce character varying(64) PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    kind character varying(10) NOT NULL,
    wa_challenge character varying(128) NOT NULL,
    device_row bigint,
    expires_at timestamp with time zone NOT NULL,
    used boolean NOT NULL DEFAULT false
);

-- Mỗi lần chấm là một sự kiện chỉ thêm, nối chuỗi băm (prev_hash → hash).
CREATE TABLE IF NOT EXISTS clock_domain_event (
    id bigserial PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee(uuid) ON DELETE CASCADE,
    type character varying(3) NOT NULL CHECK (type IN ('in', 'out')),
    server_ts timestamp with time zone NOT NULL,
    local_date date NOT NULL,
    local_time character varying(8) NOT NULL,
    work_mode character varying(8) NOT NULL,
    device_row bigint,
    device_id character varying(64),
    device_label character varying(60) NOT NULL DEFAULT '',
    ip character varying(64) NOT NULL DEFAULT '',
    user_agent character varying(300) NOT NULL DEFAULT '',
    webauthn boolean NOT NULL DEFAULT false,
    fp_hash character varying(64),
    photo bytea,
    photo_sha character varying(64),
    flags jsonb NOT NULL DEFAULT '[]',
    status character varying(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'review', 'approved', 'rejected')),
    review_by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    review_at timestamp with time zone,
    review_note character varying(300),
    prev_hash character varying(64) NOT NULL DEFAULT '',
    hash character varying(64) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS clock_event_emp_date_idx ON clock_domain_event (employee_id, local_date);
CREATE INDEX IF NOT EXISTS clock_event_status_idx ON clock_domain_event (status, local_date);

CREATE TABLE IF NOT EXISTS clock_domain_audit (
    id bigserial PRIMARY KEY,
    employee_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    date date,
    action character varying(40) NOT NULL,
    new_json jsonb NOT NULL DEFAULT '{}',
    reason character varying(300) NOT NULL DEFAULT '',
    by_id uuid REFERENCES people_domain_employee(uuid) ON DELETE SET NULL,
    by_name character varying(160) NOT NULL DEFAULT '',
    at timestamp with time zone NOT NULL DEFAULT now()
);
