# ADR-0195: Trang cá nhân (wall)

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/feed_domain/views.ts`, `apps/node-backend/packages/erp/src/feed_domain/services.ts`, `apps/node-backend/schema/erp-wall.sql`, `apps/mrerp/frontend/src/feed/WallWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần nút "Chúc mừng sinh nhật" của ADR-0131 (trước đây điền sẵn ô đăng của Bảng tin)`
- Superseded by: `ADR-0197 (một phần: dòng dưới tên và bốn tab)`
- Status rationale: `Người dùng chốt ngày 24/12/2026: "làm kiểu giống facebook, chúc mừng sinh nhật thay vì lên bảng tin thì lên wall người đó"; duyệt mẫu màn hình bản 2 (bố cục hồ sơ kiểu X, lưới ảnh kiểu Instagram): "Duyệt, làm tiếp".`

## Context

- Bảng tin là một dòng chung cho cả công ty. Lời chúc sinh nhật và lời nhắn riêng cho một người làm trôi thông báo chung.
- ERP đã có Bảng tin (bài, ảnh, bình luận, cảm xúc), Tin nhắn riêng (ADR-0194), ảnh đại diện (ADR-0179) và thông báo ra điện thoại (ADR-0184).
- Người dùng muốn bấm vào một người là thấy trang của người đó và nhắn tin được ngay.

## Decision

1. Mỗi nhân sự có một Trang cá nhân. Mở bằng cách bấm tên hoặc ảnh của người đó ở Bảng tin, bình luận, cột phải Bảng tin, đầu cuộc trò chuyện, hồ sơ trong Nhân sự; trang của mình mở từ menu tài khoản.
2. Trang cá nhân thuộc `feed_domain`, không phải module mới. Bài viết lên trang là một bài Bảng tin có thêm `wall_owner_id` (chủ trang). Bình luận, cảm xúc, ảnh và tệp dùng lại nguyên của Bảng tin.
3. Bài viết lên trang của ai thì chỉ hiện trên trang người đó, không hiện ở Bảng tin và không hiện ở danh sách bài công ty trên Tổng quan.
4. Trang hiện hai loại bài: bài mọi người viết lên trang, và bài Bảng tin của chính chủ trang. Bài Bảng tin của chủ trang vẫn theo đúng người nhận đã chọn: bài chỉ gửi Team thì người ngoài Team không thấy trên trang.
5. Mọi nhân sự đang làm việc có quyền đọc Bảng tin đều xem được trang của mọi người, và viết được lên trang của người đang làm việc (cần quyền đăng bài). Trang của người đã nghỉ vẫn xem được, không viết thêm được.
6. Bài trên trang luôn mở cho cả công ty: không chọn người nhận, không là thông báo chính thức, không chia sẻ lại, không ghim.
7. Nút "Chúc mừng sinh nhật" ở Bảng tin mở trang của người có sinh nhật với lời chúc điền sẵn; lời chúc nằm trên trang người đó. Nút "Chào" người mới giữ nguyên, vẫn đăng lên Bảng tin.
8. Đầu trang chỉ hiện điều mọi đồng nghiệp vốn đã thấy: tên, mã nhân sự, vị trí, Team, ngày vào công ty, sinh nhật (ngày và tháng), số sao nhận trong năm (số công khai của Bảng xếp hạng, không phải số dư ví; chỉ hiện cho người có quyền xem Đổi thưởng) và tối đa 8 người cùng Team. Không hiện năm sinh, SĐT, email, ngân hàng.
9. Người viết sửa và xóa được bài của mình. Chủ trang xóa được mọi bài và mọi bình luận trên trang mình, không sửa được bài của người khác. HCNS/CEO xóa như ở Bảng tin.
10. Chủ trang nhận thông báo (chuông và điện thoại, nhóm Bảng tin của ADR-0184) khi có người viết lên trang hoặc bình luận trên trang. Bấm thông báo mở thẳng trang đó.
11. Nút "Nhắn tin" trên trang mở cuộc trò chuyện riêng với người đó theo ADR-0194 (tạo ở lần đầu, mỗi cặp một cuộc). Trang của mình không có nút này. Bấm tên ở đầu cuộc trò chuyện riêng thì quay về trang của người đó.
12. Giao diện: bố cục hồ sơ một cột (ảnh bìa theo màu ảnh đại diện, tên, mã, số liệu, bốn tab Tất cả / Lời nhắn / Bài viết / Ảnh), tab Ảnh là lưới 3 cột, bấm ảnh thì tới bài chứa ảnh đó.

## Not doing

- Ảnh bìa tự tải lên, dòng giới thiệu bản thân, theo dõi / kết bạn, gắn tên người khác trong bài.
- Cho chủ trang khóa trang, chọn ai được viết, hoặc duyệt bài trước khi hiện.
- Hiện số dư ví sao của người khác.

## Consequences

- Thêm cột `feed_domain_post.wall_owner_id` và một chỉ mục; phải chạy `apps/node-backend/schema/erp-wall.sql` trước khi đổi bản máy chủ. Bài cũ có cột này rỗng nên không đổi gì.
- API thêm `GET /api/v1/feed/walls/<uuid hoặc mã nhân sự>/`, tham số `?wall=` ở `GET /api/v1/feed/posts/`, trường `wall_owner_uuid` khi đăng bài và trường `wall_owner` trên mỗi bài.
- Thông báo có loại đích mới `wall` (đích là chủ trang). Bản giao diện cũ gặp loại này sẽ mở Hồ sơ của tôi; cần đổi giao diện cùng lúc với máy chủ.
- Xóa do chủ trang ghi `deletion_mode = wall_owner` và có dòng nhật ký như mọi lần xóa.

## Verification

- `feed_domain/wall.test.ts`: bài trên trang không lên Bảng tin và báo cho chủ trang; bài Team của chủ trang không lộ cho người ngoài Team; đầu trang không có năm sinh, SĐT, email, ngân hàng; trang không tồn tại; thiếu quyền và tài khoản đã nghỉ bị chặn; trang người đã nghỉ chỉ đọc; không chính thức / chia sẻ / ghim / thu hẹp người nhận; chủ trang xóa được, người thứ ba không; đếm lời chúc trong ngày.
- `e2e/wall.spec.ts`: lời chúc sinh nhật lên trang người đó và không lên Bảng tin; bấm tên mở trang; Nhắn tin mở cuộc trò chuyện riêng; trang của tôi mở từ menu tài khoản; màn điện thoại không tràn ngang.
