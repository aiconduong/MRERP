# ADR-0076 — Lịch sử báo cáo được xác nhận từ Sheet

- Status: `Accepted`
- Date: `2026-11-12`
- Approval: Người dùng yêu cầu điền toàn bộ số từ Sheet cho EDU ngày 01–10/11, khớp toàn bộ, kiểm tra tổng kỳ; xác nhận giữ Administrator 100%, người dùng khác 90% dù Sheet đã hiển thị 90%.

## Quyết định

CRM lưu bản công bố lịch sử theo Team/ngày trong SheetDay/ImportBatch hiện có, có dấu `sheet-history-gross-v1`, nguồn, checksum, số cũ, audit và baseline chống ghi đè đồng thời. Không tạo Order giả, không sửa campaign snapshot, receipt hoặc đơn Webcake đã nhận. Chỉ công bố ngày đã kết thúc; đầy đủ người/ngày trong phạm vi được xác nhận.

Trong ngày đã công bố, báo cáo dùng cả CPQC, doanh số và số đơn lịch sử thay cho số live của cùng ô, không cộng hai nguồn. Ngoài phạm vi ngày, tiếp tục dùng Facebook/Webcake như trước. Import lại cùng bản không tăng số; thay bản cần baseline mới. Tổng kỳ luôn cộng các ô ngày hiện hành, không lưu tổng tháng tĩnh.

Doanh số lưu trước hệ số, đối chiếu với cột tiền gốc và cột 90% của Sheet. ADR-0075 vẫn quyết định projection MKT: Administrator 100%, danh tính khác 90% đúng một lần. Sản phẩm giữ chính sách hiện tại (doanh số gốc); chi tiết lịch sử giữ sản phẩm từ nguồn và đối chiếu tổng theo người/ngày. Nguồn không có giá không tự suy giá; số đơn và tổng tiền giữ đúng căn cứ Sheet.

Các bản ghi lịch sử không cấp quyền khách hàng hoặc mở scope Team. MKT không trả trường phụ chứa doanh số gốc trong response 90%. Dữ liệu thật chỉ lưu riêng ngoài Git. Import vận hành qua service nội bộ, không thêm endpoint công khai.

Tỷ lệ chưa đủ căn cứ phải hiện dấu — với lý do, không hiện 0,00% giả. Tỷ lệ tính được và quy ước doanh số bằng 0 giữ policy hiện hành; thay đổi này không tự mở điều kiện tính tỷ lệ.

## Kiểm chứng

Đối chiếu từng ô nguồn, không nhân 90% hai lần; tổng ngày/người/kỳ và tổng sản phẩm khớp. Đồng bộ lại ngày lịch sử không thay số đã chốt; nguồn ngày sau tăng thì tổng kỳ tăng đúng phần đó. Kiểm tra import lặp, baseline conflict, scope, field redaction, cache và bảo toàn bảng nguồn. Backup trước ghi production; rollback ứng dụng giữ schema và bản công bố, khôi phục SheetDay từ bằng chứng trước khi đổi policy đọc.
