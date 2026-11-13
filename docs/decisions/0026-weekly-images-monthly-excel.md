# ADR-0026: Bảng công theo tuần bằng ảnh, cả tháng bằng Excel

- Status: `Accepted`
- Date: `2026-10-06`
- Deciders: Người sở hữu sản phẩm MRERP
- Approval record: Người dùng yêu cầu dropdown tuần và cả tháng; Tuần 1 tháng 10 là 05–10/10, xác nhận thêm Đầu tháng 01–03/10 rồi duyệt mockup và yêu cầu triển khai local.
- Supplements: ADR-0023/0025; không thay ownership hoặc capability.

## Decision

MRERP `leave_domain` giữ bảng theo Team/tháng/kỳ. Kỳ tháng là `month`; kỳ đầu tháng là `head`; các tuần bắt đầu thứ Hai trong tháng là `week-1` trở đi. Server chia kỳ theo lịch thực tế, kết thúc thứ Bảy hoặc ngày cuối tháng; Chủ nhật không thuộc kỳ tuần. Đoạn trước thứ Hai đầu tiên nếu có ngày làm việc là Đầu tháng. Tháng có năm tuần hoặc tuần cuối ngắn vẫn hiển thị đủ, không bỏ ngày. Cả tháng gồm toàn bộ ngày, cả Chủ nhật.

Nghỉ & Công giữ Đơn của tôi và Bảng công; Leader giữ Cần duyệt. Bỏ lịch nghỉ khỏi điều hướng, không xóa đơn hoặc API lịch nghỉ. Bảng công có một hàng Team/tháng/kỳ. HR chọn kỳ tuần/Đầu tháng để đăng PNG/JPG nguyên bản, chọn Cả tháng để nhập XLSX. Mẫu Chi Tiet tiếp tục cập nhật công và phát hành snapshot trong một transaction theo ADR-0025; workbook ngoài mẫu chỉ xem nguồn với thông báo rõ. Ảnh không OCR, ghép nhân sự hoặc tính số công.

Mỗi kỳ có phiên bản và conflict riêng; ảnh tuần không thay Excel tháng hoặc ảnh tuần khác. Thay ảnh chỉ trên bản ảnh mới nhất của kỳ tuần, tạo phiên bản mới và giữ ảnh cũ. Quyền xem Team hiện tại/Team lãnh đạo/toàn công ty, draft creator-only, private file, account/employment và capability theo ADR-0023 giữ nguyên.

API options nhận month tùy chọn và trả các kỳ do server tính. List/upload nhận period; thiếu period giữ month để tương thích client cũ. Client mới gửi period rõ: tuần chỉ nhận ảnh, month chỉ nhận XLSX. Client cũ không gửi period vẫn đăng nguồn tháng theo contract cũ; bản tháng cũ có ảnh được giữ và đọc nguyên bản. Detail trả period, period_label và khoảng ngày, không trả thêm dữ liệu HR riêng.

## Migration và vận hành local

Thêm TeamAttendanceBoard.period mặc định month và unique Team/month/period, không chuyển ảnh tháng cũ thành tuần bằng suy đoán. Giữ UUID/file/version/FK cũ. Backup DB/media trước migrate; rollback app giữ schema vì app cũ không hiểu kỳ tuần. Không reverse migration khi đã phát sinh nhiều kỳ cùng Team/tháng. Chưa triển khai VPS hoặc policy production mới.

## Kiểm chứng

Kiểm các tháng đầu thứ Hai/Chủ nhật, kỳ đầu/cuối ngắn, năm tuần và tháng nhuận; file/kỳ sai, ngoài Team/capability/account/employment, draft/private file/redaction; history/conflict/retry độc lập theo kỳ và dữ liệu tháng cũ còn nguyên. E2E HR đăng/thay ảnh tuần, chọn kỳ trống, nhập Excel tháng, Leader/Staff xem đúng scope, desktop/mobile; không seed/reset dữ liệu Docker.
