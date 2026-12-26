# Kiểm chứng chuyển đồng bộ Facebook lên VPS — 10/11/2026

Phạm vi theo [ADR-0072](../../decisions/0072-facebook-sync-vps-single-owner.md). Không thay code nghiệp vụ Facebook, quyền hoặc công thức; chỉ triển khai và cấu hình dịch vụ.

## Đã kiểm chứng

- Backup CRM local và VPS trước chuyển; archive VPS đọc được bằng `pg_restore --list`. Không restore database local đè VPS.
- Schedule local tắt qua service có audit, collection được giữ checkpoint. Beat dừng trước worker; worker dừng ấm trước reader. Cả ba container dừng, restart policy `no`.
- Compose local mặc định không bao gồm ba dịch vụ; chỉ xuất hiện khi bật profile phục hồi rõ ràng. VPS có đúng một worker, một beat, một reader.
- Reader thật trả status thành công, source revision khớp bản cũ; fresh automation context đúng Leader và một Team. Token, mTLS và giới hạn read-only giữ nguyên.
- Isolation check trên API và worker đạt: không mount token Meta/Docker socket; chặn kết nối Meta/Internet/host trực tiếp. Reader không mở cổng công khai.
- Runner Celery đọc lại lịch thực tế chỉ gồm `dispatch_collections` và `run_schedules`. Worker/beat sau sửa namespace cấu hình khởi động ổn định; không còn lỗi assertion.
- Nhiều snapshot lấy mới trên VPS đã công bố. Evidence ghi tiền nguồn bằng tổng CampaignDay lưu và chênh lệch 0; đối chiếu CPQC tổng Team chênh lệch 0. Số tiền đã phân bổ và chưa phân bổ được kiểm riêng.
- Toàn bộ dòng CampaignDay tồn tại trước chuyển giữ nguyên fingerprint; nguồn, tài khoản, chính sách CPQC, đơn hàng và Sheet giữ nguyên fingerprint. Số dòng snapshot mới tăng.
- Tab Quảng cáo và bảng sản phẩm trước đó cùng Team/kỳ khớp tổng và từng dòng qua toàn bộ các trang bằng dữ liệu thật. Bằng chứng UI lưu riêng ngoài Git.
- Một deploy Webcake diễn ra trong lúc kiểm chứng. Collector modules trong API mới và worker hiện tại có hash bằng nhau; ghim riêng image worker/beat bằng `FACEBOOK_CRM_VPS_IMAGE`, không cần ngắt collection để đổi image Webcake.

## Giới hạn kết luận

Theo yêu cầu theo dõi tiếp của người dùng, đợt selective đầu tiên đã hoàn tất toàn bộ tài khoản được chọn. Kiểm tra sau hoàn tất: từng snapshot nguồn bằng tiền lưu, tổng chi tiết sản phẩm bằng tổng đã phân bổ, phần chưa phân bổ khớp và tổng Team chênh lệch 0. Local vẫn tắt cả ba dịch vụ, restart policy `no`. Bằng chứng `completed-batch-check.json` lưu riêng ngoài Git.

Người dùng chọn đợi đợt đang chạy, không tạo thêm lượt full. Vì vậy không tuyên bố đã cập nhật toàn bộ tài khoản/ngày của cả cấu hình: `money_check` còn báo coverage chưa đầy đủ dù chênh lệch tiền 0 và không có thiếu policy. Các mốc lịch tiếp theo vẫn được giữ. Không khẳng định dữ liệu Facebook bằng Google Sheet hoặc bao gồm tài khoản ngoài cấu hình.

Bằng chứng riêng tại `output/facebook-vps-20261110/`: baseline, fingerprint bảo toàn, publication evidence, hash collector, ảnh và kết quả so UI. Không đưa dữ liệu thật hoặc credential vào Git. Hướng dẫn dừng/rollback tại [runbook](../../operations/facebook-vps.md).
