# Sao và đổi thưởng: tên người tặng, vinh danh, dải quà, quà tự tạo

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain`, `apps/node-backend/packages/erp/src/feed_domain/views.ts`, `apps/mrerp/frontend/src/rewards`, `apps/mrerp/frontend/src/feed`
- Related open decision: `Không có`
- Supersedes: `Mục 1 và 2 của 20261225-an-nguoi-tang-sao.md (luôn ẩn người tặng); phần "người nhận thấy hiệu ứng quà" của 20261225-tang-qua-hieu-ung.md`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 26/12/2026 và duyệt mockup output/mockups/sao-va-doi-thuong-20261226.html ("Duyệt, lên dev").`

## Decision

1. Màn "Đánh giá & Đổi thưởng" đổi tên thành **Sao và đổi thưởng**.
2. Người tặng chọn tên mọi người thấy: **Tên thật** (mặc định), **Biệt danh** tự gõ (tối đa 30 ký tự) hoặc **Ẩn danh**. Tên đã chọn hiện ở mọi nơi: màn vinh danh, dải quà, tủ quà trên trang cá nhân, Lịch sử sao của người nhận. Máy chủ chỉ trả tên đã chọn, không trả mã hay uuid người tặng.
3. Các lần tặng trước 26/12/2026 giữ ẩn danh, vì lúc tặng người dùng được hứa ẩn.
4. Dữ liệu vẫn lưu người tặng thật và Nhật ký hệ thống vẫn ghi, kể cả khi chọn biệt danh hoặc ẩn danh.
5. Người nhận thấy màn **vinh danh** (ảnh đại diện trong vòng nguyệt quế, tên người tặng đã chọn, lý do, lời nhắn, số sao; **không hiện số tiền**), thay cho hiệu ứng món quà. Màn vinh danh dùng hoạt hình Lottie của hoạ sĩ (tải từ lottiefiles.com, Lottie Simple License, danh sách ở `apps/mrerp/frontend/src/rewards/lottie/README.md`): một trong bốn huy hiệu (Hạng nhất vàng, Cúp vàng, Vương miện đính đá, Vương miện vàng) kèm pháo hoa nổ ở các vị trí khác nhau và một lượt kim tuyến; mỗi lần một huy hiệu khác, đủ bốn mới quay lại, không có gì lặp vòng. Có âm thanh, tắt được ở bánh răng ("Âm thanh quà tặng", lưu theo trình duyệt). Người tặng vẫn thấy hiệu ứng món quà, có thêm pháo giấy và pháo hoa.
6. Mọi màn hình của ERP hiện **dải quà** ở góc dưới trái: ai tặng ai món gì, ai vừa đổi quà gì. Cùng người tặng và người nhận tặng liên tiếp thì gộp một dải, cộng sao, hiện x2, x3.
7. Quà từ **20 sao** là quà lớn: cả công ty thấy màn vinh danh ngắn, không chặn thao tác; lời nhắn chỉ đi kèm quà lớn.
8. Form tặng có nhóm **lý do** bấm sẵn (tối đa 40 ký tự, không bắt buộc) và nhớ cách hiện tên của lần trước.
9. **Quà tặng sao tự tạo**: người có quyền "Quản lý quà" thêm quà (tên, hình PNG/WebP/GIF tối đa 300 KB, mốc sao, một trong năm kiểu chuyển động có sẵn) và xóa quà. Mỗi mốc sao một quà; tối đa 30 quà tự tạo. Năm quà vẽ sẵn giữ nguyên; quà tự tạo trùng mốc thì thay quà vẽ sẵn ở mốc đó.
10. Quyền "Quản lý quà" (quà đổi sao và quà tặng sao): HCNS (đã có), thêm CEO, và vai trò phụ mới **Quản lý quà** khởi đầu gồm MRE061 và MRE002. Thêm bớt người ở Quản trị hệ thống; mã không ghi cứng mã nhân sự.
11. **Mục tiêu đổi quà**: mỗi người chọn một quà đang mở đổi làm mục tiêu, màn hình hiện thanh tiến độ theo số sao trong ví.
12. Nút ngôi sao dưới bài viết ở Bảng tin và nút "Tặng sao" ở trang cá nhân mở form tặng với người đó đã chọn sẵn.

## Not decided here

- Bảng sao tuần và huy hiệu trên ảnh đại diện.
- Màn cho CEO/HCNS xem các cặp tặng qua lại bất thường.
- Tặng nhanh từ bình luận và Tin nhắn.

## Consequences

- Chạy `apps/node-backend/schema/erp-star-names-and-gifts.sql` trước khi lên mã mới (chạy lại nhiều lần vẫn an toàn; mã cũ không đọc cột và bảng mới).
- Dải quà hỏi máy chủ 8 giây một lần khi ERP đang mở, chỉ lấy việc xảy ra trong 2 phút gần nhất.
- Không chạy lại `erp-star-gift-hide-giver.sql`: tiêu đề thông báo vẫn là "Bạn được tặng N sao".
- Lời nhắn của quà lớn hiện cho cả công ty.

## Verification

- `rewards_domain/star_show.test.ts`, `rewards_domain/test_wallets.test.ts`, `feed_domain/wall.test.ts`, `e2e/star-gifts.spec.ts`.
