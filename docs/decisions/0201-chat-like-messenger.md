# ADR-0201: Tin nhắn giống Messenger: ai cũng đổi tên nhóm, nút ba chấm, biệt danh, ảnh tệp link đã gửi

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat-list.sql`, `apps/mrerp/frontend/src/chat/`
- Related open decision: `Không có`
- Supersedes: `Mục 2, 3 (phần ai thêm người) và mục 4 (phần nhóm Team chỉ Leader) của ADR-0199`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: "mọi người đều có thể chỉnh tên, đổi màu của team chứ không phải mỗi leader, nhưng quyền add/kick người thì vẫn giữ nguyên (ai cũng được mời nhưng kick thì y hệt luồng của messenger)"; "hiện 3 chấm ở mỗi box chat của từng người để xóa, tắt thông báo hoặc ẩn tin nhắn"; "khi chat dài thì chữ nó đang hiển thị bị thiếu"; "avata và khung tên đang bị lệch"; "ở đoạn chat giữa 2 cá nhân cũng có thể đặt biệt danh"; "trong mọi khung chat đều có thể xem được ảnh, tệp, link đã gửi trong quá khứ"; "nói chung là y hệt messenger". Các chi tiết bên dưới mà người dùng chưa nói rõ là đề xuất của người làm, ghi ở mục Đề xuất của người làm.`

## Context

- ADR-0199: chỉ quản lý nhóm (người lập) đổi tên, ảnh, thêm và mời người ra; nhóm Team chỉ Leader đổi giao diện và không đổi được tên.
- Danh sách cuộc trò chuyện không có thao tác nào trên từng dòng; dòng tin dài bị cắt cụt, không có dấu "…".
- Ảnh đại diện trong khung chat đứng cạnh tin đầu của một lượt và lệch xuống dòng giờ.

## Decision

1. **Tên, ảnh, màu, hình nền, kiểu chữ:** mọi người trong nhóm tự lập và nhóm Team đều đổi được. Tên nhóm Team chỉ đổi trong Tin nhắn; tên Team trong ERP không đổi. Để trống tên thì nhóm Team dùng lại tên Team. Nhóm Toàn công ty vẫn chưa ai đổi.
2. **Thêm người:** mọi người trong nhóm tự lập. Nhóm Team và Toàn công ty vẫn theo ERP.
3. **Mời ra khỏi nhóm:** chỉ quản lý nhóm, như Messenger. Một nhóm có thể có nhiều quản lý: quản lý chỉ định hoặc gỡ quyền quản lý của người khác, và mời được cả quản lý khác ra. Nhóm luôn còn ít nhất một quản lý. Giải tán nhóm vẫn chỉ quản lý.
4. **Nút ba chấm trên từng cuộc trò chuyện:** Tắt/Bật thông báo, Ẩn, Xóa.
   - **Ẩn:** cuộc trò chuyện rời danh sách của riêng người bấm, không mất tin; có tin mới thì tự hiện lại. Xem lại ở thẻ lọc "Đã ẩn" (chỉ hiện khi có cuộc đang ẩn) hoặc tìm theo tên.
   - **Xóa:** xóa tin cũ ở phía người bấm (như Xóa lịch sử của ADR-0199) và rời danh sách; có hộp xác nhận. Người khác vẫn thấy đủ. Có tin mới thì hiện lại, chỉ còn tin mới.
5. **Dòng tin dài** trong danh sách kết thúc bằng "…", giờ và số tin chưa đọc luôn nằm trong khung.
6. **Ảnh đại diện** đứng cạnh tin cuối của một lượt tin liên tiếp, ngang đáy bong bóng; hiện cả trong tin riêng. Tên người gửi thẳng lề chữ trong bong bóng.
7. **Biệt danh:** trong tin riêng và nhóm tự lập, ai trong cuộc trò chuyện cũng đặt được biệt danh cho bất kỳ ai trong đó, kể cả mình; tối đa 40 ký tự. Biệt danh chỉ có trong cuộc trò chuyện đó và mọi người trong đó cùng thấy. Tin riêng lấy biệt danh của người kia làm tên cuộc trò chuyện; vẫn tìm được bằng tên thật. Thông báo ra chuông, nhắc tên (@) và danh sách thành viên vẫn có tên thật.
8. **Ảnh, tệp và link đã gửi:** nút ở đầu mọi khung chat mở ba mục Ảnh, Tệp, Link, mới nhất trước, mỗi lần 30 tin. Chỉ gồm những gì người xem còn thấy được: không gồm tin đã thu hồi, tin đã xóa ở phía mình, tin trước lúc xóa lịch sử, tệp đã hết hạn lưu. Link mở ở thẻ mới.
9. **Dòng báo:** đổi quản lý và đổi biệt danh ghi một dòng trong khung chat. Đổi biệt danh không gửi thông báo ra chuông.

## Quyền

- Mọi thao tác kiểm lại ở máy chủ như ADR-0194: người ngoài cuộc trò chuyện nhận 404, tài khoản không đang làm việc nhận 403.
- Ẩn, xóa, tắt thông báo chỉ tác động phía người bấm.
- Tin riêng với người đã nghỉ việc không đặt được biệt danh.

## Đề xuất của người làm (người dùng chưa nói rõ)

- Nhiều quản lý trong một nhóm và việc chỉ định quản lý (để "kick như Messenger" dùng được khi người lập vắng).
- Tên nhóm Team đổi được nhưng chỉ trong Tin nhắn.
- "Ẩn" là ẩn cả cuộc trò chuyện khỏi danh sách; thẻ lọc "Đã ẩn".
- Biệt danh áp cho cả nhóm tự lập; không áp cho nhóm Team và Toàn công ty.

## Consequences

- Phải chạy `erp-chat-list.sql` trước khi đổi bản máy chủ (thêm hai cột vào `chat_domain_member`).
- Thành viên thường đổi được tên và ảnh nhóm; mỗi lần đổi có dòng báo ghi tên người đổi.

## Chưa làm

- Chặn người, cuộc trò chuyện bí mật, ghim cuộc trò chuyện, đánh dấu chưa đọc, tìm trong nội dung, video và ghi âm, link bấm được ngay trong bong bóng tin.
