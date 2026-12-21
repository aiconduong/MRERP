# ADR-0163: Hồ sơ có liên hệ, ngân hàng, mã QR và xác nhận một lần

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/schema/erp-employee-contact.sql`, `apps/node-backend/packages/erp/src/people_domain/serializers.ts` (CONTACT_FIELDS, contactInput), `apps/node-backend/packages/erp/src/people_domain/views.ts` (employee_confirm_profile, bank QR), `apps/node-backend/packages/erp/src/clock_domain/views.ts` (sheetCell)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 18/12/2026: "trong hồ sơ nhân sự thì làm thêm số điện thoại, email, số tài khoản, địa chỉ … lần đầu khi đăng nhập hệ thống mọi nhân sự đều sẽ vào hồ sơ nhân sự này và có ô tick box xuất hiện 1 lần duy nhất "tôi đã kiểm tra và xác nhận đúng""; "upload ảnh png hoặc jpg mã qr ngân hàng"; Bảng công: "HCNS sửa file công … pop up comment để hcns note lý do", ô HR sửa giữ "cái tròn tròn màu xanh y hệt hôm trước"; duyệt mockup ho-so-cong: "Duyệt, làm thật".`

## Context

- Hồ sơ nhân sự trước đây có địa chỉ, ngày sinh và CCCD, nhưng chưa có số điện thoại, email hay thông tin ngân hàng.
- Không có bước nào để nhân sự tự kiểm tra hồ sơ của mình.
- Ở Bảng công, HCNS sửa một ngày thì ô đó có chấm xanh. Phần ghi chú không bắt buộc và chỉ thấy khi mở ô.

## Decision

1. Hồ sơ thêm các ô **Số điện thoại**, **Email**, **Ngân hàng**, **Số tài khoản** và **ảnh Mã QR ngân hàng** (PNG hoặc JPG, tối đa 2 MB).
   - Chính người đó sửa được ở Hồ sơ của tôi.
   - HCNS/CEO sửa được ở ngăn hồ sơ (Hồ sơ HR). Ảnh QR thì chỉ chính người đó tải lên.
2. Quyền xem giống CCCD và địa chỉ: chỉ **HCNS/CEO (quyền xem hồ sơ HR) và chính người đó**.
   - Leader và Staff không thấy, trong danh sách cũng như chi tiết.
   - Ảnh QR trả 404 cho người không có quyền.
   - Nhật ký chỉ ghi "đã đổi", không ghi giá trị.
3. **Xác nhận một lần**:
   - Mỗi người có mốc `profile_confirmed_at`.
   - Khi mốc còn trống, mỗi lần đăng nhập app mở Hồ sơ của tôi trước. Các menu khác vẫn bấm được.
   - Trên đầu Hồ sơ có ô "Tôi đã kiểm tra và xác nhận đúng" và nút Xác nhận. Nút lưu các ô đang sửa rồi ghi mốc.
   - Sau đó ô này không hiện lại. Gọi lại không đổi mốc cũ.
   - Mọi nhân sự hiện có đều chưa xác nhận nên sẽ thấy ô này một lần.
4. **Bảng công**:
   - HCNS sửa một ngày thì phải ghi **Lý do sửa** (ít nhất 3 ký tự), máy chủ cũng kiểm.
   - Bấm "Theo tự động" để về số ERP thì không cần lý do.
   - Ô HR đã sửa giữ chấm tròn xanh. Rê chuột vào ô đó hiện lý do.
   - Các cột tổng vẫn sửa tại chỗ, không bắt lý do.

## Trade-offs và giới hạn

- Số tài khoản lưu dạng chữ thường trong DB, không mã hóa riêng. Bảo vệ bằng quyền xem như CCCD.
- Chưa có màn cho HCNS xem ai chưa xác nhận. Hiện chỉ có dòng "Đã xác nhận / Chưa xác nhận" trong từng hồ sơ.
- HCNS không tải ảnh QR thay cho nhân sự.
