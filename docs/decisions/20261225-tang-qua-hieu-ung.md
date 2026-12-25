# Tặng quà có hiệu ứng, không giới hạn số sao mỗi lần

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/wallets.ts`, `apps/mrerp/frontend/src/rewards/star-gifts.tsx`
- Related open decision: `Không có`
- Supersedes: `Trần 5 sao mỗi lần tặng (max_per_gift) của ADR-0151 và ADR-0159`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: "nâng cấp thêm kiểu giống tặng tên lửa hay hoa quà của tiktok"; duyệt mẫu màn hình; rồi "bây giờ mỗi lần tặng bao nhiêu sao cũng được, điền số chứ không giới hạn 5 mỗi lần nữa".`

## Decision

1. Người tặng điền số sao tùy ý, tối thiểu 1, nhiều nhất bằng số dư ví của mình. Bỏ ô "Tối đa mỗi lần tặng" ở Cài đặt sao.
2. Món quà đi theo số sao: từ 1 Hoa hồng, từ 5 Trái tim, từ 10 Hộp quà, từ 20 Vương miện, từ 50 Tên lửa. Bấm vào quà thì điền sẵn số sao của mốc đó.
3. Tặng xong, hiệu ứng chạy toàn màn hình 3–4 giây; bấm hoặc Esc để bỏ qua. Máy bật giảm chuyển động thì chỉ hiện hình quà.
4. Quà tự nổ ở màn hình người nhận khi họ đang mở ERP, chậm nhất khoảng 10 giây sau khi tặng; không mở thì nổ ở lần vào sau (người dùng chốt cùng ngày: "cho quà tự nổ ngay khi nhận như tiktok"). Quà dồn lại thì nổ tối đa 3 món liên tiếp, còn lại chờ ở góc màn hình với nút Mở. Quà nào có thông báo đã đọc thì không nổ nữa. Xem thử tài khoản người khác thì không nổ.
5. Tab Sao trên trang cá nhân có tủ quà đếm từng loại; bấm vào quà xem lại hiệu ứng.
6. Không chỗ nào nêu người tặng ([Ẩn người tặng sao](20261225-an-nguoi-tang-sao.md)).

## Consequences

- Không thêm bảng hay cột: quà suy ra từ số sao, nên các lần tặng cũ cũng có hình. Quà chưa mở là thông báo `star_gift` chưa đọc.
- API mới `GET /api/v1/rewards/waiting-gifts/`. Cột `max_per_gift` còn trong bảng nhưng không dùng để chặn.
- Sao đổi được ra tiền, nên bỏ trần thì một người có thể chuyển hết ví cho người khác trong một lần. Nhật ký hệ thống ghi đủ người tặng, người nhận và số sao.
- Đổi máy chủ trước, giao diện sau.

## Verification

- `rewards_domain/test_wallets.test.ts`, `e2e/star-gifts.spec.ts`, `e2e/wall.spec.ts`.
