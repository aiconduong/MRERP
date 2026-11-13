# Thống kê CRM — mockup

## Phạm vi

Tài liệu này chỉ mô tả mockup trong thư mục `mockups/crm-statistics`. Không thay thế yêu cầu sản phẩm, quyết định kiến trúc hoặc thiết kế production. Yêu cầu người dùng là giữ nguyên bảng `CRMAdsLedger` thực tế và thu gọn công cụ phía trên bảng; không có comp được duyệt riêng.

## Bố cục và nhận diện

- Tái sử dụng trực tiếp `CRMAdsLedger` cùng CSS CRM hiện có. Giữ cấu trúc bảng, màu ô, kiểu chữ, chiều rộng, phân trang và tương tác chi tiết của component.
- Thanh công cụ chính gồm tháng, Team, tìm/chọn nhân sự và các thao tác. Bộ lọc phụ mở theo nhu cầu; trạng thái đồng bộ nằm trên một dòng riêng.
- Giữ bảng là nội dung chính. Nền sáng, đường phân cách mảnh và kiểu chữ của CRM; màu vàng nhấn thao tác “Lấy dữ liệu mới” và trạng thái tab đang chọn.
- Trên màn hình nhỏ, công cụ xuống dòng; bảng giữ cách cuộn ngang sẵn có, không chuyển thành thẻ hoặc sửa thiết kế bảng.

## Tương tác minh họa

Banner luôn ghi rõ mockup. Dữ liệu được tạo trong fixture, có các trạng thái thiếu ngày, đủ tháng và chưa có dữ liệu. Vai trò, lịch đồng bộ, tiến trình, lỗi/thử lại và tải file chỉ minh họa trong phiên trình duyệt. Mockup chặn API thật; chi tiết CPQC trả dữ liệu giả cục bộ. Các lựa chọn này không xác nhận policy quyền hoặc cấu hình tích hợp production.

## Kiểm chứng

`verify.cjs` kiểm tra bảng so với chế độ baseline cùng fixture, các bộ lọc và tương tác, trạng thái dữ liệu, toàn màn hình, tràn ngang trang trên mobile và không phát sinh request API thật. `desktop.png` và `mobile.png` là ảnh review tại 1440 × 1000 và 390 × 844. Giữ cập nhật hai ảnh khi thay đổi mockup.
