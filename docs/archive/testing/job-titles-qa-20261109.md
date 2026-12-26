# Vị trí và dòng Ads — QA 09/11/2026

Theo [ADR-0070](../../decisions/0070-job-titles-and-ads-participation.md).

- ERP: 22 kiểm thử đạt (job title, bridge, quyền Team, snapshot).
- CRM: 29 kiểm thử PostgreSQL đạt (vị trí, ranking, service sync, performance). PostgreSQL QA độc lập, không dùng DB local nghiệp vụ.
- Frontend TypeScript/build đạt; cảnh báo bundle lớn có sẵn.
- Docs checker và diff whitespace đạt.
- Backup ERP/CRM và hồ sơ trước đổi tại config-private/backups/job-titles-20261109, ngoài Git.
- Chưa gán hồ sơ: auto-review từ chối danh sách 14 người chưa được người dùng xác nhận đầy đủ. Đang chờ xác nhận danh sách và phân loại các Team khác.
- Backend candidate triển khai ngắn để chuẩn bị bị phát hiện lọc snapshot 7 dòng thành 0 do vị trí đang trống; đã khôi phục image trước thay đổi. Không đổi dữ liệu hồ sơ hoặc nguồn tiền. Không coi bản candidate đã triển khai hoàn tất.
- Cần xác nhận phân loại, triển khai đồng bộ và đối chiếu tổng trước/sau, kiểm tra UI trước khi nghiệm thu local.

## Triển khai sau xác nhận

Người dùng xác nhận danh sách và sửa Phan Anh Thái thành Ads. Đã áp dụng qua service hồ sơ có version/audit: 9 Ads (MRE008, 016, 029, 041, 049, 057, 065, 075, 078), 4 Test (MRE021, 022, 024, 026), HR MRE054. Các Team khác giữ vị trí trống chờ thông tin; không tự gán Kế toán.

- Backup mới: config-private/backups/job-titles-approved-20261109.
- Đã cập nhật backend, worker, Beat ERP/CRM, webhook worker và frontend local; không thay gateway/tunnel.
- Thêm kiểm thử vị trí Ads thắng danh sách UUID bị ẩn cũ: 5/5 bài participation đạt (bổ sung 1 bài so với lần trước).
- Đối chiếu tháng 10 và 11: tổng metrics giữ nguyên, dòng cá nhân từ 8 thành 9; tổng Order và inbox không đổi.
- Kiểm tra UI thật tháng 11: 9 dòng Ads, có Phan Anh Thái và Trịnh Thị Ánh Dương; không có dòng Leader hoặc 4 Test. Layout bảng, các ngày, nguồn và số tiền giữ nguyên.
- Hồ sơ vị trí chỉ phân loại, không cấp hoặc thu hồi quyền CRM/HR.

- Snapshot Ads ERP tháng 10 và 11 đã tự cập nhật đúng generation, không lỗi. Có 7 người có số liệu để hiển thị; Phan Anh Thái và Trịnh Thị Ánh Dương đã được phân loại Ads nhưng chưa có chỉ số nguồn để vào bảng hạng. Không tạo số liệu 0 giả. Hai backend system check đạt.
