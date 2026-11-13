# MRECRM — demo bàn làm việc bán hàng

Mockup tương tác để duyệt hướng **Bảng bán hàng → Hiệu quả Ads → Cần xử lý**. Giữ nhận diện CRM hiện có. Không sửa giao diện nghiệp vụ đang chạy, không API/database/connector.

- 60 bản ghi giả, ba Team bán nhóm sản phẩm khác nhau; tên người Việt.
- Đổi vai trò demo Leader/Ads/CEO, lọc ngày/Team/nhân sự, tìm kiếm, trạng thái, phân trang. Cách xem Ads ẩn tên và liên hệ khách; đây chỉ là trình bày minh họa.
- Bấm mã đơn mở chi tiết; mô phỏng liên hệ khách và lịch sử.
- Hiệu quả Ads dùng bộ lọc bên trái và bảng tổng hợp bên phải. Bốn chỉ số: CPQC, Doanh thu, Số đơn, % CPQC/Doanh thu; dòng TỔNG CỘNG nằm đầu bảng. Có xem theo nhân sự/ngày, phân trang và bấm tên/ngày mở đơn liên quan. Chi phí chung Team giữ riêng.
- Danh sách cần xử lý; một đơn có thể có nhiều vấn đề.
- Thử nhập Excel bằng ba bản ghi minh họa có sẵn; không đọc workbook thật. Thay đổi chỉ trong bộ nhớ, tải lại sẽ mất.
- Hash URL giữ bộ lọc và màn hình khi tải lại/Back/Forward. Đây là cách nhìn minh họa, không phải kiểm quyền server.

Chạy từ root repository: `python -m http.server 4199 --bind 127.0.0.1 --directory prototype`, rồi mở `http://127.0.0.1:4199/crm-sales-demo/`.

Ngày giả định 08/10/2026, VND. Số đã giao không được hiểu thành tiền nhận. Quy trình, định nghĩa chỉ số và quyền thao tác thật cần được duyệt riêng trước hiện thực.

Kiểm tra local 08/10/2026: 14 nhóm tương tác đã chạy bằng Chromium, gồm bộ lọc, tìm kiếm/rỗng, phân trang, chi tiết/Escape/focus, tổng báo cáo, drilldown/Back, đổi cách xem và ẩn liên hệ khách cho Ads, luồng nhập giả và mobile 390px. Không có lỗi JavaScript hoặc request API. Hình kiểm tra nằm trong `.impeccable/review/crm-sales-demo/` (không đưa vào Git).

## Bố cục bảng báo cáo — 09/10/2026

Mở màn hình mới tại `http://127.0.0.1:4199/crm-sales-demo/#page=ads&role=ceo&team=`. Cách xem CEO minh họa đủ ba Team; đổi vai trò ở thanh trên để thử Leader/Ads.

- Bộ lọc nhập điều kiện rồi bấm Áp dụng; chọn nhanh ngày lọc ngay. Có thu/mở bộ lọc; trên mobile bộ lọc mặc định đóng.
- Nhân sự dùng tên người Việt kèm mã, không chỉ mã viết tắt. Header và tổng giữ cố định khi cuộn; mobile/tablet cuộn ngang trong bảng.
- Tổng tỷ lệ tính từ tổng CPQC và tổng doanh thu, không trung bình tỷ lệ các dòng. Dòng chi phí chung chỉ cộng CPQC, không chia cho nhân sự. Tổng không phụ thuộc phân trang.
- Số đơn/doanh thu dùng định nghĩa minh họa được ghi trong phần Cách tính. Cần đối chiếu Sheet của Leader trước khi triển khai thật. Không thêm số Mess hoặc đối soát (TT) từ một hệ thống khác khi chưa có dữ liệu và định nghĩa phù hợp.
- Ảnh và HTML tham khảo hướng dẫn bố cục; không nhập số liệu hoặc các quyết định nghiệp vụ/phân quyền của KNERP vào MRECRM. Bảng bán hàng và Cần xử lý giữ giao diện riêng hiện có.

Kiểm tra 09/10: 14 nhóm Chromium về cột trọng tâm, Áp dụng, tổng/chi phí chung, phân trang, drilldown/Back/reload, kỳ/rỗng/lỗi, thu/mở lọc và focus, ô tên/tổng giữ đúng vị trí khi kéo ngang, mobile 390px/tablet 1024px và cách xem Ads. Không lỗi JS hoặc request API. Hình mới nằm tại `.impeccable/review/crm-report-layout-1009/`.
