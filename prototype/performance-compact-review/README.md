# Mockup đánh giá nhân sự gọn

Ngày 22/10/2026, người dùng chọn **phương án C bản đã rút gọn chữ** để triển khai vào ERP. A/B được giữ làm phương án tham khảo. Các mức thưởng/phạt chưa được duyệt.

Mở [index.html](index.html), hoặc chạy `python -m http.server 4189 --bind 127.0.0.1` từ thư mục gốc repository rồi truy cập [bản xem local](http://127.0.0.1:4189/prototype/performance-compact-review/).

| Phương án | Bố cục | Ảnh desktop | Ảnh mobile |
|---|---|---|---|
| [A](http://127.0.0.1:4189/prototype/performance-compact-review/?layout=a) | Khung đánh giá gọn bên phải | [Xem A](mockup-a.png) | [Xem A mobile](mockup-a-mobile.png) |
| [B](http://127.0.0.1:4189/prototype/performance-compact-review/?layout=b) | Mở rộng ngay dưới dòng nhân sự | [Xem B](mockup-b.png) | [Xem B mobile](mockup-b-mobile.png) |
| [C](http://127.0.0.1:4189/prototype/performance-compact-review/?layout=c) | Chia tab KPI, Thưởng / Phạt và Tổng kết | [Xem C](mockup-c.png) | [Xem C mobile](mockup-c-mobile.png) |

Có thể chọn nhân sự, sửa KPI, thêm hoặc bật/tắt khoản cộng/trừ điểm và xem tổng kết. Thưởng/phạt tiền được thể hiện riêng, không quy đổi vào điểm đánh giá. Ảnh chế tài cũ chỉ minh họa, không thuộc chính sách được duyệt.

Tên nhân sự, KPI, điểm, lý do và số tiền đều là dữ liệu giả. Tương tác chỉ chạy trong bộ nhớ của trang; tải lại sẽ mất thay đổi. Không gọi API nghiệp vụ, không lưu dữ liệu và không sửa ứng dụng production.

Các mức điểm/tiền, công thức điều chỉnh, giới hạn, miễn trừ, vai trò và quy trình duyệt mới chỉ là nội dung minh họa, chưa được phê duyệt thành chính sách. Bộ mẫu không tự động áp dụng chế tài, cấp sao, thanh toán hoặc trừ lương; không thay thế yêu cầu sản phẩm và quyền hiện hành.
