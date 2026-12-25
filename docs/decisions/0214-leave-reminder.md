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

1. Khi tạo đơn mới (không áp dụng khi sửa đơn) ở loại **Nghỉ** (`leave`) hoặc **Đến muộn** (`late`), **sau khi qua kiểm tra nhập liệu lúc bấm "Gửi đơn"**, giao diện mở hộp nhắc (`ConfirmDialog` nằm trong `<RewardDialog>`) với nút `Hủy` và `Tiếp tục` (mở form hay chuyển tab không hiện hộp).
2. Mỗi lần bấm "Gửi đơn" cho loại `Nghỉ` hoặc `Đến muộn` đều hỏi (kể cả sau khi vừa bấm `Hủy`); các loại `Về sớm`, `Ra ngoài`, `Remote` và sửa đơn gửi thẳng không nhắc.
3. Số liệu lấy từ `clockApi.month(YYYY-MM)` (tháng hiện tại theo giờ Việt Nam) lúc bấm gửi trên Bảng công của chính người đang đăng nhập (trong lúc chờ hiện `…`):
   - **Nghỉ**: `summary.leave + summary.leave_pending` (đã duyệt + đang chờ, định dạng số Việt Nam).
   - **Đi muộn**: `summary.late` (số buổi muộn trên Bảng công; mốc tối đa 2 lần/tháng khớp ADR-0171, tô đỏ khi `> 2`).
4. Chỉ nhắc, không chặn gửi đơn: bấm `Tiếp tục` để đóng hộp và gửi đơn; bấm `Hủy` (hoặc `Esc` / bấm ngoài hộp) chỉ đóng hộp nhắc để quay lại form, giữ nguyên dữ liệu đã nhập; nếu API Bảng công lỗi thì tự đóng hộp và gửi đơn luôn.
