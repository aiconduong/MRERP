# Gateway Webcake — đo hàng chờ local 07/11/2026

## Phạm vi

QA HTTP qua Nginx, 20 kết nối giả/40 page, 100 đơn riêng gửi hai lần theo thứ tự trộn cố định, đồng thời 20 request. Dùng `scripts/qa_webcake_load.py` với `QA_GATEWAY_ONLY=1`, `QA_DELIVERY_COPIES=2`. CRM/driver/worker chung container 2 CPU/768 MiB; gateway 0,5 CPU/128 MiB; PostgreSQL QA riêng. Mạng gateway QA riêng, không trỏ backend live. Quyền ERP giả lập với độ trễ 20 ms. Không gọi Webcake, Sheet, Apps Script, trang chạy quảng cáo hoặc tunnel public.

## Kết quả

| Cấu hình QA | HTTP 202 | HTTP 200 gửi lại | HTTP 429 | Đơn nhận/100 | Thời gian cả lượt |
|---|---:|---:|---:|---:|---:|
| 5 request/giây, burst 100, nodelay | 75 | 34 | 91 | 75 | 8,483 giây |
| 5 request/giây, burst 100, delay 10 | 100 | 100 | 0 | 100 | 37,845 giây |

Tăng burst nhưng không xếp hàng vẫn loại request đến dồn. Phương án delay giữ tốc độ giới hạn, 10 request vượt mức đầu đi ngay, phần dư tiếp theo chờ đến lượt; vượt hàng chờ 100 vẫn trả 429. Đây không phải hàng đợi bền vững trước ACK: mất gateway khi đang chờ vẫn cần nguồn giao lại.

Lượt delay: 100 inbox accepted, 100 Order, 100 ledger; receive_count tổng 200. Tổng 10.500.000 VND và từng nhân sự khớp phép tính độc lập, không có ACK mà thiếu inbox hoặc lỗi worker. Phản hồi P95 4,017 giây/max 4,091 giây; từ lưu inbox đến xử lý P95 1,297 giây/max 1,82 giây. Không dùng các số này để cam kết tốc độ Webcake Internet hoặc toàn EDU với xác thực ERP thật.

Kết quả máy đọc ngoài Git: `output/webcake-gateway-20261107/results.json`, `nodelay-results.json`; cấu hình ứng viên `default.conf` cùng thư mục. Bài thử tạo/xóa database test riêng; gateway QA đã dừng sau đo.

## Trạng thái triển khai

Bộ duyệt an toàn tự động từ chối reload gateway public vì tăng hạn mức là thay đổi đáng kể giới hạn bảo vệ, cần xác nhận phạm vi cụ thể. File gateway thực đã trả về 30 request/phút, burst 5; không reload hoặc thay tunnel. Đang xin người dùng duyệt 5 request/giây, burst 100, delay 10, giữ xác thực và endpoint duy nhất. Chưa áp dụng hoặc nghiệm thu trên gateway thật.

VPS chưa có theo xác nhận người dùng 07/11. Tiếp tục local; không coi QA này là hoàn tất mục tiêu VPS. Còn xác minh Webcake timeout/retry, tự cập nhật UI, tài khoản thứ hai và nền doanh số trước chuyển nguồn.

## Đã được duyệt và áp dụng local

Người dùng trả lời “làm” cho câu hỏi chính xác về 5 request/giây/hàng chờ 100. Đã áp dụng `rate=5r/s`, `burst=100 delay=10`; `nginx -t` đạt, reload lúc 08:47:32 ngày 07/11. `nginx -T` xác nhận cấu hình, GET endpoint quản trị trả 404 và GET endpoint nhận trả 403. Không đổi khóa, endpoint hoặc tunnel. Phần trạng thái chờ ở trên là lịch sử trước duyệt, không phải trạng thái hiện tại.

Sau reload, đơn combo thật trên page giả LINHTX được Webcake gửi tới CRM lúc 08:48:59: 1.199 PHP, miễn ship, accepted sau khoảng 0,614 giây. Tab Thống kê mở trước khi đặt và không được reload; quan sát 08:49:31 cho thấy ngày 07/11 tăng 1 → 2 đơn, 282.465,9 → 766.981,8 VND (tăng 484.515,9 = 1.199 × 404,1). Không đổi bộ lọc. Khoảng 32 giây là giới hạn theo thời điểm quan sát, không phải đo chính xác thời điểm render. Ảnh local ngoài Git: `output/webcake-live-20261107/statistics-auto.png`.
