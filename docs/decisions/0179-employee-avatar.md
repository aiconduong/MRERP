# ADR-0179: Ảnh đại diện của nhân sự

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/schema/erp-employee-avatar.sql`, `apps/node-backend/packages/erp/src/people_domain/avatars.ts`, `apps/mrerp/frontend/src/profile/avatarRules.ts`, `apps/mrerp/frontend/src/ui/avatarPhotos.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 22/12/2026: "làm tính năng thay đổi avata ( có rule rõ ràng về kích thước, chính sách, đảm bảo nhìn rõ avata )". Các con số và chính sách bên dưới do agent đề xuất; người dùng duyệt cùng ngày: "Duyệt, lên prod".`

## Context

- ERP và CRM chỉ hiện chữ cái đầu của tên, chưa có ảnh.
- Mọi màn dùng chung thành phần `Avatar`, tra người theo uuid hoặc mã nhân sự.

## Decision

1. Mỗi người tự đổi ảnh ở **Hồ sơ của tôi** (bấm vào ảnh). Không cần duyệt trước.
2. **Ảnh chọn vào**: JPG, PNG hoặc WebP, tối đa 10 MB, cạnh ngắn từ 400 px.
3. **Ảnh lưu**: người dùng kéo và phóng để cắt; trình duyệt vẽ lại thành JPG vuông 400 × 400. Vùng cắt không nhỏ hơn 400 px nên ảnh không bị phóng vỡ. Máy chủ chỉ nhận đúng cỡ này, tối đa 512 KB. Vẽ lại cũng bỏ dữ liệu máy ảnh và vị trí chụp.
4. **Nhìn rõ**: xem trước ở ba cỡ 72, 40 và 24 px. Ảnh quá tối, quá sáng hoặc gần như một màu thì không lưu được. Ảnh hơi mờ hoặc hơi tối thì chỉ nhắc.
5. **Chính sách**: ảnh thật của chính người đó, một người, thấy rõ mặt; không dùng ảnh người khác, logo, chữ, mã QR hay ảnh phản cảm.
6. **HCNS và CEO** gỡ được ảnh sai quy định ở hồ sơ nhân sự, phải ghi lý do (từ 3 ký tự). Người đó nhận thông báo và thấy lý do ở Hồ sơ tới khi đặt ảnh mới. Leader không gỡ được.
7. **Ai xem được**: mọi nhân sự đang làm việc đã đăng nhập, như tên. Không có link công khai.
8. Đổi và gỡ ảnh đều có nhật ký.

## Trade-offs và giới hạn

- Độ sáng và độ nét chỉ kiểm ở trình duyệt. Hệ thống không nhận diện khuôn mặt; "đúng người, rõ mặt" do HCNS xem.
- Trình duyệt giữ ảnh tối đa 7 ngày. Ảnh mới có link mới nên hiện ngay ở lần tải sau; máy đang mở sẵn cập nhật khi quay lại tab sau 10 phút.
- Trello (MREkanban) chưa dùng ảnh này.
- Khi lên bản: chạy `erp-employee-avatar.sql` trước (chỉ thêm một bảng), rồi đổi backend và frontend.

## Liên quan

Cùng đợt có sửa lỗi xem ảnh Bảng tin: ảnh to tràn khỏi màn hình nên chỉ thấy một nửa. Nay ảnh luôn nằm trọn trong màn hình (`feed/PostImages.tsx`).
