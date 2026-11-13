# ADR-0023: HR đăng bảng công nguyên file theo Team và tháng

- Status: `Accepted`
- Date: `2026-10-05`
- Deciders: Người sở hữu sản phẩm MRERP
- Approval record: Người dùng chọn mockup A, cho biết HR hiện gửi ảnh chung qua WhatsApp, và trả lời “ok” với quyền xem chung bảng trong Team cho bản đầu.
- Related source of truth: [Leave/Attendance](../product/leave-attendance-requirements.md)
- Supplements: ADR-0019; không mở quyền đọc AttendanceRecord riêng của đồng nghiệp.

## Decision

MRERP `leave_domain` sở hữu bảng công Team. HR chọn một Team đang hoạt động, tháng, tiêu đề, ghi chú và một ảnh PNG/JPG hoặc XLSX, xem trước rồi đăng. File tối đa 10 MB, lưu tên ngẫu nhiên trong private media, chỉ đọc/tải qua API kiểm quyền. Không OCR, không ghép tên hoặc tính công từ file; Excel chỉ xem giá trị/ký hiệu nguyên nguồn, không chạy công thức. Dữ liệu công từng ngày/công dự kiến/Leave giữ nguyên.

Nhân sự thử việc/chính thức có account hợp lệ và capability xem bảng Team được đọc toàn bộ bảng đã đăng của Team hiện tại mình thuộc về. Leader thêm Team đang lãnh đạo; HR/CEO đọc toàn công ty. Chỉ HR có capability đăng. Bản xem trước chỉ HR tạo bản đó thấy. Server kiểm lại account/employment/capability/Team ở mọi list/detail/preview/download/publish; không có public media URL.

Mỗi Team/tháng có chuỗi phiên bản: đăng lần sau thêm phiên bản và giữ bản cũ, không sửa bản đã đăng. Đăng là phát hành thông tin, không xác nhận công/lương. Hai bản xem trước cùng phiên bản nền không được ghi đè: phiên cũ trả 409, HR phải xem trước lại. Có thể hủy bản xem trước của chính mình; không có xóa bản đã đăng. Ghi audit metadata, không ghi ảnh/nội dung ô/ghi chú vào audit.

## Limits

File có nội dung Team khác không thể được xác minh tự động: HR phải kiểm đúng nội dung khi xem trước. Chuyển Team thay đổi quyền đọc theo Team hiện tại; dữ liệu đã được tải/sao chép trước đó không thể thu hồi. Quyền xem riêng theo người từ ảnh, OCR, Google Sheets connector, retention/xóa bản đã đăng, chốt kỳ và payroll chưa được mở trong bản đầu.

## Validation and migration

Migration thêm bảng và capability, không nhập ảnh thật vào fixture/Git, không sửa AttendanceRecord. Backup database và private media trước migrate. Kiểm allowed/missing capability/out-of-Team/redaction/invalid account/employment, draft isolation, protected files, định dạng/dung lượng, version conflict và luồng HR → Staff/Leader cùng Team → Team khác. Rollback giữ schema/file/version đã phát sinh; không reverse migration để xóa dữ liệu.
