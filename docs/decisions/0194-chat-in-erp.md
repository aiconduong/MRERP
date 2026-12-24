# ADR-0194: Tin nhắn trong ERP

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat.sql`, `apps/mrerp/frontend/src/chat/`
- Related open decision: `OD-30 (WhatsApp) không đổi`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt hướng làm và mẫu màn hình ngày 24/12/2026 ("Duyệt, làm tiếp").`

## Context

- Nhân sự trao đổi công việc ở ứng dụng ngoài; ERP không biết ai còn làm việc ở cuộc trò chuyện đó.
- ERP đã có danh sách nhân sự và Team, chuông thông báo, thông báo ra điện thoại (ADR-0184) và kho tệp.
- Quy mô khoảng 100 người, 8 Team: không cần hệ thống riêng.

## Decision

1. Tin nhắn là module `chat_domain` trong MRERP Core, dùng chung cơ sở dữ liệu ERP. Không dựng dịch vụ riêng.
2. Chỉ có một khái niệm "cuộc trò chuyện" với bốn loại: riêng (đúng 2 người, mỗi cặp một cuộc), nhóm tự tạo, nhóm Team, nhóm Toàn công ty.
3. Nhóm Team và nhóm Toàn công ty đi theo ERP: Team chính, Team thứ hai và Leader của Team thì đọc được; chuyển Team hoặc nghỉ việc thì mất quyền ngay. Người mới vào không bị tính tin cũ là chưa đọc.
4. Mọi nhân sự đang làm việc đều tạo được nhóm, tối đa 100 người, nhóm phải có tên.
5. Chỉ thành viên đọc được cuộc trò chuyện. CEO và Admin không đọc được tin của người khác; tài khoản quản trị và chế độ "xem với tư cách" không mở được Tin nhắn.
6. Tin gồm chữ (tối đa 4.000 ký tự), ảnh và tệp (tối đa 5 tệp, mỗi tệp 10 MB), trả lời một tin. Ảnh lớn được thu nhỏ trên máy người gửi trước khi tải lên.
7. Người gửi thu hồi được tin của mình trong 15 phút: chữ và tệp bị xóa hẳn, mọi người thấy "Tin nhắn đã thu hồi". Chưa có sửa tin.
8. Chữ giữ mãi. Tệp giữ 12 tháng, sau đó xóa khỏi máy chủ, tin vẫn giữ tên tệp.
9. Mỗi cuộc trò chuyện có tin chưa đọc sinh một dòng ở chuông và một thông báo ra điện thoại cho tới khi người nhận mở xem. Tắt thông báo theo từng cuộc trò chuyện.
10. Khi đang mở màn Tin nhắn, màn hình hỏi máy chủ 3 giây một lần. Kết nối giữ mở để tin tới tức thì là bước sau; giao diện đã tách riêng phần này (`watch`).

## Not doing

- Gọi thoại, video, nhắn với khách hàng, nối WhatsApp.
- Sửa tin, thả cảm xúc, nhắc tên, tìm trong nội dung, ghim tin, thêm bớt thành viên nhóm sau khi tạo: để đợt sau.

## Consequences

- Thêm 4 bảng `chat_domain_*`; phải chạy `apps/node-backend/schema/erp-chat.sql` trước khi đổi bản máy chủ.
- Người đã nghỉ việc: cuộc trò chuyện riêng với họ vẫn đọc được, không gửi thêm được.
- Tin nhắn là dữ liệu không tạo lại được: cần sao lưu tự động hằng ngày cho cơ sở dữ liệu và thư mục tệp trước khi mở cho toàn công ty.
- Loại thông báo `chat` luôn ra điện thoại, không nằm trong 5 nhóm bật tắt của ADR-0184; người dùng tắt theo từng cuộc trò chuyện.

## Verification

- `chat_domain/chat.test.ts`: người đang làm việc mới vào được; tài khoản quản trị và "xem với tư cách" bị chặn; tin riêng chỉ hai người đọc (CEO, người cùng Team bị từ chối); nhóm Team theo ERP; tạo nhóm; chưa đọc và chuông; thu hồi; tệp và hạn giữ tệp; file SQL chạy lại được.
- `e2e/chat.spec.ts`: mở, gửi, tin tới không cần tải lại, trả lời, thu hồi, gửi tệp, tạo nhóm, người đã nghỉ, màn điện thoại.
