# ADR-0198: Cài đặt nhóm, nhắc tên và xem ảnh trong Tin nhắn

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat-group.sql`, `apps/mrerp/frontend/src/chat/`
- Related open decision: `Không có`
- Supersedes: `Không có (mở rộng ADR-0194 và ADR-0196)`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: cấu hình nhóm (logo, tên, thêm người, phông nền, màu sắc), xóa tin nhắn nhóm chat, tag lẫn nhau có thông báo, bấm vào ảnh để xem như Facebook. Người dùng duyệt mẫu màn hình cùng ngày ("Duyệt, lên dev"), gồm cả các chi tiết bên dưới do người làm đề xuất.`

## Context

- Nhóm tự lập (ADR-0194) chỉ có tên đặt lúc tạo; không đổi được tên, không thêm hay bớt người, không rời được.
- Nhóm Team và Toàn công ty lấy tên và thành viên từ ERP.
- Bấm vào ảnh trong tin nhắn chỉ tải ảnh về.

## Decision

1. **Cài đặt cuộc trò chuyện** mở từ bánh răng ở đầu khung chat, có mục Chung, Giao diện, Thành viên.
2. **Tên và ảnh nhóm:** chỉ nhóm tự lập, chỉ quản lý nhóm (người lập) sửa. Ảnh PNG, JPG hoặc WebP, được cắt vuông 256 px.
3. **Thành viên:** quản lý nhóm thêm (tối đa 100 người mỗi nhóm) và mời ra. Người mới đọc được tin cũ của nhóm. Ai cũng tự rời được; quản lý nhóm rời thì người vào nhóm sớm nhất đang làm việc thành quản lý.
4. **Giao diện:** 8 màu, 8 hình nền, 4 kiểu chữ, có xem trước. Áp chung cho mọi người trong cuộc trò chuyện. Tin riêng và nhóm tự lập: ai trong đó cũng đổi được. Nhóm Team: chỉ Leader của Team. Nhóm Toàn công ty: chưa ai đổi.
5. **Dòng báo:** mỗi thay đổi hiện một dòng trong khung chat ("A đã đổi tên nhóm…"). Dòng báo không trả lời, thả cảm xúc, chuyển tiếp hay thu hồi được. Đổi giao diện không gửi thông báo ra chuông.
6. **Xóa lịch sử trò chuyện:** mọi loại cuộc trò chuyện; chỉ mất ở phía người bấm; tin mới vẫn hiện.
7. **Giải tán nhóm:** chỉ quản lý nhóm tự lập; xóa hẳn nhóm, tin nhắn và tệp với mọi người.
8. **Nhắc tên:** gõ @ để chọn người trong cuộc trò chuyện (tối đa 20 người mỗi tin). Người được nhắc nhận thông báo riêng "… đã nhắc đến bạn" cho từng tin, kể cả khi đã tắt thông báo cuộc trò chuyện; danh sách có dấu @ cho tới khi đọc.
9. **Xem ảnh:** bấm ảnh mở khung toàn màn hình: phóng to, thu nhỏ, kéo, xoay, chuyển ảnh trước/sau trong phần tin đã tải, tải xuống, thả cảm xúc, trả lời, chuyển tiếp.

## Quyền

- Mọi thao tác kiểm lại quyền ở máy chủ như ADR-0194: người ngoài nhận 404, tài khoản không đang làm việc nhận 403. Người bị mời ra mất quyền đọc ngay.
- Ảnh nhóm chỉ người trong nhóm mở được.
- Chỉ nhắc được người đang đọc được cuộc trò chuyện đó.

## Consequences

- Phải chạy `erp-chat-group.sql` trước khi đổi bản máy chủ.
- Giải tán nhóm và xóa lịch sử không khôi phục được từ giao diện.

## Chưa làm

- Nhắc cả nhóm (@Tất cả), chuyển quyền quản lý cho người khác, tự tải hình nền riêng, sửa tin đã gửi, ghim tin, tìm trong nội dung.
