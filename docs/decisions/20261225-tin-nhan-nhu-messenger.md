# Tin nhắn: thao tác điện thoại như Messenger, dán ảnh, hình nền vẽ, bấm tên xem trang cá nhân, biệt danh ở mọi nhóm

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/chat/touch.tsx`, `apps/mrerp/frontend/src/chat/wallpapers.ts`, `apps/mrerp/frontend/src/ui/screen.tsx`
- Related open decision: `Không có`
- Supersedes: `Bộ hình nền của ADR-0199; nút cảm xúc cạnh tin nhắn trên điện thoại của ADR-0196; giới hạn biệt danh ở tin riêng và nhóm tự lập của ADR-0201`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: sửa trang trắng khi mở Tin nhắn; bấm tên người khác để xem trang cá nhân; trên điện thoại bấm ảnh đại diện có lựa chọn và thao tác giống Messenger; dán được ảnh; hình nền bớt đơn điệu; biệt danh trong tin nhắn chung.`

## Decision

1. Bấm tên, ảnh đại diện, tên được nhắc (@) hoặc tên trong danh sách thành viên thì mở trang cá nhân. Quay lại thì về đúng cuộc trò chuyện, chữ đang gõ còn nguyên. Ảnh và tên ở đầu khung chat: tin riêng mở trang cá nhân, nhóm mở Cài đặt nhóm.
2. Trên điện thoại, bấm ảnh đại diện trong nhóm thì hiện "Xem trang cá nhân" và "Nhắn tin".
3. Màn cảm ứng: giữ tin để thả cảm xúc và hiện hàng tùy chọn ở đáy màn hình; vuốt ngang để trả lời; chạm hai lần để thả ❤️; phím Enter xuống dòng. Không còn nút nhỏ cạnh từng tin. Máy tính giữ nguyên.
4. Dán ảnh thẳng vào ô nhập trên máy tính; trên điện thoại bấm kẹp giấy rồi "Dán ảnh đã chép". Ảnh hiện trước, bấm Gửi mới đi. Nội dung chép có cả chữ lẫn ảnh (ô Excel) thì dán chữ. Menu của tin có "Sao chép" (chữ) và "Sao chép ảnh"; Ctrl+C, Ctrl+V dùng như bình thường.
5. Thêm 12 hình nền vẽ riêng cho MRERP. Nền chấm bi, kẻ ô, gợn sóng, giấy không còn trong danh sách chọn nhưng nơi đang dùng vẫn hiện.
6. Màn tải riêng mà tệp không còn (vừa đổi bản web) thì trang tự tải lại một lần; vẫn không được thì hiện nút "Tải lại", không trắng trang.
7. Biệt danh đặt được trong mọi cuộc trò chuyện, gồm nhóm Team và Toàn công ty; bút cạnh từng tên ở danh sách thành viên.
8. Danh sách chia theo "Cá nhân" (tin riêng), "Chưa đọc" (cả hai) và "Nhóm"; mỗi mục có số cuộc trò chuyện chưa đọc. Tìm kiếm vẫn tìm ở mọi mục.
9. Ô nhập có nút biểu tượng cảm xúc, chèn vào chỗ con trỏ; tin chỉ có một tới ba biểu tượng hiện to, không khung.
10. Thêm hai bộ nhãn dán vẽ riêng: Mặt meme (16) và Ếch Cốm (10). Không chép hình Wojak hay Pepe có sẵn. Gợi ý của hai bộ này chỉ hiện khi tin chỉ có đúng từ đó.

## Consequences

- Không có SQL. Backend chỉ thêm tên hình nền được phép, nên phải lên trước giao diện.

## Verification

- `e2e/chat.spec.ts`, `e2e/keep-after-reload.spec.ts`, `chat_domain/chat.test.ts`.
