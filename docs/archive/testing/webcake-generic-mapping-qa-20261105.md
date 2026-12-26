# QA mapping Webcake dùng chung — 05/11/2026

## Bằng chứng thật

Một cấu hình API LINHTX, endpoint/khóa giữ nguyên. Mapping nguồn `fields` sang đầu ra `fields`. Không đọc API danh sách để thay webhook.

| Đơn | Cấu trúc | Kết quả | Nhận → xử lý |
|---|---|---|---|
| #020 | radio là combo, checkbox là màu, select là size | Combo 129.000 VND + ship 25.000; nguồn 10.000/0; giữ chờ thiếu sản phẩm cụ thể | 0,310 giây |
| #021 | radio_input_2 là size; product/currency có sẵn ở form mẫu cũ | Accepted 350.000 VND, ship 0; đúng LINHTX | 1,040 giây |

#020 nhận 09:33:54.536349 UTC; #021 nhận 09:36:13.330808 UTC. Đây là hai mẫu thật, không phải cam kết độ trễ cho mọi lượt. Bảng đang mở đã hiện 1.780.000 tổng kỳ và 1.400.000 ngày 05/11; chưa đo được thời điểm paint để công bố độ trễ hiển thị.

Phát lại kỹ thuật payload #020/#021 mỗi đơn hai lần qua HTTP API CRM: cả bốn trả duplicate=true. Tổng trước/sau replay giữ 8 đơn/1.780.000. Đây **không phải** bằng chứng Webcake giao lại. Nút Đồng bộ lại của Webcake báo thành công cho #021 nhưng receipt vẫn receive_count=3 (lần thật + 2 replay kỹ thuật). #015 cũng chưa có POST mới, receive_count=1; không bổ sung lựa chọn từ màn hình vào payload cũ.

Các probe trước cấu hình cuối (#017–#019) không được cộng tiền; #018 từng bị từ chối kiểu dữ liệu khi đang kiểm chứng chiều mapping, sau đó xuất hiện trong inbox qua lượt nguồn giao tiếp. #019 chứng minh fields là object qua vị trí variations tạm thời; cấu hình tạm đã thay bằng fields→fields.

## Kiểm thử và bảo toàn

64 kiểm thử PostgreSQL QA đạt: parser, giới hạn fields, currency mâu thuẫn, combo mơ hồ, size không là combo, sản phẩm chưa rõ, chống gửi lại, enrichment pending, quyền mapping và hồi quy webhook/blacklist/page động. Migration dry-run không phát hiện thiếu. Build frontend đạt (còn cảnh báo bundle size hiện hữu).

Backup tại config-private/backups/webcake-generic-20261105 (ngoài Git), có dump DB/config/image cũ. So hash dữ liệu trước/sau, loại duy nhất đơn thử #021 mới: Order 67, OrderLine 69, SheetDay 16, source orders 10, report orders 7, bindings 3, coverage 4.502, policy CPQC 4 — **đều không đổi**. Pull dùng token đăng nhập vẫn tắt.

## Chưa nghiệm thu

- #015 chưa được Webcake giao lại đủ fields; không khôi phục bằng payload tự dựng.
- Form chỉ gửi “váy” không đủ định danh sản phẩm xuyên page. #020 chưa cộng tiền, đúng quy tắc đã chốt; chưa tuyên bố mọi form tự ghi nhận.
- Chưa có bằng chứng nút Đồng bộ lại gọi webhook; không yêu cầu người dùng lặp thao tác này.
- Chưa đo tải lớn, restart đồng thời với POST thật hoặc thời gian hiển thị chính xác; QA kỹ thuật không thay chứng cứ thực tế đó.
