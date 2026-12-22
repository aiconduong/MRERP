-- Chức danh Tech cho Team EDU (khi ma trận phân quyền đã bật). Chạy lại nhiều lần vẫn an toàn.
SET search_path = public;

DO $$
DECLARE
    gid integer;
    pos integer;
BEGIN
    -- Chỉ làm khi people_domain_role đã có dòng (bảng trống mà chèn sẽ bật ma trận ngoài ý muốn).
    IF NOT EXISTS (SELECT 1 FROM people_domain_role) THEN
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM people_domain_role WHERE key = 'title:Tech') THEN
        SELECT id INTO gid FROM auth_group WHERE name = 'Role · Tech';
        IF gid IS NULL THEN
            INSERT INTO auth_group (name) VALUES ('Role · Tech') RETURNING id INTO gid;
        END IF;

        SELECT COALESCE(
            (SELECT position FROM people_domain_role WHERE key = 'extra:admin'),
            (SELECT COALESCE(MAX(position), 0) + 1 FROM people_domain_role)
        ) INTO pos;

        UPDATE people_domain_role SET position = position + 1 WHERE position >= pos;

        INSERT INTO people_domain_role (key, label, kind, match_value, group_id, position)
        VALUES ('title:Tech', 'Tech', 'title', 'Tech', gid, pos);

        INSERT INTO auth_group_permissions (group_id, permission_id)
        SELECT gid, p.id
        FROM auth_permission p
        JOIN django_content_type ct ON ct.id = p.content_type_id
        WHERE ct.app_label = 'people_domain' AND p.codename = 'handle_feedback'
          AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = gid AND x.permission_id = p.id);
    ELSE
        SELECT group_id INTO gid FROM people_domain_role WHERE key = 'title:Tech';
    END IF;

    INSERT INTO auth_user_groups (user_id, group_id)
    SELECT e.identity_user_id, gid
    FROM people_domain_employee e
    WHERE e.identity_user_id IS NOT NULL
      AND e.employment_status IN ('probation', 'official')
      AND (e.job_title = 'Tech' OR e.second_job_title = 'Tech')
      AND NOT EXISTS (SELECT 1 FROM auth_user_groups ug WHERE ug.user_id = e.identity_user_id AND ug.group_id = gid);
END $$;
