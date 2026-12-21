-- ADR-0161 (16/12/2026): ma trận phân quyền. Mỗi vai trò (cấp bậc, chức danh, vai trò thêm) là một auth_group riêng;
-- nhóm của tài khoản = nhóm của các vai trò khớp hồ sơ + kiêm nhiệm. Bảng vai trò trống cho tới khi chạy
-- adopt_role_matrix --commit, nên chạy file này không đổi quyền của ai. Chạy lại được nhiều lần.
SET search_path = public;

CREATE TABLE IF NOT EXISTS people_domain_role (
    key character varying(80) PRIMARY KEY,
    label character varying(80) NOT NULL,
    kind character varying(10) NOT NULL CHECK (kind IN ('rank', 'title', 'extra')),
    match_value character varying(80) NULL,
    group_id integer NOT NULL UNIQUE REFERENCES auth_group (id) DEFERRABLE INITIALLY DEFERRED,
    position integer NOT NULL DEFAULT 0,
    version integer NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS people_domain_roleassignment (
    id bigserial PRIMARY KEY,
    employee_id uuid NOT NULL REFERENCES people_domain_employee (uuid) DEFERRABLE INITIALLY DEFERRED,
    role_key character varying(80) NOT NULL REFERENCES people_domain_role (key) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL,
    created_by_id integer NULL,
    UNIQUE (employee_id, role_key)
);

-- Bản chụp nhóm và quyền cấp riêng trước khi chuyển, để adopt_role_matrix --rollback trả lại đúng như cũ.
CREATE TABLE IF NOT EXISTS people_domain_rolematrixbackup (
    user_id integer PRIMARY KEY,
    groups jsonb NOT NULL,
    direct jsonb NOT NULL,
    taken_at timestamp with time zone NOT NULL
);

-- Hai quyền mới, gắn vào content type people_domain.employee.
INSERT INTO auth_permission (name, content_type_id, codename)
SELECT v.name, ct.id, v.codename
FROM (VALUES
    ('Nghiệp vụ HCNS: theo dõi đơn nghỉ, mã chấm công, nhận báo chấm công', 'hr_operations'),
    ('Đưa người vào vai trò có quyền nhạy cảm', 'assign_sensitive_role')
) AS v (name, codename)
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
WHERE NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = v.codename);

-- Trước khi chuyển, hành vi giữ nguyên: People HR có cả hai, People CEO có assign_sensitive_role.
INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT g.id, p.id
FROM (VALUES ('People HR', 'hr_operations'), ('People HR', 'assign_sensitive_role'), ('People CEO', 'assign_sensitive_role'))
    AS v (group_name, codename)
JOIN auth_group g ON g.name = v.group_name
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = v.codename
WHERE NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = g.id AND x.permission_id = p.id);
