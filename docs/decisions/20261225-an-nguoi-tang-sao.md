# Ẩn người tặng sao

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain`, `apps/node-backend/packages/erp/src/feed_domain/views.ts`, `apps/mrerp/frontend/src/feed/WallWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần công khai người tặng ở mục 2 và 3 của ADR-0197`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: "bây giờ ẩn thông tin người tặng sao".`

## Decision

1. Không ai thấy ai tặng sao: thông báo ghi "Bạn được tặng N sao", tab Sao trên trang cá nhân và Lịch sử sao chỉ còn số sao, ngày và lời nhắn. Bỏ dòng "Tặng nhiều nhất".
2. Máy chủ không trả tên, mã hay uuid người tặng, không chỉ ẩn trên màn hình. Áp cho cả các lần tặng cũ.
3. Người tặng vẫn thấy danh sách "Đã tặng gần đây" của chính mình.
4. Dữ liệu vẫn lưu người tặng và Nhật ký hệ thống vẫn ghi, để tra khi có gian lận.
5. Không đổi: sao do quản lý cấp, và "Ghi nhận" trong Đánh giá nhân sự (không phải tặng sao).

## Consequences

- Thông báo cũ sửa tiêu đề bằng `apps/node-backend/schema/erp-star-gift-hide-giver.sql`. Thông báo đã đẩy ra điện thoại thì không thu lại được.
- Người tặng tự ghi tên trong lời nhắn thì tên đó vẫn hiện.

## Verification

- `rewards_domain/test_wallets.test.ts`, `feed_domain/wall.test.ts`, `e2e/wall.spec.ts`.
