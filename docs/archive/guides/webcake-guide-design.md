# Thiết kế hướng dẫn gắn page Webcake EDU

Phạm vi: chỉ file `huong-dan-gan-page-webcake-edu.html`. Đây là tài liệu đọc độc lập, không phải thay đổi thiết kế hay chức năng của CRM.

## Thiết kế đã dựng

- Giữ nhận diện gần CRM hiện hành: chữ tối, nền trung tính sáng, vàng cho nút mở CRM và thông tin cần chú ý. Phông hệ thống giúp file hoạt động khi gửi riêng, không tải font hoặc ảnh ngoài.
- Ba chặng có thứ tự: lấy cấu hình trong CRM, gắn trong Webcake, kiểm tra bằng chứng nhận về. Mục lục bên trái trên desktop chuyển thành liên kết xuống dòng trên mobile.
- Nội dung chính dùng danh sách thao tác, tên nút in đậm và bảng đối chiếu. Mapping chi tiết nằm trong phần có thể mở; phần xử lý lỗi và checklist nằm cuối tài liệu.
- Nút mở CRM là liên kết HTTPS; nút in gọi hộp thoại in của trình duyệt. Checkbox chỉ đánh dấu tại trang, không gửi dữ liệu. File không chứa credential hay tài nguyên ngoài cần tải để hiển thị.
- Có trạng thái hover/focus cho thao tác chính, màu chọn chữ, giảm chuyển động theo tùy chọn hệ thống và bố cục in A4. Không thêm hoạt cảnh vào tài liệu thao tác.

## Kiểm tra ngày 10/11/2026

Đã đọc toàn bộ HTML và đối chiếu nội dung với `WebcakeWorkspace.tsx`, phần cấu hình chung EDU của hướng dẫn vận hành và phần bổ sung triển khai VPS/mở EDU trong QA ngày 10/11. Nội dung giữ đúng việc dùng API chung đang có, mã Ads từ CRM, mapping `fields → fields`, không coi kiểm tra kết nối là gửi đơn thử hoặc tự thay đổi Webcake.

Ảnh desktop và mobile tại `.impeccable/review/webcake-guide/` cho thấy tiêu đề, hai thao tác chính, mục lục và phần đầu quy trình có thứ bậc rõ, xuống dòng hợp lý, không bị cắt ngang. Ảnh chỉ bao phủ viewport đầu; không dùng chúng để tuyên bố đã kiểm tra hình thức phần bảng, xử lý lỗi hoặc checklist phía dưới. Kiểm tra DOM riêng của tác giả ghi nhận mobile `clientWidth = scrollWidth = 375`.

Kết luận rà soát: đủ điều kiện giao dưới dạng hướng dẫn HTML. Điểm diễn đạt nhỏ có thể làm rõ: “Nhận dữ liệu” là mốc bằng chứng/thời gian trong giao diện, không phải nhãn trạng thái page; bảng hiện tại vẫn giải thích đúng rằng dữ liệu vào chưa đồng nghĩa đã ghi doanh số.
