# ADR-0196: Tin nhắn có cảm xúc, nhãn dán, chuyển tiếp và xóa ở phía mình

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/chat_domain/views.ts`, `apps/node-backend/schema/erp-chat-actions.sql`, `apps/mrerp/frontend/src/chat/ChatWorkspace.tsx`, `apps/mrerp/frontend/src/chat/api.ts`
- Related open decision: `Không có`
- Supersedes: `Không có (mở rộng ADR-0194)`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 24/12/2026: "nâng cấp tính năng tin nhắn mấy cái như forward, xóa tin nhắn, thu hồi, trả lời, chuyển tiếp, cảm xúc, nhãn dán". Người dùng duyệt mẫu màn hình cùng ngày ("Duyệt, lên dev"), gồm cả các chi tiết ở mục "Chi tiết đã duyệt theo mẫu".`

## Context

- Tin nhắn (ADR-0194) đã có trả lời và thu hồi trong 15 phút. Người dùng muốn thêm các thao tác quen thuộc của app nhắn tin.
- Thu hồi xóa tin với mọi người và chỉ làm được với tin của mình. Chưa có cách dọn một tin khỏi màn hình của riêng mình.

## Decision

Mỗi tin nhắn có một nút mở menu, gồm hàng cảm xúc và các mục: Trả lời, Chuyển tiếp, Sao chép, Thu hồi với mọi người, Xóa ở phía tôi. Cạnh nút đính kèm có nút Nhãn dán.

1. **Cảm xúc.** Sáu cảm xúc: 👍 ❤️ 😂 😮 😢 🙏. Mỗi người một cảm xúc trên một tin; bấm cái khác thì đổi, bấm lại cái đang chọn thì gỡ. Dưới tin hiện từng cảm xúc kèm số người, rê chuột thấy tên.
2. **Nhãn dán.** Bộ 24 nhãn dán có sẵn trong app (hình là emoji kèm chữ, không dùng ảnh của bên khác). Bấm là gửi ngay; nhãn dán đi một mình, không kèm chữ hay tệp.
3. **Chuyển tiếp.** Chuyển một tin (chữ, nhãn dán, tệp) tới tối đa 10 cuộc trò chuyện mỗi lần. Tin nhận được ghi "Đã chuyển tiếp" và đứng tên người chuyển, không ghi tên người viết ban đầu. Tệp được chép thành bản riêng, nên thu hồi tin gốc không làm mất bản đã chuyển.
4. **Xóa ở phía tôi.** Áp cho mọi tin đang thấy, kể cả tin của người khác và tin đã thu hồi. Tin chỉ biến mất với người bấm; người khác vẫn thấy. Không hoàn tác được.
5. **Thu hồi** giữ luật ADR-0194 (tin của mình, trong 15 phút), nay hỏi lại một lần trước khi làm. Thu hồi thì gỡ luôn cảm xúc trên tin.
6. **Sao chép** chép phần chữ của tin.

## Quyền

- Mọi thao tác đều kiểm lại quyền đọc cuộc trò chuyện ở máy chủ, như ADR-0194: người ngoài nhận 404, tài khoản không đang làm việc nhận 403.
- Chuyển tiếp: phải đọc được tin gốc và viết được vào mọi nơi nhận. Một nơi nhận không hợp lệ thì không nơi nào nhận tin.
- Trò chuyện riêng với người đã nghỉ: vẫn đọc, thả cảm xúc, chuyển tiếp đi nơi khác và xóa ở phía mình được; không gửi hay chuyển tiếp vào đó.
- Cảm xúc và nhãn dán chỉ nhận giá trị trong danh sách cho phép.

## Chi tiết đã duyệt theo mẫu

- Danh sách sáu cảm xúc và việc mỗi người chỉ một cảm xúc trên một tin.
- Bộ 24 nhãn dán và tên của chúng. Chưa cho tự tải nhãn dán riêng.
- "Xóa tin nhắn" được hiểu là xóa ở phía mình; xóa với mọi người vẫn là Thu hồi, giữ hạn 15 phút.
- Tin chuyển tiếp không ghi tên người viết ban đầu.
- Thả cảm xúc không tạo thông báo và không tính là tin chưa đọc.

## Consequences

- Thêm hai cột cho bảng tin nhắn và hai bảng mới (`chat_domain_reaction`, `chat_domain_hidden`) trong `erp-chat-actions.sql`; phải chạy file này trước khi đổi bản máy chủ.
- Tệp chuyển tiếp chiếm thêm chỗ lưu (mỗi nơi nhận một bản), vẫn theo hạn lưu 12 tháng.
- Màn hình vẫn hỏi máy chủ mỗi 3 giây; cảm xúc của người khác hiện sau tối đa 3 giây.

## Chưa làm

- Sửa tin đã gửi, ghim tin, nhắc tên (@), tìm trong nội dung, thêm/bớt thành viên nhóm, nhãn dán tự tải lên, ảnh động.
