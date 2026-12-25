# Tin nhắn: nhãn dán nhân vật, ảnh đúng khung, thu hồi không giới hạn thời gian

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/chat/stickers.tsx`, `apps/node-backend/packages/erp/src/chat_domain/views.ts`
- Related open decision: `Không có`
- Supersedes: `Hạn thu hồi 15 phút của ADR-0194 và ADR-0196; phần chữ dưới nhãn dán của ADR-0196`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: nền màu của nhãn dán nhỏ lại và bỏ chữ bên dưới; sửa khung ảnh; thu hồi tin của bản thân như Messenger; thêm một loạt mẫu nhãn dán kiểu Zalo.`

## Decision

1. Người gửi thu hồi được tin của mình bất cứ lúc nào, vẫn hỏi lại một lần. Không ai thu hồi được tin của người khác.
2. Nhãn dán không còn chữ bên dưới. Nhãn dán biểu tượng đứng trên ô màu nhỏ.
3. Thêm bộ "Bánh Bao" 24 nhãn dán: mặt trắng nét đen, biểu cảm phóng đại, vài hình có chữ vẽ sẵn trong tranh, chuyển động vài nhịp rồi dừng. Hình vẽ riêng cho MRERP theo phong cách người dùng gửi; không chép hình của Zalo hay tác giả khác vì có bản quyền. Bình luận Bảng tin dùng cùng bộ.
4. Ảnh đứng riêng theo đúng tỷ lệ, không nằm trong khung chữ. Nhiều ảnh thì xếp ô vuông. Chữ đi kèm nằm ở bong bóng ngay dưới ảnh.
5. Gõ "haha", "huhu", "ok"… (có dấu hoặc không dấu) thì hiện hàng gợi ý nhãn dán trên ô nhập. Bấm là gửi: cả tin chỉ là từ đó thì nhãn dán thay chữ, tin dài hơn thì chữ còn nguyên. Không bấm thì gửi chữ như thường. Từ khóa khai cùng chỗ với từng hình ở `src/chat/bun.tsx`; so ngay trên máy người gõ, không gửi gì lên máy chủ.

## Consequences

- Không có SQL: nhãn dán vẫn là một cái tên trong cột đã có. Trang chưa tải lại hiện chữ "Nhãn dán" cho các mẫu mới.
- Thu hồi tin cũ xóa hẳn chữ và tệp khỏi máy chủ.

## Verification

- `chat_domain/chat.test.ts`, `e2e/chat.spec.ts`, `e2e/feed-interactions.spec.ts`.
