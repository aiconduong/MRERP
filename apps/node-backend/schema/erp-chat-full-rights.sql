-- User 26/12/2026: quyền "Toàn quyền trong nhóm Tin nhắn đang tham gia" cho CEO và HCNS (Admin có sẵn mọi quyền).
-- Người khác được cấp ở Quản trị hệ thống. Chạy lại nhiều lần vẫn an toàn. Bản mã cũ không dùng quyền này nên chạy trước được.
SET search_path = public;

INSERT INTO auth_permission (name, content_type_id, codename)
SELECT 'Toàn quyền trong nhóm Tin nhắn đang tham gia', ct.id, 'manage_joined_chats'
FROM django_content_type ct
WHERE ct.app_label = 'people_domain' AND ct.model = 'employee'
  AND NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = 'manage_joined_chats');

INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT DISTINCT g.id, p.id
FROM auth_group g
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'manage_joined_chats'
WHERE (
    g.name = 'People CEO'
    OR EXISTS (
        SELECT 1 FROM auth_group_permissions agp
        JOIN auth_permission hp ON hp.id = agp.permission_id
        WHERE agp.group_id = g.id AND hp.content_type_id = ct.id AND hp.codename = 'hr_operations'
    )
    OR EXISTS (SELECT 1 FROM people_domain_role r WHERE r.group_id = g.id AND r.key = 'rank:ceo')
)
AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = g.id AND x.permission_id = p.id);
