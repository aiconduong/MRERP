# Webcake shared Ads pilot — 06/11/2026

## Phạm vi và xác nhận

Thử local theo ADR-0068 với đúng hai page giả đã được duyệt. Không đặt đơn hoặc sửa trang chạy quảng cáo thật. User chỉ cho gỡ liên kết cá nhân cũ khỏi page giả DIEPEDU; LINHTX giữ cả liên kết cũ và shared. Bản cấu hình cá nhân không bị xóa.

Shared key xác thực phạm vi thử; `fields.radio.ads` khai báo mã phân bổ. Đây không phải chứng minh danh tính tài khoản Webcake. Chỉ hai page và hai mã LINHTX/DIEPEDU được bật trong pilot, không tự mở cho toàn EDU.

## Bằng chứng POST thật

| Người | Đơn/page | Tiền hàng | Ship | Nhận → xử lý | Kết quả |
|---|---|---:|---:|---:|---|
| LINHTX | #032 / a6605d11-3e17-4887-a620-ef219ded72fa | 699 PHP | 80 PHP | 0,598 s | accepted; old connection + shared cùng gửi, một Order |
| DIEPEDU | #003 / f4ca30be-658c-4a08-b811-604857570a37 | 1199 PHP | 0 PHP | 1,041 s | accepted qua shared, một Order |

LINHTX nhận 10:56:35 UTC, DIEPEDU nhận 10:56:26 UTC. Audit `webcake_webhook.received` ghi `transport_mode=shared_ads_pilot` cho cả hai. Payload radio có `ads=LINHTX` hoặc `ads=DIEPEDU`, cùng trường lựa chọn sách `radio_input_2`.

Webcake vẫn gửi giá cấu trúc 350000/ship 0 của mẫu cũ. Bộ chuẩn hóa dùng giá combo PHP theo quy tắc đã duyệt và giữ cảnh báo chênh lệch; không đổi giá cấu trúc thành doanh số.

## Chống trùng và số liệu

- Phát lại kỹ thuật payload đã nhận hai lần/đơn qua endpoint hiện hành: đều trả duplicate=true, cùng receipt. Không coi đây là thao tác giao lại từ Webcake.
- LINHTX có bằng chứng giao trùng thực tế từ hai cấu hình: lần thứ hai qua shared được nhận diện duplicate. Không gỡ cấu hình cũ LINHTX.
- Sau replay: #032 receive_count=4, #003 DIEPEDU receive_count=3; mỗi đơn vẫn một Order và một WebcakeReportOrder.
- Tổng PHP LINHTX: 8 đơn/7592 PHP → 9 đơn/8291 PHP. Tổng VND cũ 8 đơn/1780000 VND không đổi.
- Tổng PHP DIEPEDU: 1 đơn/1199 PHP → 2 đơn/2398 PHP.
- Bảng Thống kê đã mở tự hiện ngày 06/11: LINHTX 9 đơn/3350393,1 VND; DIEPEDU 2 đơn/969031,8 VND. Không bấm Làm mới. Tỷ giá hiện hành 404,1 VND/PHP; ship không cộng vào doanh số.
- Chưa đo riêng độ trễ giao diện từ lúc công bố; thời gian trên chỉ từ inbox nhận đến xử lý.

## Kiểm thử và triển khai

- 52 kiểm thử routing/dynamic/webhook/team mapping passed trước bổ sung audit transport.
- Chạy lại module shared Ads sau bổ sung audit: 15 tests passed (gồm test kế thừa).
- Backup DB/config trước triển khai; image trước thay đổi giữ tag `before-shared-ads-20261106`. Không migration/reset.
- Backend/worker/webhook worker triển khai image c9f196b0b905ff222f5355a0e2b0be29cc5a56936cf8c16d0fc7a6e4cd5a7b3a. Pull bằng token vẫn tắt.
- Cấu hình API phải kiểm tra lại sau lưu: các cặp mapping thêm mới từng hiện trống khi nhập bằng công cụ DOM; nhập qua thao tác trình duyệt rồi POST thật xác minh đủ mã đơn, ngày, page, fields và tiền.

## Giới hạn

Chưa nghiệm thu production, toàn bộ tài khoản EDU hay khả năng chịu tải. Tunnel local có thể mất kết nối và preview có thể hết hạn; không tuyên bố vận hành lâu dài chỉ dựa trên hai đơn. Các lỗi phục hồi/đồng thời đã ghi trong audit EDU trước đó không được coi là đã sửa bởi pilot này.
