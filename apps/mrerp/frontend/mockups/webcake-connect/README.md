# Webcake Connect — mockup gắn cấu hình cho page

Luồng minh họa theo màn hình Webcake: tạo page, chọn cấu hình có sẵn **CRM - LINHTX** hoặc **CRM - DIEPEDU**, rồi **Gắn kết nối** với điều kiện **Hoàn thành form / Tất cả form**. Giả định cấu hình API đã được thiết lập trước. Đây là mockup, không xác nhận khả năng tích hợp thật của nhà cung cấp.

## Mở và thử

Từ `apps/mrerp/frontend`, chạy `npm run dev -- --port 4203`, mở <http://127.0.0.1:4203/mockups/webcake-connect/>.

1. Chọn LINHTX hoặc DIEPEDU trên thanh mô phỏng; đây không phải chuyển quyền tài khoản.
2. Dùng page nháp hiện tại hoặc **Tạo page mới**, chọn cấu hình của nhân sự rồi **Gắn kết nối**. Page nháp chưa có trong CRM.
3. Bấm **Khách đặt thử · 350.000 đ**. Đơn đầu tiên đăng ký page trong CRM; mở **Xem CRM** để kiểm tra **Trang nhận đơn**.
4. Thử gửi lại cùng đơn: tổng không tăng. **Thống kê** và số đơn dẫn đến danh sách lọc theo nhân sự/ngày; liên kết page mở preview nội bộ.

Đã kiểm tra riêng từng nhân sự: LINHTX từ 20 đơn / 7.000.000 đ lên 21 / 7.350.000 đ; DIEPEDU từ 10 / 3.500.000 đ lên 11 / 3.850.000 đ. Gửi lại không tăng tổng. Đơn nghi trùng và blacklist không cộng doanh số.

Dữ liệu giả lập ngày 05/11/2026, VND, doanh số không gồm ship; giờ nhận mới theo đồng hồ trình duyệt. Reload xóa thay đổi. `window.fetch` bị chặn, không persistence hay API nghiệp vụ. Báo cáo tái sử dụng `CRMAdsLedger` với dữ liệu giả lập và callback `onOrders`. Build mặc định không đóng gói entry mockup; dùng route Vite dev trên.

Ảnh: `.impeccable/review/webcake-connect/page-binding.jpg` tại repository root. Tài liệu thiết kế trong thư mục này chỉ áp dụng mockup, không thay đổi source of truth sản phẩm/backend.
