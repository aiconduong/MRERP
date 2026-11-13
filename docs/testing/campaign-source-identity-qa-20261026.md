# Kiểm tra mã nguồn campaign và điều khiển collection — 26/10/2026

Phạm vi: khắc phục mã nguồn cũ sau đổi mã ERP; đưa pause/resume ra Thống kê. Không thay tỷ giá, số tiền nguồn, pacing Meta hoặc quyền điều khiển collection.

## Kết quả

- 54 test backend trên PostgreSQL biệt lập đạt: nhận diện mã cũ/mới, mã trùng, ngoài Team, thiếu reference, không đoán tên, snapshot gốc bất biến, preview/apply idempotent, outbox và collection concurrency/authorization.
- 7 test giao diện với API giả lập đạt: pause/resume khi panel đóng, tiếp tục giữ tiến độ, ngăn đợt trùng, bận bởi người khác nhưng không lộ collection, report-only refresh, quyền accountant và kích thước desktop/mobile.
- Build TypeScript/Vite đạt; Django system check đạt. Một fixture cũ trong baseline image thiếu trường website leads; chạy lại với fixture hiện hành trong repository đạt toàn bộ 54 test.
- Local đã sao lưu trước repair. Repair tạo 30 snapshot thay thế, giữ nguyên 1.914 dòng dữ liệu nguồn; chỉ 1.001 dòng thiếu attribution được gán lại. Kiểm tra đối chiếu số tiền, ngày, campaign, website leads, currency, timezone và thời điểm fetched không đổi. Preview lần hai trả 0 thay đổi.
- Không restart worker/reader đang lấy dữ liệu, không hủy đợt hiện tại. Chỉ overlay CRM backend và frontend lên các image đang chạy; không đưa phần sửa khác trong checkout vào deploy.

## Giới hạn đối chiếu

Bổ sung cùng ngày: 15 test Sheet/identity đạt, gồm nhập mã nguồn sau đổi mã HR vẫn ghép cùng UUID, giữ mã nguồn khi công bố và giữ nguyên mã HR; mã nguồn trùng nhiều UUID không tự ghép. Chỉ overlay `sheet_metrics.py` và test lên image CRM hiện hành; không migration hoặc cập nhật dữ liệu live trong bước này.

Ảnh Sheet chỉ chứa tổng theo ngày, không có các dòng nguồn để chứng minh nguyên nhân của mọi phần chênh lệch còn lại. Không tuyên bố đã khớp hoàn toàn với Sheet. Snapshot lấy giữa ngày vẫn là snapshot giữa ngày dù được công bố muộn. Doanh số/số đơn nhập Sheet là nguồn độc lập với việc lấy Facebook.

Chi tiết đối chiếu và backup chứa dữ liệu vận hành được giữ trong thư mục private/ignored, không dùng làm fixture hoặc đưa vào Git.
