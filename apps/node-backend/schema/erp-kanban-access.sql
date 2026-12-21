-- User 18/12/2026: Trello (MREkanban) chỉ cho Leader và người làm Test; ERP quyết bằng quyền people_domain.access_kanban
-- (trả về thành product_entitlements 'kanban' trong phiên). Chạy lại nhiều lần vẫn an toàn.
INSERT INTO auth_permission (name, content_type_id, codename)
SELECT 'Vào Trello (MREkanban)', ct.id, 'access_kanban'
FROM django_content_type ct
WHERE ct.app_label = 'people_domain' AND ct.model = 'employee'
  AND NOT EXISTS (SELECT 1 FROM auth_permission p WHERE p.content_type_id = ct.id AND p.codename = 'access_kanban');

-- Vai trò của ma trận (ADR-0161): cấp bậc Leader, CEO và chức danh Test.
INSERT INTO auth_group_permissions (group_id, permission_id)
SELECT r.group_id, p.id
FROM people_domain_role r
JOIN django_content_type ct ON ct.app_label = 'people_domain' AND ct.model = 'employee'
JOIN auth_permission p ON p.content_type_id = ct.id AND p.codename = 'access_kanban'
WHERE r.key IN ('rank:leader', 'rank:ceo', 'title:Test')
  AND NOT EXISTS (SELECT 1 FROM auth_group_permissions x WHERE x.group_id = r.group_id AND x.permission_id = p.id);
