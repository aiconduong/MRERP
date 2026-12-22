-- ADR-0177 (22/12/2026): Góp ý & Báo lỗi (kiểu GitHub Issues). Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

CREATE TABLE IF NOT EXISTS feedback_domain_issue (
    uuid uuid PRIMARY KEY,
    number integer GENERATED ALWAYS AS IDENTITY UNIQUE,
    kind character varying(12) NOT NULL CHECK (kind IN ('bug', 'improvement')),
    title character varying(200) NOT NULL,
    body text NOT NULL,
    status character varying(12) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'in_progress', 'done', 'rejected')),
    author_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
    closed_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_domain_issue_list_idx ON feedback_domain_issue (closed_at, created_at DESC);

-- Bình luận và dòng ghi đổi trạng thái chung một luồng.
CREATE TABLE IF NOT EXISTS feedback_domain_comment (
    uuid uuid PRIMARY KEY,
    issue_id uuid NOT NULL REFERENCES feedback_domain_issue(uuid) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES people_domain_employee(uuid),
    action character varying(12) NOT NULL DEFAULT ''
        CHECK (action IN ('', 'approve', 'reject', 'start', 'done', 'close', 'reopen')),
    body text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS feedback_domain_comment_issue_idx ON feedback_domain_comment (issue_id, created_at);

INSERT INTO auth_permission (name, content_type_id, codename)
SELECT v.name, ct.id, v.codename
FROM (VALUES
    ('Duyệt góp ý', 'review_feedback'),
    ('Xử lý góp ý', 'handle_feedback')
) AS v (name, codename)
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
WHERE NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = v.codename);

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT g.id, p.id
FROM auth_group g
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'review_feedback'
WHERE g.name = 'People CEO'
  AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = g.id AND x.permission_id = p.id);

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT r.group_id, p.id
FROM people_domain_role r
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'review_feedback'
WHERE r.key = 'rank:ceo'
  AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = r.group_id AND x.permission_id = p.id);
