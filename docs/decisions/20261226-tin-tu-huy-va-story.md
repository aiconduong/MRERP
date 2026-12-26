# ADR 20261226: Tin tự hủy và story trong Tin nhắn

Mỗi cuộc trò chuyện bật được tin tự hủy (tin mới tự mất sau 1 giờ, 1 ngày hoặc 7 ngày), và mọi người đăng được story hiện 24 giờ cho cả công ty.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/fade.ts`, `apps/node-backend/schema/erp-chat-fade.sql`, `apps/mrerp/frontend/src/chat/fade.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 26/12/2026: "làm thêm cả ba mục đó" và "làm tiếp tin tự hủy và story". Các mốc thời gian và phạm vi người xem story do bên làm đề xuất, người dùng chưa duyệt mockup riêng.`

## Context

Sau đợt 1–3 của Tin nhắn, người dùng yêu cầu làm thêm tin tự hủy, story, gọi thoại/video và mã hóa đầu cuối. Quyết định này chỉ gồm hai mục đầu.

## Decision

Tin tự hủy:

1. Bật theo từng cuộc trò chuyện, ở nút "+" cạnh ô soạn tin: Tắt, 1 giờ, 1 ngày, 7 ngày. Ai đọc được cuộc trò chuyện cũng bật, tắt được; riêng nhóm Toàn công ty chỉ người có quyền quản lý nhóm Tin nhắn.
2. Chỉ tin gửi sau khi bật mới tự hủy; tin cũ và dòng "đã bật tin tự hủy" ở lại. Mỗi lần đổi có một dòng báo trong cuộc trò chuyện.
3. Tới giờ, tin mất với mọi người (không để lại dòng "đã thu hồi"), tệp bị xóa khỏi máy chủ, tin biến khỏi tìm kiếm, tin ghim và tin đã lưu. Máy chủ kiểm mỗi phút nên có thể trễ tối đa khoảng một phút.

Story:

4. Chữ (tối đa 300 ký tự) trên một trong 6 màu nền, hoặc một ảnh PNG/JPG/WebP tối đa 8 MB kèm chữ. Hiện 24 giờ rồi bị xóa cùng ảnh.
5. Mọi người đang làm việc trong công ty đều xem được story của nhau. Người đã nghỉ việc thì story không hiện.
6. Chỉ người đăng thấy số người đã xem và tên họ, và chỉ người đăng gỡ được story của mình. Mỗi người có tối đa 10 story cùng lúc.

## Ràng buộc bảo mật

- API tin tự hủy đi qua phép kiểm quyền đọc cuộc trò chuyện của ADR-0194.
- Ảnh story chỉ trả cho người đã đăng nhập và đang có hồ sơ nhân sự; story hết hạn thì ảnh trả 404 ngay cả trước khi bị xóa.
- Tin tự hủy không chống được chụp màn hình hay chép tay; đây không phải cơ chế bảo mật.

## Consequences

- Phải chạy `erp-chat-fade.sql` trước máy chủ mới: thêm 3 cột và 2 bảng. Bản mã cũ chạy được với cơ sở dữ liệu mới.
- Tin đã tự hủy không khôi phục được, kể cả từ phía quản trị (nội dung bị xóa trong cơ sở dữ liệu; bản sao lưu cũ có thể còn).
- Story chưa có: trả lời story, thả cảm xúc, chọn người được xem, video.
