# ADR-0198: Bảng tin có nhắc tên, bình chọn, bình luận ảnh và nhãn dán, lưu bài, ai đã xem

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/feed_domain/interactions.ts`, `apps/node-backend/schema/erp-feed-interactions.sql`, `apps/mrerp/frontend/src/feed/interactions.tsx`, `apps/mrerp/frontend/src/feed/FeedWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Điểm 2 của ADR-0131 về không gắn tên @ (hashtag vẫn không làm); bề ngang cột bài của ADR-0135`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: "tính năng bảng tin hơi thiếu tính năng và tương tác kiểu facebook, instagram twitter"; duyệt mẫu màn hình cùng ngày ("Duyệt, lên dev"), và thêm: "ở comment phải tag được người khác nữa", "có thể thu gọn bài viết, khung bài viết hiện tại quá to".`

## Context

- Ảnh đăng một mình bị kéo khung hết chiều ngang, để lại hai mảng trống.
- Bảng tin chỉ có cảm xúc, bình luận chữ và chia sẻ. HCNS không biết ai chưa đọc thông báo chính thức.

## Decision

1. **Nhắc tên.** Gõ @ trong bài, bình luận hoặc trả lời để chọn người. Người được nhắc nhận một thông báo. Chỉ nhắc được người đang làm việc và đọc được bài đó; người khác không được báo và tên không thành liên kết.
2. **Bình chọn.** 2 đến 6 lựa chọn, một hoặc nhiều, kết thúc sau 1, 3 hoặc 7 ngày. Bấm lại để bỏ chọn. Chỉ hiện số người, không hiện ai chọn gì. Đăng rồi thì không sửa lựa chọn.
3. **Bình luận.** Gắn được một ảnh, hoặc gửi một nhãn dán (cùng bộ của Tin nhắn, ADR-0196). Thả đủ 5 cảm xúc. Trả lời được từng người; vẫn một cấp như ADR-0011.
4. **Lưu bài.** Của riêng từng người, có tab "Đã lưu". Bài không còn quyền đọc thì không hiện.
5. **Ai đã xem.** Chỉ thông báo chính thức đăng từ bản này. Một người tính là đã xem khi bài hiện trên màn hình một giây. Người có `feed_domain.publish_official_post` (HCNS, CEO) xem danh sách và nhắc người chưa xem, mỗi người tối đa một lần một ngày.
6. **Ai đã thả cảm xúc.** Hiện hai tên mới nhất và số người còn lại.
7. **Bài mới.** Màn hình hỏi máy chủ mỗi phút và hiện nút "N bài mới", không tự đẩy trang.
8. **Khung bài gọn.** Cột bài rộng tối đa 680px, ảnh cao tối đa 420px và khung ôm đúng ảnh, chữ quá 4 dòng thì gấp lại với "Xem thêm" / "Thu gọn".
9. Thao tác trên một bài chỉ tải lại bài đó, không đưa danh sách về trang đầu.

## Quyền

- Mọi đường dẫn mới kiểm quyền đọc bài ở máy chủ: ngoài người nhận trả 404; tài khoản không còn làm việc hoặc thiếu quyền trả 403.
- Bình chọn cần quyền thả cảm xúc; bình luận ảnh và nhãn dán cần quyền bình luận.
- Ảnh trong bình luận chỉ tải được khi đọc được bài; bình luận bị xóa thì ảnh không tải được nữa.

## Consequences

- Thêm cột và bảng trong `erp-feed-interactions.sql`; phải chạy file này trước khi đổi bản máy chủ, và đổi giao diện cùng lúc.
- Thông báo nhắc tên và nhắc xem theo công tắc thông báo Bảng tin của mỗi người: ai đã tắt thì không nhận. Riêng nhắc tên luôn ra điện thoại đã bật thông báo, không cần bật loại Bảng tin (loại này mặc định tắt theo ADR-0184).

## Chưa làm

- Story, video, hashtag.
