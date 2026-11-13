# MRERP leadership demo

Bản HTML độc lập dùng dữ liệu giả để Leader/CEO góp ý. Mở `index.html` trực tiếp hoặc phục vụ thư mục bằng static server. Không cần Docker, tài khoản hay backend.

## Thử tương tác

- Chọn vai trò Leader, CEO hoặc Staff ở thanh trên.
- Lọc việc của tôi / chờ tôi xử lý, mở chi tiết và thử thao tác.
- Leader thử nhập điểm KPI và chốt; mức hoàn thành phải từ 0 đến 100 và nhận xét không được trống. Lỗi hiện ngay trong chi tiết và đưa focus tới ô cần sửa. Staff thử xác nhận đã đọc; CEO thử duyệt yêu cầu tuyển và đổi thưởng.
- Menu sản phẩm mở các màn hình **mô phỏng** CRM, Kanban và ASSETCONTROL. Không kết nối các sản phẩm thật. Staff không có ASSETCONTROL.
- Thử điều hướng Back/Forward, Escape đóng hộp thoại chi tiết và kích thước điện thoại. Hộp thoại native giữ focus bên trong khi mở.
- Đặt lại demo để khôi phục các việc đã xử lý và bộ lọc; vai trò và màn hình hiện tại được giữ. Tải lại trang cũng khôi phục vai trò Leader. Trạng thái thao tác chỉ nằm trong bộ nhớ; không ghi dữ liệu vào ERP hoặc localStorage.

## Chia sẻ sau khi được yêu cầu

Đây là static site có thể tải nguyên thư mục lên Netlify hoặc Cloudflare Workers Static Assets, đặt `index.html` ở gốc output. Không có build command. Chưa triển khai hosting trong lượt này; link local không truy cập được từ máy ngoài. Đây không phải cơ chế đăng nhập/SSO và không chứng minh phân quyền production.

## Tài sản và phạm vi

Logo `assets/logo.png` được sao chép nguyên từ `apps/mrerp/frontend/public/brand/mr-ecom-logo.png`, tài sản thương hiệu MR ECOM hiện có trong repo. Mọi tên người, công việc và số liệu chỉ là minh họa. Icon SVG hình học được vẽ trực tiếp trong demo. Không dùng dữ liệu nhân sự thật hoặc secret. Giao diện kế thừa Yellow Thread; bản ghi thiết kế riêng nằm ở [DESIGN.md](DESIGN.md), không thay production code hay global design system. Demo không kèm font hoặc tải font bên ngoài; giao diện dùng font hệ thống dự phòng.
