# ADR-0075 — Doanh số Tổng hợp MKT theo tài khoản xem

- Status: `Accepted`
- Date: `2026-11-11`
- Approval: Người dùng yêu cầu admin thấy doanh số gốc, mọi chức danh khác kể cả CEO thấy 90%; xác nhận chỉ áp dụng **Tổng hợp MKT, API trực tiếp trên VPS**. Màn hình hiện hành không có nguồn “Sheet đã xác nhận”.

## Quyết định

ERP cung cấp cờ `mkt_sales_gross` từ `user.is_superuser` sau khi xác thực account/employment. Chức danh CEO, quyền staff, tên đăng nhập hay tham số client không cấp ngoại lệ. Không thay quyền truy cập Team hoặc quyền sửa dữ liệu.

Chỉ response API bảng Tổng hợp MKT áp hệ số 1 cho cờ boolean true, 0,9 cho các danh tính còn lại. Áp Decimal đúng một lần cho doanh số tổng kỳ, ngày, Team và nhân sự; giữ null/0. CPQC, số đơn, tỷ giá và dữ liệu nguồn không thay đổi. %CPQC và thứ hạng ngay trong bảng dùng số đang hiển thị theo logic hiện hành. Cache phân biệt cờ quản trị và phiên bản chính sách.

Không đổi giá đơn, tiền phải thu/COD, nguồn đồng bộ, báo cáo sản phẩm, các màn hình khác hoặc công thức KPI/thưởng. Không migration hay nhân 90% vào database. Tên `facebook_sheet` còn trong contract legacy là định danh kỹ thuật, không phải nguồn Sheet để người dùng lựa chọn hiện tại.

## Kiểm chứng

So sánh cùng snapshot: non-admin = admin × 0,9 cho mọi ô doanh số, CPQC/số đơn không đổi; CEO không phải admin vẫn 90%. Kiểm tra cache hai chiều, header/query giả mạo, thu hồi cờ admin, account/employment không hợp lệ và endpoint khác giữ nguyên.
