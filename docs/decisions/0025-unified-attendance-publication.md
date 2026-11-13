# ADR-0025: Một mục Bảng công và một form đăng ảnh/Excel

- Status: `Accepted`
- Date: `2026-10-06`
- Deciders: Người sở hữu sản phẩm MRERP
- Approval record: Người dùng duyệt mockup Leader xem bảng/HR đăng một file, xác nhận gom Bảng công Team–Chấm công–Công dự kiến thành Bảng công rồi yêu cầu triển khai. Homepage và khung MRERP hiện tại giữ nguyên. Cập nhật trực tiếp 06/10: người dùng phản hồi Công dự kiến vô dụng và yêu cầu HR có thể sửa/thay ảnh đã gửi; bổ sung lối tắt Thay ảnh dùng lại phát hành bản mới và bỏ ước tính khỏi UI.
- Supplements: ADR-0019, ADR-0023, ADR-0024.

## Decision

Nghỉ & Công có một mục Bảng công. Leader xem Team/tháng và bản HR đăng; chỉ HR có capability đăng. Team đơn không có selector thừa; nhiều Team được phép thì có một selector. HR chọn Team/tháng và một file PNG/JPG/XLSX trong cùng form → xem trước → đăng. Title được tự đặt, ghi chú là tùy chọn. Theo phản hồi mới 06/10, Công dự kiến và mục tham khảo HR không còn trong giao diện; contract backend và dữ liệu cũ giữ nguyên. HR có Thay ảnh trên ảnh hiện tại: Team/tháng cố định, chọn ảnh mới, xem trước, Lưu thay đổi. Dùng cùng quyền/API tạo bản mới nhất, giữ ảnh cũ trong Lịch sử để đối chiếu; không sửa file cũ hoặc đổi chính sách xóa/thu hồi. Xin nghỉ/duyệt/lịch nghỉ vẫn giữ.

Mẫu Chi Tiet được hỗ trợ: upload tạo private preview gồm publication và AttendanceImport liên kết qua FK nullable. Xem trước bảng ngày của cả tháng, ghép mã Employee hiện tại trong Team, explicit replacement khi có ngày cũ. Một transaction publish kiểm Board version, commit AttendanceImport theo cơ chế cũ, rồi lưu snapshot monthly_grid tối thiểu (Employee code/name, date/workdays), append publication. Lỗi mapping/stale/version làm rollback cả ghi công và phát hành. Retry trả cùng version. Mọi lần lưu có audit. Client không tự orchestrate hai lần ghi có thể thành công một phần.

Ảnh và workbook ngoài mẫu Chi Tiet chỉ được đăng nguyên nguồn; không tạo công cá nhân hoặc giả dạng matrix. Giao diện nêu rõ phần không cập nhật số công. Workbook mẫu nhưng sai tháng/giá trị bị chặn, không âm thầm chuyển thành đăng nguồn. API cũ không yêu cầu đọc công giữ tương thích đăng file theo ADR-0023.

Published monthly_grid thuộc snapshot bảng chung đã được HR phát hành, theo cùng quyền Team board; không mở endpoint AttendanceRecord riêng của người khác cho Staff. Không trả batch UUID, mappings, employee_options hoặc snapshot nhập đầy đủ cho người xem bản đã đăng. Nội dung shared không gồm punches/late/hours hay hồ sơ HR nhạy cảm. Bản cũ không bị sửa; khi có nguồn cũ chưa có matrix hiển thị nguyên file. Trước có bản đăng, HR/Leader có thể xem roster cơ bản Team với ô trống; Staff không được mở danh sách đồng nghiệp qua roster.

## Migration and validation

Migration thêm FK nullable, giữ nguyên file và publication cũ; backup database/media trước migrate, rollback ứng dụng giữ schema. OCR, payroll, máy chấm công và chuyển ký hiệu x/P/tv vẫn chưa triển khai. Test publish atomic/rollback/idempotency, mapping ngoài Team/chuyển Team, protected source/fields/invalid employment, Leader đọc số công và ảnh, UI một tab/một upload/missing publication/mobile.
