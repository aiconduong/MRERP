# ADR 20261226: Tin nhắn đợt 1 — đã xem, đang gõ, đang hoạt động, ghim, tìm, thẻ link, tin đến ngay

Tin nhắn có thêm: ảnh nhỏ "đã xem" dưới tin, ba chấm "đang gõ", chấm xanh đang hoạt động, ghim tối đa 3 tin, tìm chữ trong một hoặc mọi cuộc trò chuyện, thẻ xem trước link, và tin tới ngay qua một kết nối giữ mở.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/packages/erp/src/chat_domain/live.ts`, `apps/node-backend/packages/erp/src/chat_domain/link_card.ts`, `apps/node-backend/schema/erp-chat-live.sql`, `apps/mrerp/frontend/src/chat/live.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần "hỏi máy chủ 3 giây một lần" của ADR-0194`
- Superseded by: `Không có`
- Status rationale: `Người dùng chọn "Làm mockup đợt 1" trong danh sách đề xuất, xem file mockup rồi trả lời "Duyệt, làm thật" ngày 26/12/2026.`

## Context

So với Messenger, Zalo, WhatsApp, Tin nhắn thiếu ba nhóm: biết người kia đã đọc hay đang gõ, tìm lại tin cũ, và công cụ cho nhóm. Tin mới tới chậm vì màn hình hỏi máy chủ 3 giây một lần. Người dùng chọn làm nhóm "thiếu là thấy ngay" trước.

## Decision

1. **Đã xem.** Dưới tin cuối cùng mà một người đã đọc tới có ảnh nhỏ của người đó. Nhóm: bấm vào cụm ảnh để xem danh sách. Tin mới nhất của mình chưa ai đọc thì ghi "Đã gửi". Dùng mốc đã đọc sẵn có (`last_read_id`), không thêm bảng.
2. **Đang gõ.** Màn hình báo "tôi đang gõ" vài giây một lần; máy chủ giữ trong bộ nhớ 5 giây và chỉ cho người khác trong cuộc trò chuyện thấy.
3. **Đang hoạt động.** Một người tính là đang trong app trong 150 giây sau lần cuối màn hình của họ hỏi danh sách cuộc trò chuyện (app hỏi ít nhất mỗi phút một lần khi đang mở ERP). Tin riêng hiện chấm xanh hoặc "Hoạt động N phút trước"; nhóm hiện số người đang hoạt động. Ai trong công ty cũng thấy; chưa có nút tự tắt.
4. **Ghim.** Mỗi cuộc trò chuyện ghim tối đa 3 tin, hiện ở thanh trên đầu cho mọi người trong đó; bấm là tới tin. Ai trong cuộc trò chuyện cũng ghim và bỏ ghim được; riêng nhóm Toàn công ty chỉ người có quyền `manage_joined_chats`. Tin đã thu hồi mất ghim.
5. **Tìm.** Kính lúp trên đầu tìm trong cuộc trò chuyện đang mở (đếm kết quả, lên xuống); ô tìm bên trái tìm thêm trong nội dung mọi cuộc trò chuyện của mình. Không phân biệt hoa thường và dấu tiếng Việt. Chỉ tìm trong tin người đó còn đọc được: không gồm tin đã thu hồi, tin mình đã xóa ở phía mình, tin trước lúc xóa lịch sử.
6. **Thẻ link.** Sau khi tin được gửi, máy chủ đọc trang của link đầu tiên một lần (tiêu đề, mô tả, ảnh, tên trang) rồi gắn vào tin. Link trong tin bấm được.
7. **Tin đến ngay.** Mỗi tab giữ một kết nối tới máy chủ (server-sent events). Khi một cuộc trò chuyện đổi, máy chủ báo "xem lại" cho người trong đó; dòng báo không chứa nội dung. Màn hình vẫn tự hỏi 20 giây một lần khi kết nối còn, 3 giây một lần khi mất.
8. Trên điện thoại, nút chuông tắt thông báo rời thanh trên của cuộc trò chuyện (nhường chỗ cho kính lúp); vẫn tắt được ở nút "⋯" ngoài danh sách.

## Ràng buộc bảo mật

- Mọi API mới đi qua cùng phép kiểm quyền đọc của ADR-0194: người ngoài cuộc trò chuyện nhận "không tìm thấy". CEO và Admin không tìm được tin của cuộc trò chuyện mình không ở.
- Máy chủ đọc link do người dùng gõ, nên việc đọc bị rào: chỉ `http`/`https` ở cổng mặc định, không kèm tài khoản; tên miền phải trỏ tới địa chỉ công khai (chặn địa chỉ máy chủ, mạng nội bộ, địa chỉ dịch vụ của nhà cung cấp máy chủ) và kết nối đi đúng tới địa chỉ đã kiểm; tối đa 3 lần chuyển hướng, mỗi lần kiểm lại; 4 giây; 300 KB; chỉ trang HTML. Ảnh của thẻ chỉ nhận link `https` và do trình duyệt người xem tải thẳng từ trang đó.
- Kết nối giữ mở tự đóng sau 10 phút để trình duyệt mở lại và kiểm đăng nhập lại; mỗi người tối đa 5 kết nối.

## Consequences

- Phải chạy `erp-chat-live.sql` (3 bảng mới: `chat_domain_presence`, `chat_domain_pin`, `chat_domain_link`) trước khi máy chủ mới lên. Chỉ tạo bảng, bản mã cũ không đụng tới nên chạy trước an toàn.
- "Đang gõ" và kết nối giữ mở nằm trong bộ nhớ của một tiến trình máy chủ ERP. Nếu sau này chạy nhiều tiến trình thì phải chuyển sang kho dùng chung.
- Người đang ở CRM không hỏi danh sách Tin nhắn nên hiện là không hoạt động.
- Máy chủ ERP ở dev không ra được internet (mạng nội bộ), nên ở dev tin có link không có thẻ; web thật ra được.
- Trang cần đăng nhập (kể cả trang của chính ERP) chỉ cho thẻ với tiêu đề chung của trang đăng nhập, hoặc không có thẻ.
- Tìm kiếm quét nội dung tin của các cuộc trò chuyện người đó ở, chưa có chỉ mục riêng; đủ nhanh với lượng tin hiện tại, cần xem lại khi lớn.
- Chưa làm: tin nhắn thoại, bình chọn, nhắc hẹn, lưu tin, nút tự tắt trạng thái hoạt động.
