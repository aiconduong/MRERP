# Kiểm thử tải local trên bản sao

Được người dùng cho phép chạy chung máy local ngày 07/11/2026 sau khi đã nêu giới hạn RAM. Project riêng `mrerp-load100`, network internal, volume database riêng; không mount `.env`, secret Reader, Webcake hoặc volume dữ liệu thật. PostgreSQL QA chứa `qa_erp` và `qa_crm` phục hồi từ pg_dump chỉ đọc; không gọi Meta/Webcake thật.

## Phạm vi

- 100 phiên HTTP độc lập, dùng quyền của 8 tài khoản có thật trong bản sao, không phải 100 tài khoản khác nhau. Session được cấp trong QA để đo request đã đăng nhập; chưa đo login/OIDC/Keycloak hoặc render trình duyệt.
- Mix: 40% báo cáo performance, 30% campaign report, 20% cost details, 10% kiểm tra phiên; thời gian suy nghĩ 1–3 giây. Kỳ tháng 10/2026 là kỳ có dữ liệu lịch sử trong bản sao dùng cho bài này, không thay quy tắc lấy Meta tháng hiện tại.
- `background.py` chạy task lấy campaign thật với adapter Meta giả lập, 200 campaign mỗi lượt và công bố snapshot; mỗi vòng nhận/xử lý 3 đơn Webcake giả vào ledger qua code thật. Dùng Team/page tổng hợp riêng; không dùng khóa thật. Không chạy Beat hoặc replay queue thật.
- Đây là tải nền đồng thời tuần tự trong một process QA, chưa tái tạo toàn bộ concurrency/126 tài khoản, rate limit bên Meta, Reader mTLS hay các tình huống webhook Internet mất kết nối.
- Hai API dùng Gunicorn từ image candidate nhưng Identity ở chế độ test. Không tuyên bố production đã nghiệm thu từ kết quả này.

## Bảo vệ app đang chạy

Giới hạn cgroup CPU/RAM, swap bị chặn theo memory limit. Theo dõi API phiên thật mỗi khoảng 5 giây, dừng nếu lỗi/độ trễ trên 1.5 giây hoặc Windows dưới 350 MiB trống ba mẫu liên tiếp. Chỉ theo dõi endpoint này không chứng minh mọi màn hình đều không chậm; khi có phản ánh của người dùng phải ngừng tải.

Dump và session nằm trong `backups/load100-20261107` và `tmp/load100` đã bị Git ignore; không đưa file session/cookie/dump vào báo cáo. Chỉ công bố thống kê tổng hợp. Không chạy các script setup/background vào database ngoài tên QA được chốt trong guard.

## Hạn chế sizing

Giới hạn CPU từng container không tương đương chính xác một VPS có tổng số core đó. Máy thử là Docker Desktop 12 logical CPU dùng chung các app khác, database nằm trên volume local; không suy VPS nhà cung cấp bất kỳ có cùng IOPS/CPU. Bài ngắn đánh giá nút thắt, không thay soak test 30 phút hay tải production 100 người.
