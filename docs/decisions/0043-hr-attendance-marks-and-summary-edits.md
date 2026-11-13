# ADR-0043: Ký hiệu công HR và chỉnh tổng tháng

- Status: `Accepted`
- Date: `2026-10-22`
- Deciders: Người sở hữu sản phẩm, yêu cầu trực tiếp dùng bảng ký hiệu HR và nút bút sửa từng số cạnh nhân sự.
- Supplements: ADR-0039; thay việc dùng giờ đầu/cuối để đưa ra tổng số ngày muộn/về sớm của mẫu HR tháng.
- Related source of truth: [Yêu cầu](../product/leave-attendance-requirements.md), [Contract](../architecture/leave-attendance-contract.md).

## Decision

Bảng công HR là nguồn chuẩn: giữ tổng công M, nghỉ P; lấy ký hiệu theo ngày Q trở đi, M là muộn, S là sớm, M/S tính một ngày mỗi loại, không phân biệt hoa thường. X, X/2, TV, TV/2, T3, L, P, P/2, K/2 và ô trống không tự tạo muộn/sớm. Không suy số công/nghỉ từ ký hiệu; giữ tổng HR. Ký hiệu lạ hoặc thiếu dữ liệu phải hiện chưa xác định, không suy từ giờ quẹt. Giờ vào/ra và đối chiếu 08:03/17:30 chỉ là tham khảo riêng, không khấu trừ công/KPI/lương.

HR có quyền nhập và đọc mã chấm công được sửa từng tổng tháng: công, nghỉ, số ngày muộn, số ngày về sớm. Nút bút cạnh nhân sự mở form trong panel chi tiết. Chỉ gửi các số được sửa; lý do bắt buộc, lưu trước/sau/actor/tháng trong audit. Có thể trả từng số về nguồn HR. Staff/Leader/CEO không có quyền này chỉ đọc kết quả trong scope được phép; không cấp quyền dựa riêng trên cấp bậc.

Lưu override riêng trong JSON của AttendanceRecord đầu tháng; không đổi nguồn Excel, punches hay số công từng ngày. Khóa Employee và các record, kiểm revision toàn tháng để tránh ghi đè người khác. Nhập lại cập nhật nguồn nhưng giữ override HR; đổi nguồn không tự xóa chỉnh sửa. Không migration. Nhật ký/reason chỉ HR được nhận; người đọc khác chỉ nhận tổng hiệu lực và trạng thái đã chỉnh.

## Rollout

Backfill metadata ký hiệu cho batch/record tháng 9 bằng đúng file có SHA-256 khớp và dòng tổng HR đã ghép; không tự ghép người còn thiếu, không nhập thêm người. Backup local trước cập nhật, transaction và audit. Không tạo payroll hoặc thay nguồn máy chấm công. Test parser, import/override/reset/concurrency/ACL/redaction, desktop/mobile và dữ liệu local.
