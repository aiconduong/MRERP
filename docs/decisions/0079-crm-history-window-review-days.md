# ADR-0079 — Phạm vi lịch sử CRM và hàng chờ theo ngày

- Trạng thái: Accepted. Phần hàng chờ theo ngày bị thay bởi [ADR-0086](0086-review-by-reason-and-address.md) ngày 18/11/2026; phạm vi ba tháng giữ nguyên.
- Ngày: 14/11/2026.
- Căn cứ: người dùng yêu cầu Staff/Leader Team chỉ xem ba tháng gần nhất; CEO, Backoffice (gồm Leader Backoffice) và Kế toán xem lịch sử; Cần kiểm tra sắp theo ngày mới nhất.

## Quyết định

Ba tháng là tháng lịch hiện tại cùng hai tháng trước theo Asia/Ho_Chi_Minh: tháng 11 xem 9–11; tháng 12 xem 10–12; tháng 1 xem 11–12 năm trước và tháng 1. Tính động, không hard-code năm/tháng. Chấp nhận hết tháng hiện tại cho bộ lọc báo cáo; đây không phải quyền lấy dữ liệu Facebook tháng cũ hoặc ngày tương lai.

CEO và vai trò CRM accountant không bị giới hạn thời gian. Backoffice theo company_scope từ ERP, vốn được xác định bằng Team UUID cấu hình, không theo tên hiển thị. Miễn giới hạn thời gian không mở rộng Team được xem, quyền sửa hoặc cấu hình secret. Nhân sự chưa có Team vẫn không có dữ liệu.

Áp dụng báo cáo chi phí, sản phẩm, quảng cáo, đơn hàng, chi tiết và export trong các bề mặt này. API từ chối kỳ ngoài quyền; danh sách không chọn ngày tự giới hạn ở server. Cache chứa cửa sổ quyền động, không dùng cache tháng cũ khi chuyển tháng/đổi quyền. Context trả history_window cho UI. Không xóa lịch sử, không sửa tiền hoặc thay ingestion/scheduler.

Cần kiểm tra nhóm theo ngày đặt đơn (source_day), mới nhất trước, trước phân trang. Ngày thiếu nằm cuối, không đổi thành hôm nay. Trong ngày vẫn giữ nhóm cùng nguyên nhân, đúng hai nhãn Lệch nhân sự Ads/Nghi trùng đơn, token/version/transaction duyệt không đổi. Tiêu đề ngày có số nhóm/đơn theo bộ lọc; nếu chỉ biết phần đã tải phải ghi rõ. Bộ lọc ngày có thể thao tác ngay tại tab kiểm tra. Giờ hiển thị theo Việt Nam.

## Kiểm chứng

Test tháng 11, tháng 12→1, tháng 2 nhuận, đầu tháng theo giờ Việt Nam; Staff/Leader bị chặn cả URL trực tiếp và export/chi tiết; CEO/Backoffice/accountant giữ lịch sử trong phạm vi Team. Kiểm ngày mới nhất trước phân trang, ngày trống, chống lộ đơn đối chiếu ngoài kỳ, duyệt nhóm không đổi tiền khi chỉ đọc. Test UI desktop/mobile, giới hạn lịch, bộ lọc ngày và batch review. Không migration dữ liệu.
