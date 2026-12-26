-- User 26/12/2026 ("Sao và đổi thưởng"): the giver chooses the name shown (real name, a nickname, or unnamed), a short
-- reason; the company makes its own gifts to give with stars; each person may save stars for one gift.
-- Safe to run again. The old code does not read the new columns or tables, so this runs before the new code.
SET search_path = public;

-- Gifts given before today were promised a hidden giver (25/12/2026): they stay unnamed. The app sends 'name' from now on.
ALTER TABLE rewards_domain_stargift ADD COLUMN IF NOT EXISTS show_as character varying(8) NOT NULL DEFAULT 'anon';
ALTER TABLE rewards_domain_stargift ADD COLUMN IF NOT EXISTS nickname character varying(30) NOT NULL DEFAULT '';
ALTER TABLE rewards_domain_stargift ADD COLUMN IF NOT EXISTS reason character varying(40) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS rewards_domain_stargift_created_at ON rewards_domain_stargift (created_at);

CREATE TABLE IF NOT EXISTS rewards_domain_stargiftkind (
    uuid uuid PRIMARY KEY,
    created_at timestamp with time zone NOT NULL,
    name character varying(30) NOT NULL,
    stars integer NOT NULL UNIQUE CHECK (stars > 0),
    kind character varying(8) NOT NULL CHECK (kind IN ('rose', 'heart', 'box', 'crown', 'rocket')),
    picture_storage_key character varying(255) NOT NULL,
    picture_content_type character varying(100) NOT NULL,
    created_by_id uuid NULL REFERENCES people_domain_employee (uuid) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS rewards_domain_wish (
    employee_id uuid PRIMARY KEY REFERENCES people_domain_employee (uuid) DEFERRABLE INITIALLY DEFERRED,
    gift_id uuid NOT NULL REFERENCES rewards_domain_rewardgift (uuid) ON DELETE CASCADE,
    updated_at timestamp with time zone NOT NULL
);

-- "Quản lý quà" for the CEO (HCNS has it already).
INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT DISTINCT g.id, p.id
FROM auth_group g
JOIN django_content_type ct ON ct.app_label = 'rewards_domain'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'manage_gift_catalog'
WHERE (g.name = 'People CEO' OR EXISTS (SELECT 1 FROM people_domain_role r WHERE r.group_id = g.id AND r.key = 'rank:ceo'))
AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = g.id AND x.permission_id = p.id);

-- An extra role "Quản lý quà" that Quản trị hệ thống adds people to or removes them from; it starts with MRE061 and MRE002.
-- Only where the role matrix is in use.
INSERT INTO auth_group (name)
SELECT 'Role · Quản lý quà' WHERE EXISTS (SELECT 1 FROM people_domain_role)
AND NOT EXISTS (SELECT 1 FROM auth_group WHERE name = 'Role · Quản lý quà');

INSERT INTO people_domain_role (key, label, kind, match_value, group_id, position, version)
SELECT 'extra:gift_manager', 'Quản lý quà', 'extra', NULL, g.id, COALESCE((SELECT MAX(position) FROM people_domain_role), 0) + 1, 1
FROM auth_group g WHERE g.name = 'Role · Quản lý quà'
AND NOT EXISTS (SELECT 1 FROM people_domain_role WHERE key = 'extra:gift_manager');

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT r.group_id, p.id
FROM people_domain_role r
JOIN django_content_type ct ON ct.app_label = 'rewards_domain'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'manage_gift_catalog'
WHERE r.key = 'extra:gift_manager'
AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = r.group_id AND x.permission_id = p.id);

INSERT INTO people_domain_roleassignment (employee_id, role_key, created_at, created_by_id)
SELECT e.uuid, r.key, now(), NULL
FROM people_domain_employee e JOIN people_domain_role r ON r.key = 'extra:gift_manager'
WHERE e.employee_code IN ('MRE061', 'MRE002') AND e.employment_status IN ('probation', 'official')
ON CONFLICT (employee_id, role_key) DO NOTHING;

INSERT INTO auth_user_groups (user_id, group_id)
SELECT e.identity_user_id, r.group_id
FROM people_domain_roleassignment a
JOIN people_domain_role r ON r.key = a.role_key AND r.key = 'extra:gift_manager'
JOIN people_domain_employee e ON e.uuid = a.employee_id
WHERE e.identity_user_id IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM auth_user_groups x WHERE x.user_id = e.identity_user_id AND x.group_id = r.group_id);
