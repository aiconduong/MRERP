# Webcake: tải nhiều tài khoản — 05/11/2026

## Phạm vi và môi trường

Gửi HTTP thật trong Docker tới CRM WSGI và một gateway Nginx QA sử dụng nguyên file `config/webcake-test/default.conf`. Không gọi Webcake hoặc tunnel public. 20 kết nối có khóa riêng, 40 trang, 20 nhân sự ở 20 Team, cùng tổ chức; blacklist giả 1.000 số. Không dùng thông tin khách hàng thật.

Backend, bộ phát tải và worker chạy chung container giới hạn 2 CPU/768 MiB; PostgreSQL dùng container QA riêng đang có. Gateway giới hạn 0,5 CPU/128 MiB. Đây không phải cấu hình VPS production hoặc đo công suất tối đa. DB `test_webcake_load_20261105` được tạo riêng và xóa sau bài thử; database CRM đang dùng không bị ghi. Worker xử lý tối đa 20 receipt/lượt rồi nghỉ 1 giây như command hiện tại.

Cấu hình trang được cung cấp trong bộ nhớ; chỉ bước kiểm quyền ERP được giả lập hợp lệ với độ trễ 20 ms/lần. Các bước HTTP, xác thực khóa, định tuyến trang, transaction PostgreSQL, blacklist, chống trùng, ghi Order/ledger/outbox dùng code thực. Chưa đo mạng Internet, quyền ERP thực, Webcake retry, cập nhật frontend hoặc tải kéo dài.

Script tái hiện: `scripts/qa_webcake_load.py`. Kết quả JSON local: `output/webcake-load/results.json`. Không đưa các kết quả này thành bằng chứng Webcake đã gửi thật.

## Đo backend trực tiếp

Mỗi đơn gửi hai lần, thứ tự trộn cố định; worker xử lý đồng thời lúc tiếp nhận.

| Đồng thời | Đơn riêng | Request | Nhận hết | Xử lý hết từ lúc bắt đầu | Request/giây | P95 phản hồi |
|---:|---:|---:|---:|---:|---:|---:|
| 5 | 100 | 200 | 2,369 s | 9,952 s | 84,41 | 0,076 s |
| 20 | 300 | 600 | 5,871 s | 31,469 s | 102,20 | 0,257 s |
| 50 | 600 | 1.200 | 12,181 s | 63,725 s | 98,52 | 1,355 s |

Tổng 1.000 đơn qua 2.000 request: 1.000 receipt, 1.000 ledger được chấp nhận, 1.000 Order. Không có lỗi HTTP, worker hoặc receipt đã xác nhận nhưng không lưu. Receive count bằng tổng request. Doanh số 105.000.000 VND, tổng từng nhân sự khớp phép tính độc lập. Gửi lặp không tăng số đơn/doanh số.

600 đơn cần 63,725 giây để xử lý hết: tốc độ tiêu thụ quan sát khoảng 9,4 đơn/giây trong bài thử có ERP giả lập. Tốc độ nhận request cao hơn tốc độ xử lý nghiệp vụ; tăng burst tạo hàng chờ. Không dùng 102 request/giây làm cam kết nhận 102 đơn mới/giây bền vững.

## Đo qua gateway hiện hành

100 đơn mới, 20 request đồng thời, 20 kết nối cùng IP gửi: 6 HTTP 202; **94 HTTP 429**. Sáu đơn đã nhận đều được xử lý, tổng tiền 500.000 VND khớp chủ sở hữu; không có đơn được trả 202 mà thiếu inbox. 94 đơn còn lại chưa vào CRM, không được tính là thành công hoặc mất sau tiếp nhận.

Nguyên nhân: `limit_req_zone $binary_remote_addr ... rate=30r/m` cùng `burst=5 nodelay`. Khóa hạn mức theo IP, không theo tài khoản Webcake; nhiều tài khoản cùng IP không có hạn mức riêng. Luồng qua tunnel có thể gom nhiều yêu cầu vào cùng IP gateway nhìn thấy; chưa đo điều đó qua Internet.

**Kết luận:** chưa phù hợp để bật hàng loạt tài khoản. Điểm chặn đầu tiên là gateway 30 request/phút/IP, không phải kết quả cộng doanh số. Chưa xác minh Webcake tự giao lại sau 429 nên không thể cam kết không bỏ sót toàn luồng.

## Thứ tự xử lý tiếp

1. Thiết kế lại hạn mức tiếp nhận phù hợp nhiều kết nối, vẫn chặn request không hợp lệ; không chỉ bỏ giới hạn toàn bộ hoặc tin header client tự khai.
2. Kiểm chứng giao lại thực tế khi 429/5xx/timeout, đối chiếu số nhận với Webcake; cần phương án bù nếu nguồn không gửi lại.
3. Đo ERP permission thực và worker dưới tải kéo dài; tăng năng lực xử lý chỉ sau khi kiểm tra khóa/order identity và restart. Theo dõi tuổi receipt chờ, không chỉ số request nhận.
4. Đo lại toàn luồng qua HTTPS ổn định và frontend, cùng thử tải lớn hơn theo bậc. Chưa sửa gateway hoặc triển khai thay đổi runtime trong đợt đo này.
