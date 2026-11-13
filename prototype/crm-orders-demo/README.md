# Mockup đơn hàng từ Sheet

Mở [bản tương tác local](http://127.0.0.1:4199/crm-orders-demo/). Server prototype hiện có phục vụ chung: `python -m http.server 4199 --bind 127.0.0.1 --directory prototype`.

Theo xác nhận chủ sản phẩm 09/10/2026: “Buy 1 BOOK…” là combo khách chọn; cột cuối là link website. Mockup giữ hai trường riêng, không tự phân tích combo thành tiền hoặc thay đổi giá tiền PHP sang VND. Hiển thị thời gian có giây, khách hàng, điện thoại, địa chỉ, combo, sản phẩm, mã/tên Ads và website. Tên khách, điện thoại, địa chỉ và website đều giả; không sao chép hồ sơ trong ảnh.

Thử lọc ngày/Team/nhân sự bằng dropdown, tìm khách, phân trang, toàn màn hình/Escape, bấm khách xem chi tiết, sửa bản mẫu/lịch sử hoặc mô phỏng nhập ba dòng Sheet. Sửa và nhập chỉ trong bộ nhớ, tải lại khôi phục 72 dòng ban đầu. Luồng nhập không đọc file thật. Không gọi API, sửa database, nối Sheet/POS hay thay màn hình CRM đang dùng. Đây là đề xuất UX để duyệt, không phải policy quyền hoặc contract nhập được triển khai.

Kế thừa [DESIGN.md](../../DESIGN.md): MRECRM đen–vàng, Barlow Condensed/DM Sans, bảng rộng với khung chi tiết bên phải. Logo tham chiếu `../crm-sales-demo/assets/logo.png`; [provenance hiện có](../crm-sales-demo/asset-provenance.json) ghi nguồn logo MR ECOM do người dùng cung cấp, sao chép từ asset thương hiệu trong repository. Không tạo raster mới hoặc dùng bản comp raster được duyệt. Chế độ Operate, build code để tương tác với cấu trúc Sheet cụ thể; surface brief local `.impeccable/surfaces/prototype-crm-orders-demo.md` (không đưa vào Git) ghi hướng thiết kế cục bộ, không thay visual world hoặc nguồn yêu cầu sản phẩm.

## Kiểm tra mockup 09/10/2026

Kiểm tra trực tiếp bằng Chromium: 72 dòng ban đầu; lọc ngày 01/10 còn 8 dòng, thêm Team Ánh Dương còn 4; dropdown Team thu hẹp Ads, chọn DIEPEDU trong toàn kỳ có 12 dòng; tìm kiếm/rỗng, phân trang sang 26–50, xem combo và website riêng trong chi tiết, sửa combo/website và xem lịch sử, sửa/hủy, sửa ghi chú giữ nguyên giây, nhập mẫu 72→75 và nhập lại có 0 dòng mới với nút xác nhận bị vô hiệu hóa, tải lại trở về 72. Toàn màn hình vẫn mở/sửa được chi tiết, hỗ trợ Escape và hoàn trả focus; bảng cuộn ngang bằng bàn phím. Console không có lỗi JavaScript. Kiểm tra 1440×1000, 1024×768 và 390×844 không tràn ngang toàn trang; bảng rộng có cuộn riêng. Tablet hiển thị đủ bộ lọc và phân trang sau chỉnh chiều cao bảng.

Capture local tại `.impeccable/review/crm-orders-sheet-1009/` (không đưa vào Git): `desktop.png`, `desktop-website.png`, `detail.png`, `import-preview.png`, `fullscreen.png`, `tablet.png`, `mobile.png`, `mobile-detail.png`.

Review độc lập cuối ngày 09/10/2026 có kết luận **ship** cho phạm vi trình bày và source của prototype, không có sửa đổi trọng yếu còn lại. Đây là bản mockup sẵn sàng để chủ sản phẩm duyệt UX; không phải nghiệm thu nghiệp vụ, bảo mật, backend hoặc khả năng nhập file thật.

Detector chạy một lần ở trạng thái **DEGRADED**, dùng regex fallback vì thiếu parser; có advisory về sắc độ màu, shadow và cỡ chữ cục bộ. Không ghi nhận detector sạch hoặc contrast đạt đầy đủ. Đánh đổi đã giữ: bảng nhiều trường cần cuộn ngang; font tải từ Google Fonts; tất cả dữ liệu và lịch sử chỉ ở bộ nhớ. [Yêu cầu CRM](../../docs/product/crm-requirements.md) và [ma trận quyền](../../docs/architecture/crm-authorization-matrix.md) tiếp tục sở hữu nghiệp vụ và quyền thật.
