# Mockup Ads gọn theo chỉ số

Đề xuất giao diện 10/10/2026, dùng Impeccable distill theo feedback nhãn CPQC/Doanh thu/Số đơn/%CPQC lặp lại quá nhiều.

- Một hàng cho mỗi nhân sự; bốn chỉ số chọn bằng tab phía trên, hỗ trợ phím trái/phải/Home/End.
- Chọn người để mở khung bên phải với cả bốn chỉ số theo ngày; xem khoảng ngày hiện tại hoặc đủ 30 ngày. Đóng/Escape trả focus về tên người.
- Tổng kỳ luôn cộng 30 ngày, tỷ lệ bằng tổng CPQC/tổng doanh thu; đổi nhóm ngày không đổi Tổng kỳ.
- Giữ bộ lọc kỳ/Team/nhân sự, nhóm 3/7/30 ngày, toàn màn hình trong app và bộ lọc trên URL.
- Cùng 18 nhân sự và công thức số giả với bản bốn dòng để so sánh. Kỳ mẫu là 01–30/10 hoặc 01–30/11, không gọi 30 ngày tháng 10 là đủ tháng lịch.
- Mobile mặc định 3 ngày và bảng cuộn ngang cục bộ; desktop mặc định 7 ngày. Tất cả ngày hiện trong chế độ 30 ngày.
- Nhãn Doanh thu theo Sheet chỉ dùng mô phỏng; chưa xác định tiền thực nhận. Không API/database và không cập nhật ứng dụng CRM.

Serve thư mục `prototype`, mở `/crm-ads-compact-demo/`. Liên kết “So sánh bản 4 dòng” mở mockup cũ.

## Điểm cần người dùng đánh giá

Một chỉ số mỗi lần giúp so sánh giữa người và ngày nhanh hơn, giảm 4 hàng còn 1. Muốn đối chiếu đồng thời bốn chỉ số của một người thì bấm tên để mở chi tiết. Bản cũ vẫn dành cho việc so sánh cả bốn chỉ số của nhiều người cùng lúc.
