# ADR-0041 — Mã chấm công trong hồ sơ nhân sự

- Status: Accepted, 22/10/2026, theo yêu cầu trực tiếp của người dùng.
- Bổ sung ADR-0039; giữ quy tắc mã nhân sự ADR-0040.

HR/CEO có capability sửa hồ sơ được nhập/sửa/xóa mã chấm công trong hồ sơ HR. Mã là chuỗi tối đa 64 ký tự, không khoảng trắng, giữ số 0 đầu; có thể trống, duy nhất khi có giá trị. Tái sử dụng AttendanceEmployeeMapping một-một, không tạo cột cạnh tranh hoặc migration. Liên kết đã xác nhận xuất hiện ngay trong hồ sơ.

API People HR trả attendance_code, API cập nhật nhận trường tùy chọn cùng expected_version; basic/Leader/self không nhận hoặc sửa trường này. Ghi audit thay đổi mã, khóa Employee trong transaction, kiểm trùng ở DB. Mã nhân sự vẫn chỉnh theo ADR-0040 và có tác động username như giao diện đã ghi rõ.

Mở lại preview Excel đối chiếu mã hiện tại, không cần tải lại file. Không khớp thì giữ chờ HR. Đổi/xóa mã không di chuyển AttendanceRecord hay lịch sử batch. Commit từ preview cũ không được khôi phục liên kết vừa bị HR thay đổi. Không dò tên hoặc tự tạo Employee. Không thay công/nghỉ, quy tắc giờ hay KPI.

Kiểm tra: trùng, số 0 đầu, version cũ, quyền HR/Leader/Staff, field redaction, account inactive, preview trước/sau sửa mã và lịch sử không đổi. Triển khai local với backup DB và image trước cập nhật.

## Giới hạn quyền được duyệt 22/10/2026

Chỉ nhóm People HR và người được chỉ định rõ bằng grant view_attendance_code trực tiếp được xem mã. Local chỉ định Phạm Thái Hưng theo UUID đã xác minh. CEO/superuser không tự có quyền. Grant xem không cấp quyền sửa; sửa vẫn cần change_employee. Redact trường khỏi API và audit với người khác; import nguồn mã cần cả quyền import và quyền xem mã.
