# ADR 20261226: Tin nhắn đợt 2 và 3 — ghim cuộc trò chuyện, nhãn, lưu tin, Cloud của tôi, tin nhắn nhanh, bình chọn, nhắc hẹn, tin thoại, video, tạo Task, trạng thái hôm nay

Tin nhắn có thêm các công cụ cho từng người (ghim lên đầu, nhãn, lưu tin, Cloud của tôi, tin nhắn nhanh), cho nhóm (bình chọn, nhắc hẹn), tin thoại và video, nút tạo Task từ một tin và dòng "Nghỉ hôm nay / Làm remote hôm nay".

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/more.ts`, `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat-more.sql`, `apps/mrerp/frontend/src/chat/more.tsx`
- Related open decision: `Không có`
- Supersedes: `Giới hạn "mỗi tin 5 tệp, mỗi tệp 10 MB" của ADR-0194`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 26/12/2026: "sau đó thì làm luôn đợt 2 + 3 … chạy 1 mạch từ đầu đến cuối cho đến khi lên web (auto approve tất cả)". Không có mockup duyệt riêng cho đợt này.`

## Context

Sau đợt 1 (ADR `20261226-tin-nhan-dot-1`), danh sách đề xuất còn hai nhóm: công cụ nhóm và cá nhân (đợt 2) và phần nối với ERP (đợt 3). Người dùng yêu cầu làm liền cả hai.

## Decision

Của riêng từng người (người khác không thấy):

1. **Ghim cuộc trò chuyện lên đầu**, tối đa 5. **Nhãn** cho cuộc trò chuyện, một trong 5 nhãn cố định: Công việc, Khách hàng, Gia đình, Bạn bè, Trả lời sau; có hàng lọc theo nhãn.
2. **Lưu tin** và màn **Tin đã lưu**. Tin đã thu hồi, tin đã xóa phía mình hoặc tin ở cuộc trò chuyện mình không còn đọc được thì không còn trong danh sách.
3. **Cloud của tôi**: mỗi người có một cuộc trò chuyện chỉ mình họ đọc và ghi (loại `cloud`), nằm ở tab Cá nhân.
4. **Tin nhắn nhanh**: tối đa 30 câu soạn sẵn mỗi người; gõ `/` trong ô soạn tin để chọn.

Của cuộc trò chuyện (ai đọc được cuộc trò chuyện mới thấy và dùng được):

5. **Bình chọn**: 2–10 lựa chọn, chọn một hoặc nhiều, ai cũng thấy ai chọn gì, đổi được lựa chọn; chỉ người tạo khóa được.
6. **Nhắc hẹn**: tối đa 20 nhắc đang chờ mỗi cuộc trò chuyện; tới giờ (kiểm mỗi phút) máy chủ gửi một tin "⏰ Nhắc hẹn: …" đứng tên người đặt, có thông báo như tin thường. Người đặt đã rời cuộc trò chuyện thì nhắc đó không được gửi.
7. **Tin thoại** (ghi tối đa 5 phút) và **video** phát ngay trong cuộc trò chuyện. Mỗi tin tối đa 10 tệp, mỗi tệp 25 MB, cả tin 28 MB.

Nối với ERP:

8. **Tạo Task** từ một tin: Task thuộc về người bấm, trong Quản lý Task; cuộc trò chuyện có thêm một tin trả lời "📋 Đã tạo Task: …".
9. **Trạng thái hôm nay** ở tin riêng: "Nghỉ hôm nay" khi người kia có đơn nghỉ đã duyệt trùng ngày, "Làm remote hôm nay" khi có ngày remote đã được mở. Ai nhắn riêng với người đó cũng thấy; không bao giờ hiện lý do.
10. Nhóm theo Team đã có từ ADR-0194 (vào, ra theo Team trên ERP); đợt này không đổi.

## Ràng buộc bảo mật

- Mọi API của cuộc trò chuyện đi qua phép kiểm quyền đọc của ADR-0194; API của riêng một người chỉ đọc và ghi dòng của người đó.
- Tệp âm thanh và video được nhận theo nội dung đầu tệp, không theo tên hay loại do trình duyệt khai. Tệp không khớp vẫn chỉ là tệp tải về như trước.
- Trạng thái hôm nay chỉ nói "nghỉ" hoặc "remote", lấy từ đơn đã duyệt; đơn đang chờ không hiện.

## Consequences

- Phải chạy `erp-chat-more.sql` trước máy chủ mới: thêm 2 cột, 5 bảng, và cho phép loại `cloud`. Bản mã cũ chạy được với cơ sở dữ liệu mới.
- Nhắc hẹn chạy trong vòng lặp một phút sẵn có của máy chủ ERP, nên có thể trễ tối đa khoảng một phút.
- Tin thoại cần trình duyệt cho dùng micro; nơi không ghi được thì nút micro không hiện. Chưa thử trên iPhone thật.
- Chưa làm trong đợt này: thẻ xem trước cho đơn nghỉ, yêu cầu hay Task dán link vào chat; nút tự tắt trạng thái hoạt động; gọi thoại, gọi video, tin tự hủy, mã hóa đầu cuối, story.
