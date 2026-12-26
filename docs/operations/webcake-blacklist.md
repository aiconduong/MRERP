# Vận hành blacklist Webcake local

> Lệnh `manage.py` trong file này thuộc bản Django đã xóa ([quyết định](../decisions/20261226-bo-django.md)). Mã hiện hành ở `apps/node-backend`.

Theo [ADR-0066](../decisions/0066-webcake-file-blacklist.md). Trong Quản lý đơn hàng, CEO/Kế toán mở **Blacklist** để tìm, thêm/nhập số hoặc bỏ chặn. File TXT mỗi dòng một số; luôn xem trước, sửa dòng lỗi, nhập lý do rồi lưu. Conflict 409: tải lại phiên bản mới, không tự ghi đè. Không dùng Excel mở rồi lưu lại số điện thoại dạng số vì có thể mất số 0 đầu.

File chuẩn `config-private/webcake/phone-blacklist.json`; các bản trước `phone-blacklist.vN.json`. Cấu trúc mẫu chỉ dùng dữ liệu giả:

```json
{"version":1,"entries":[{"phone":"0900000001","blocked":true,"reason":"QA"}],"audit":[]}
```

File thiếu/hỏng: webhook vẫn lưu inbox, worker báo `blacklist_unavailable`, thử lại sau 60 giây; không công bố tiền. Khôi phục bản trước hợp lệ bằng atomic replace trong thư mục mount. Giữ bản hỏng để điều tra, ghi lý do vận hành. Đơn đã loại do blacklist không tự được cộng khi bỏ chặn: mở **Cần kiểm tra → Webcake → Đã loại → Kiểm tra lại**. Đơn đã “Loại trùng” không tự mở lại.

Khởi tạo lần đầu: export cột A tab `sdt`, giữ nguyên chuỗi, đọc số dạng khoa học bằng Decimal nếu ô thực sự là số nguyên, không suy số 0/mã quốc gia. Kiểm tra file private `sdt-import-preview.json` trước khi chạy `python manage.py initialize_webcake_blacklist <private-preview-path> --reason <reason>`. Lệnh từ chối ghi đè file đã có. Không đưa dữ liệu thật vào Git.

Triển khai local dùng compose.yaml + compose.crm.yaml + compose.webcake-test.yaml + compose.webcake-sync.yaml. Chỉ recreate CRM backend, webhook worker và frontend; không restart tunnel để tránh đổi URL. `webcake-sync` phải dừng và config pull `enabled=false`. Gateway chỉ public POST receive; các API quản trị không được proxy.

Backup đợt 04/11 nằm trong `backups/webcake-blacklist-20261104/` (private). Rollback: dừng webhook worker; dùng image `mrerp-webcake-sync:before-blacklist`, `mrerp-frontend:before-blacklist` và config trước đó. Không chạy code cũ để nhận đơn mới không qua blacklist; giữ worker dừng, giữ mọi inbox đã nhận, sau đó forward-fix/reprocess có kiểm soát. Migration bổ sung giữ lại, không reset DB. Không xóa receipt để “thử lại”.

Đơn #008 đang chờ kế toán xác minh theo yêu cầu người dùng; không tự giữ hoặc loại. Theo dõi gateway trace → inbox → ledger → Order → version báo cáo. `202 received` chỉ chứng minh đã lưu, không phải đã cộng tiền.

## Danh sách đen theo Team từ Sheet — ADR-0125

Theo [ADR-0125](../decisions/0125-team-blacklist-from-sheet.md). Trước khi dùng: bật Google Sheets API cho dự án của khóa đọc, chia sẻ file quyền Người xem cho email service account hiện ở màn Sheet. Leader/CEO mở Cấu hình kết nối → Team → Sheet, chọn **Danh sách đen**, dán link tab `sdt` (đúng `gid`), bấm Lưu. Mỗi tháng mới dán link file tháng đó; nguồn cũ tự tắt.

Tình trạng `blacklist_guard`: lần đọc rỗng hoặc mất quá nửa số, CRM giữ danh sách cũ. Kiểm tra tab trên Sheet rồi đợi lượt đọc sau (10 phút).

Hồi tố (chỉ khi người dùng duyệt, sau khi danh sách đã đọc xong; chỉ tháng hiện tại):

```bash
./dc exec crm-backend python manage.py apply_team_blacklist --team <team-uuid> --from <YYYY-MM-01>
./dc exec crm-backend python manage.py apply_team_blacklist --team <team-uuid> --from <YYYY-MM-01> --commit
```

Lần đầu chỉ chạy thử và đưa người dùng xem số đơn/tiền theo ngày. Lệnh không in số điện thoại. Chạy lại không đổi gì. Sau khi ghi, báo cáo tự tính lại vì revision đơn thay đổi.

## Khởi động lại local — 05/11/2026

Gateway và quick tunnel có `restart: unless-stopped`, giống worker webhook. Sau khi Docker khởi động lại vẫn phải kiểm tra cả ba dịch vụ, không suy từ worker chạy rằng Webcake có thể gửi tới CRM. Nếu dịch vụ đã bị dừng chủ động, chạy lại đúng hai service `webcake-test-gateway webcake-test-tunnel` bằng bộ compose ở trên; không bật `webcake-sync`.

Quick tunnel có thể cấp URL khác sau restart. Đọc URL hiện hành từ log tunnel, kiểm tra POST thiếu khóa trả 401 từ CRM, rồi cập nhật riêng API URL trong cấu hình form Webcake đã gắn với trang. Giữ header và mapping; lưu cả liên kết API lẫn cấu hình form. Không lưu ảnh chứa khóa. Đây chưa phải giải pháp HTTPS cố định; restart policy không bảo đảm URL cũ còn hoạt động.

Phát lại payload đã nhận là kiểm thử kỹ thuật chống trùng, không chứng minh Webcake gửi mới. Nghiệm thu đơn mới cần dấu vết gateway → inbox → ledger → báo cáo. Đơn giữ vì nghi trùng không được tự duyệt để đạt số nghiệm thu.
