# CPQC chỉ lấy dữ liệu chi phí — 13/11/2026

Theo yêu cầu thu gọn dữ liệu nghiệp vụ giống Apps Script và cập nhật [ADR-0037](../../decisions/0037-insights-only-backend-collection.md).

## Thay đổi và giới hạn

Các job `insights_only` không truyền metric chuyển đổi ở operation gộp, không yêu cầu `actions`, `action_report_time` hoặc `use_unified_attribution_setting` ở các trang Insights. Giữ ID/ngày/tiền tệ, kiểm metadata, quyền và source revision. Luồng Campaign đầy đủ không thay đổi. Dữ liệu lượt đăng ký không được lấy có giá trị null, không ép về 0; snapshot/job ready đã thu thập trước đó được giữ.

Đây là giảm payload CPQC, chưa phải tối ưu số request. Reader vẫn gọi metadata/kiểm quyền và sử dụng pacer hiện hành; không tuyên bố tốc độ tương đương Script hoặc toàn chu kỳ đã nhanh hơn.

## Kiểm chứng

- Collector/combined reader/selective/employee: 111 test, 109 thành công, 2 test cần PostgreSQL được bỏ qua ở SQLite.
- Reader boundary/current month/pacer/Ads identity: 31 test thành công. Reader không có thay đổi mã production; test HTTP mTLS đầy đủ trên máy Windows không chạy được do thiếu bộ chứng thư `/run/tls`, không coi đó là test đã đạt.
- Sheet history và bảng chi phí: 39 test thành công; tổng và lịch sử không bị ảnh hưởng.
- API thật đọc cùng một tài khoản/ngày bằng cả query cũ có chuyển đổi và query mới chỉ chi phí: số tiền khớp từng campaign/ngày; query mới không có trường chuyển đổi. Probe không công bố và không thay snapshot. Nguồn có cập nhật so với snapshot cũ được phân biệt với chênh lệch giữa hai cách gọi. Bằng chứng và số tiền lưu riêng ngoài Git.
- Triển khai overlay riêng từ đúng base backend/worker đang chạy; sao lưu CRM trước thao tác. Worker được chuyển khi không có job queued/running/ready. Backend health đạt, hash mã worker khớp manifest; lịch vẫn bật.
- Reader, beat và database giữ nguyên container ID. Một deployment frontend khác xảy ra đồng thời; kiểm tra phát hiện frontend đổi image, bản này không ghi đè hay rollback frontend đó.

Không đổi danh sách tài khoản, số mốc chạy, khoảng ngày, tỷ giá, nhận diện nhân sự, doanh số hoặc cơ chế giới hạn nguồn.
