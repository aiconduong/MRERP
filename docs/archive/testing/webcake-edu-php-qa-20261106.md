# EDU books PHP — QA local 06/11/2026

## Đã kiểm chứng

- 76 tests đạt trên database QA riêng: team mapping, generic mapping, dynamic page, webhook, blacklist. Bộ mới kiểm giá sách PHP/Shipping COD, Freeship, giá thay đổi, thiếu ship, không suy generic combo thành sản phẩm, tiền tệ mâu thuẫn, cấu hình thiếu/hỏng, đọc lại config, quyền API mapping, chống trùng xuyên page và replay ba lần chỉ một đơn.
- Giá 699 PHP + 80 PHP ship được lưu riêng; Order.value VND null. Thống kê đếm một đơn nhưng không cộng 699 vào VND, sales_partial=true. Combo 1199 giữ giá một lần; chỉ ghi nhận sau khi xác định sản phẩm.
- Frontend build đạt. Docs checker và diff whitespace đạt. File private được Git ignore.
- Backend/worker/Beat/webhook-worker cùng image a0585782b6801d8b6580eb9107fcd39b6b6d24c379aa0a323bc157eb64b15d84. Runtime đọc books_php_v1/PHP/version 1 từ file Team. Frontend cổng 4173 HTTP 200. Pull container exited.
- Backup DB/config trước triển khai tại config-private/backups/webcake-edu-20261106. Hash trước/sau không đổi: Order 68, OrderLine 70, SheetDay 16, SourceOrder 11, ReportOrder 8, ReportBinding 3, Inbox 14, CampaignCoverage 4525, CpqcPolicy 4. Tổng ledger accepted vẫn 8 đơn / 1.780.000 VND.

## Chưa nghiệm thu

Chưa có POST thật từ form sách trên ladi giả. Không đặt đơn, không gửi form trên link chạy ads thật. Chưa chứng minh Webcake giao lại hoặc độ trễ hiển thị end-to-end cho form sách. Chuỗi Combo 2 Books không có danh tính bộ sách giữ pending; cần xem payload thật, không tự suy từ tên trang. PHP chưa quy đổi VND. Không tuyên bố mọi form hoặc tải production đã được hỗ trợ.

Không migration/reset hoặc xử lý lại đơn cũ trong đợt này. Test giả ở QA không đưa vào số liệu local nghiệp vụ.
