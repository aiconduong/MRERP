# ADR-0214: Hộp nhắc khi tạo đơn xin nghỉ và xin đi muộn

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User (Product Owner)`
- Related source of truth: `apps/mrerp/frontend/src/leave/LeaveWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User chốt hiển thị hộp nhắc số liệu tháng hiện tại trước khi tạo đơn xin nghỉ hoặc xin đi muộn để nhân sự tự cân nhắc mà không chặn gửi đơn.`

## Decision

1. Khi tạo đơn mới (không áp dụng khi sửa đơn) ở loại **Nghỉ** (`leave`) hoặc **Đến muộn** (`late`), giao diện mở hộp nhắc (`ConfirmDialog` nằm trong `<RewardDialog>`) với nút `Hủy` và `Tiếp tục`:
   - Mở form ở một trong hai loại đó (kể cả đi từ nút ở màn Chấm công), hoặc
   - Bấm chuyển sang tab `Nghỉ` / `Đến muộn` lần đầu trong phiên mở form đó.
2. Mỗi phiên mở form, mỗi loại chỉ nhắc tối đa một lần; các loại `Về sớm`, `Ra ngoài`, `Remote` không nhắc.
3. Số liệu lấy từ `clockApi.month(YYYY-MM)` (tháng hiện tại theo giờ Việt Nam) trên Bảng công của chính người đang đăng nhập:
   - **Nghỉ**: `summary.leave + summary.leave_pending` (đã duyệt + đang chờ, định dạng số Việt Nam).
   - **Đi muộn**: `summary.late` (số buổi muộn trên Bảng công; mốc tối đa 2 lần/tháng khớp ADR-0171, tô đỏ khi `> 2`).
4. Chỉ nhắc, không chặn gửi đơn: bấm `Tiếp tục` để giữ form, bấm `Hủy` (hoặc `Esc`) để đóng cả hộp nhắc lẫn form; nếu API Bảng công lỗi thì tự đóng hộp nhắc để form hoạt động bình thường.
