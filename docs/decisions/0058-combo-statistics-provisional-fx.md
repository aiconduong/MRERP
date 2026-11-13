# ADR-0058 — Doanh số combo tại bảng Thống kê

- Status: `Accepted`
- Date: `2026-10-31`
- Approval: Người dùng yêu cầu đưa doanh số combo vào bảng Thống kê đang mở; chấp thuận dùng tạm tỷ giá trên mạng khi chưa truy cập được Sheet.

Mở rộng ADR-0057 riêng cho Thống kê → Theo dõi bán hàng, nguồn API trực tiếp (`facebook_sheet`). CPQC vẫn từ Facebook; số đơn và doanh số từ CompanyOrderSource accepted có Order, nhóm theo ngày nguồn, UUID nhân sự và Team lịch sử. Không lấy doanh số/count Sheet làm dự phòng. Ngày không có đơn nhập là null, không suy thành 0. Pending/Draft/excluded không cộng; ship không cộng. Giá thiếu hoặc tiền tệ chưa có tỷ giá không đóng góp doanh số, nhưng vẫn tính đơn.

Tạm dùng 1 PHP = 404,1 VND, theo mức hiển thị Wise https://wise.com/us/currency-converter/php-to-vnd-rate, tra cứu 31/10/2026. Đây là mức tham chiếu tạm, không phải tỷ giá lịch sử tháng 10 đã được HR xác nhận. Lưu rate/source/checked_on/provisional trong metadata API; Decimal tính từ tiền hàng nguyên tệ, không ghi ngược VND vào giá đơn. VND không cần quy đổi; tiền tệ khác chưa quy đổi. Không gọi internet khi tải báo cáo.

Dữ liệu nhập chưa có cơ chế xác nhận đủ ngày: đánh dấu sales_partial, không hiển thị %CPQC trên mẫu doanh số một phần so với CPQC đầy đủ. Tổng chỉ là doanh số đã nhập; không tính lợi nhuận. Lựa chọn tài khoản chỉ lọc CPQC, không tự gán đơn cho tài khoản quảng cáo.

Quyền và phạm vi kiểm tra qua report_cpqc hiện hành trước khi đọc đơn trong CRM. Response chỉ tổng hợp, không trả liên hệ khách hàng. Sheet riêng và nguồn bảng xếp hạng giữ nguyên. Không migration hoặc sửa dữ liệu; rollback bằng ảnh ứng dụng daily-order-sales.
