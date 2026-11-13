# Webcake trong Thống kê thường — 04/11/2026

- Migration 0026 bổ sung; backup DB và cấu hình private trước triển khai.
- Thực tế: pull Webcake hoàn tất, 3 dòng nguồn; chỉ #003 được công bố: ngày 04/11, LINHTX, 1 đơn, 350.000 VND giá thử. Kéo lại vẫn 1 bản ghi accepted, revision 1 và 1 publication.
- UI kiểm chứng URL Thống kê thường không webcake_test, đúng ngày 04/11 hiển thị 1 và 350.000. CPQC giữ 3.785.775 ngày 04/11, tổng kỳ LINHTX 20.482.612,5.
- Test tự động: đơn nguồn UUID mới tăng count và giá thử; cùng UUID không tăng; cutover thay Sheet không cộng chồng; ngày cũ giữ nguyên; Draft/unknown/wrong page/permission loss/incomplete scan không ghi nhận sai. API thường và URL preview cũ cho cùng 1/350000.
- Các test Webcake mới qua trên PostgreSQL QA. Bộ CPQC/ranking/integrity có một failure sẵn ở image trước thay đổi: test_unassigned_money_is_retained_without_exposing_campaigns đòi hiển thị dòng chưa phân bổ dù giao diện đã được yêu cầu ẩn; tổng tiền assertion vẫn qua. Không sửa test này trong đợt Webcake.
- Chưa tạo đơn khách mới trên Webcake để nghiệm thu nguồn thật thứ hai; tình huống thêm đơn kiểm bằng fixture giả. Auto pull 5 phút, UI kiểm phiên bản 30 giây; cần máy/Docker và token hợp lệ.

## Chuyển giá nguồn theo yêu cầu mới nhất

Đã backup DB/config trước sửa; không migration schema. API thật #002 và #003 cùng page đã ghim, mỗi total_price 10000 và shipping_fee 0; currency trống dùng VND đã xác minh theo giao diện trang. #003 giữ ID, revision tăng 1 → 2 để sửa 350000 → 10000 có audit; #002 thêm một bản ghi 10000. Pull lại giữ tổng accepted=2, sales=20000, revision không tăng tiếp. UI Thống kê thường ngày 04/11 hiển thị 2/20000 và nhãn Giá nguồn. 25 test Webcake qua trên PostgreSQL QA, gồm đổi policy một lần, chống lặp, currency khác, thiếu/phí ship chưa xác minh và conflict giá sau chuyển.
