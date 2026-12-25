# ADR 20261225: Yêu cầu có bộ Quỹ riêng

Quỹ chi của Yêu cầu tách khỏi quỹ của Đánh giá & Đổi thưởng, có tab Quỹ dạng cây trong Yêu cầu.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/funds.ts`, `apps/node-backend/packages/erp/src/approval_domain/services.ts`, `apps/node-backend/schema/erp-fund-scope.sql`, `apps/mrerp/frontend/src/requests/RequestFunds.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần nơi quản lý quỹ và phạm vi chọn quỹ của ADR-0202, ADR-0203`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt TASK-CT-024 ngày 25/12/2026: quỹ chi của Yêu cầu tách khỏi quỹ của Đánh giá & Đổi thưởng, sau này sửa bên nào thì sửa riêng.`

## Decision

1. Vẫn một bảng `rewards_domain_fund`, thêm cột `scope` (`rewards` hoặc `requests`). Uuid, số dư và sổ của quỹ cũ giữ nguyên.
2. Quỹ có vai trò, hoặc đã được một yêu cầu dùng, sang `requests`. Quỹ trà sữa luôn ở `rewards` và không giữ vai trò; phạt đi muộn vẫn vào quỹ này.
3. Quỹ của Yêu cầu có API riêng dưới `/api/v1/approvals/funds/`. `scope` theo đường dẫn, máy khách không gửi được. Quỹ của bên kia luôn trả 404. Chuyển tiền chỉ trong cùng một bên.
4. Bên Yêu cầu không đòi quyền `VIEW_REWARDS`. Ai xem mọi quỹ, ai chỉ xem quỹ mình giữ và ai được sửa vẫn như ADR-0186 và ADR-0202. Người chỉ giữ quỹ của Yêu cầu không thấy tab Quỹ bên Đổi thưởng.
5. Vai trò (gốc, nguyên liệu, hành chính) chỉ có ở quỹ của Yêu cầu. Quỹ của Yêu cầu không cần ảnh.
6. Mọi chỗ chọn quỹ cho yêu cầu, kể cả nguồn cấp tạm ứng, chỉ lấy quỹ `requests`. Đơn đã có quỹ vẫn chi theo quỹ đó.
7. Tab đang mở của Yêu cầu được giữ khi F5, bổ sung cho ADR-0213.

## Consequences

- Chạy `schema/erp-fund-scope.sql` trước khi đổi bản máy chủ. Đầu file có câu SELECT chỉ đọc để xem trước quỹ nào sang bên nào. Bản máy chủ cũ vẫn chạy được sau khi chạy SQL.
- Quỹ có vai trò tạo bằng bản cũ sau khi chạy SQL sẽ nằm ở `rewards`; chạy lại file SQL là về đúng bên.
- Không có CHECK buộc `role` theo `scope` trong cơ sở dữ liệu; máy chủ chặn.
