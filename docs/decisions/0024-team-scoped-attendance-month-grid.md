# ADR-0024: Xem trước nhập công cả tháng theo Team

- Status: `Accepted`
- Date: `2026-10-05`
- Deciders: Người sở hữu sản phẩm MRERP
- Approval record: Người dùng yêu cầu Excel khớp với nhân sự có sẵn trong Team, giữ đọc ảnh trong hướng thiết kế, ưu tiên bảng đầy đủ tháng và yêu cầu triển khai local.
- Supplements: ADR-0019 và ADR-0023.

## Decision

Luồng Excel do HR chọn Team/tháng, tải mẫu Chi Tiet, xem số công từng ngày trên cùng một bảng tháng, ghép mã với Employee rồi xác nhận. Nhớ mapping đã nhập, không tự ghép tên hoặc tạo Employee. Lần đầu chưa có mapping phải chọn người. Mọi dòng trong đợt nhập phải ghép với nhân sự thử việc/chính thức thuộc Team đang hoạt động đã chọn; server kiểm lại khi commit. File khác tháng bị từ chối, không tự đổi tháng. Cập nhật atomic, kiểm version, thay thế rõ ràng và lịch sử giữ theo ADR-0019.

Team được lưu trong snapshot source của AttendanceImport, không tạo nguồn dữ liệu nhân sự mới hoặc migration. API cũ không gửi Team giữ tương thích baseline; giao diện mới luôn gửi Team/tháng. Dữ liệu ngày thiếu giữ dấu gạch, không suy ra nghỉ. Bảng dùng số công nguồn thay vì x/P/tv vì công ty chưa chốt quy tắc chuyển các ký hiệu này.

Staff giữ hai thao tác Xin nghỉ/Xem bảng công. Trong Xem bảng công có mục mở rộng Công của tôi đã cập nhật, đọc AttendanceRecord riêng theo quyền hiện hữu. Bảng gốc Team và lịch sử vẫn giữ.

## Image boundary

Đăng ảnh và xem nguyên ảnh tiếp tục dùng ADR-0023. Người dùng muốn đọc ảnh nhưng OCR engine, cách xử lý dữ liệu nhân sự và quy tắc ký hiệu chưa được quyết định. Không gửi ảnh sang dịch vụ ngoài, không dựng nút OCR giả, không tự ghi công từ ảnh. Delivery local này hoàn thiện Excel trước; đọc ảnh vẫn là phần chưa triển khai cần lựa chọn riêng.

## Validation

Kiểm Team ngoài scope ghép, Team/nhân sự đổi sau preview, tháng không khớp, capability/account invalid, retry/replacement/conflict và field redaction. E2E HR xem bảng đầy tháng, ghép/lưu, Leader xem Team, Staff xem công riêng. Không seed/reset database Docker đang dùng.
