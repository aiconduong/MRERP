-- ADR 20261225-quy-rieng-cho-yeu-cau: quỹ chi của Yêu cầu tách khỏi quỹ của Đánh giá & Đổi thưởng.
-- Thêm một cột rồi xếp quỹ đang có vào đúng bên. Không đổi uuid, số dư, sổ. Chạy lại không đổi gì thêm.
-- Dùng cho test (platform/testing.ts) và prod (một lần trong mrerp_node, trước khi đổi bản máy chủ).
--
-- XEM TRƯỚC, chỉ đọc, chạy được khi chưa có cột scope:
--   SELECT f.name, f.role, f.amount, f.status, f.deleted_at IS NOT NULL AS da_xoa,
--          CASE WHEN f.uuid <> '7ea00000-0000-4000-8000-000000000001'
--                AND (f.role <> ''
--                  OR EXISTS (SELECT 1 FROM approval_domain_officialrequest r WHERE r.fund_id = f.uuid)
--                  OR EXISTS (SELECT 1 FROM rewards_domain_fundentry e WHERE e.fund_id = f.uuid AND e.request_id IS NOT NULL))
--               THEN 'requests' ELSE 'rewards' END AS scope_du_kien
--     FROM rewards_domain_fund f ORDER BY f.created_at, f.uuid;
SET search_path = public;

ALTER TABLE rewards_domain_fund ADD COLUMN IF NOT EXISTS scope character varying(16) NOT NULL DEFAULT 'rewards';
ALTER TABLE rewards_domain_fund DROP CONSTRAINT IF EXISTS rewards_domain_fund_scope_check;
ALTER TABLE rewards_domain_fund ADD CONSTRAINT rewards_domain_fund_scope_check CHECK (scope IN ('rewards', 'requests'));

-- Quỹ trà sữa nhận tiền phạt đi muộn nên luôn ở Đổi thưởng và không giữ vai trò.
UPDATE rewards_domain_fund SET role = '' WHERE uuid = '7ea00000-0000-4000-8000-000000000001' AND role <> '';

UPDATE rewards_domain_fund f SET scope = 'requests'
 WHERE f.scope = 'rewards' AND f.uuid <> '7ea00000-0000-4000-8000-000000000001'
   AND (f.role <> ''
     OR EXISTS (SELECT 1 FROM approval_domain_officialrequest r WHERE r.fund_id = f.uuid)
     OR EXISTS (SELECT 1 FROM rewards_domain_fundentry e WHERE e.fund_id = f.uuid AND e.request_id IS NOT NULL));
