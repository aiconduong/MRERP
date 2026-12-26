# Webcake: nhập bù trước mốc kết nối — 11/11/2026

## Phạm vi

Theo xác nhận trực tiếp: nhập lịch sử EDU ngày 01–10/11/2026, nhận nhân sự qua `radio_input_3`, chống trùng; giữ tỷ giá đã cấu hình 400, chưa áp 90%, không thay CPQC. Thực hiện theo [ADR-0065](../../decisions/0065-webcake-pull-pilot.md) và [contract CRM](../../architecture/crm-contract.md).

## Đã triển khai

- Bổ sung cặp ngày bắt đầu/kết thúc cho lượt kiểm tra lịch sử, tối đa 31 ngày; quyền ghi Team được kiểm tra tại API và worker.
- Đọc mã Ads ở cả `fields.radio_input_3` và `fields.radio.radio_input_3`. Mã mâu thuẫn, khác Team, nhân sự không còn hợp lệ hoặc khác chủ page hiện có không được tự gán lại.
- Xem trước không tạo page/nhân sự. Khi nhập, mã xác định duy nhất có thể tạo liên kết nội bộ với Employee UUID hiện có; không cấp thêm khóa API công khai.
- Lượt lịch sử đầy đủ được phép công bố trước mốc bắt đầu nhận webhook. Không đổi mốc kết nối, không cho payload webhook tự vượt mốc bằng một cờ lịch sử.
- Báo cáo, freshness và chi tiết doanh số đọc được các dòng lịch sử đã công bố. Giữ kiểm tra trùng nguồn, khách/ngày, tổng Sheet, blacklist và chuẩn hóa giá.
- Loại page QA theo danh sách đã xác minh; không suy ra dữ liệu thật chỉ từ mã nhân sự hợp lệ.

## Kiểm thử

Database QA riêng; không dùng database đang phục vụ app cho kiểm thử tự động.

| Kiểm tra | Kết quả |
| --- | --- |
| History, attribution, reporting, revenue trace, shared Ads, Team, webhook | 87 ca đạt |
| FX, report integrity, snapshot, Webcake preview, daily report | 59 ca đạt |
| OpenAPI `spectacular --validate --fail-on-warn` | Đạt |
| Kiểm tra tài liệu và diff | Đạt tại thời điểm bàn giao |

Các ca bao gồm nhập trước mốc kết nối, replay chỉ một đơn, Sheet overlap, mã Ads mâu thuẫn, thu hồi quyền sau preview, nhân sự mới có mã hợp lệ, giả cờ lịch sử, giữ CPQC và tỷ giá trong báo cáo.

## VPS và bảo toàn dữ liệu

Image CRM `mrecrm-vps:history-backfill-20261111`, xây trên image CRM đang chạy `blacklist-list-20261111`; chỉ thay bảy module thuộc phạm vi trên. Đã sao lưu CRM trước cập nhật. Chỉ cập nhật CRM backend, Webcake webhook worker và history worker. Không triển khai frontend trong tác vụ này; không khởi động lại Facebook worker, beat hoặc reader.

So sánh hash từng bản ghi đã có trước/sau cho Order, ledger Webcake đã accepted, cấu hình tỷ giá, SheetDay, SheetCostSnapshot, AdCost và liên kết báo cáo: không đổi. Tổng chi phí, số dòng và chỉ số website của các snapshot Facebook đã công bố trước triển khai: không đổi. API báo cáo thực trả HTTP 200, tỷ giá EDU 400 và tổng đơn/doanh số bằng ledger đã có.

Bản sao lưu và bằng chứng vận hành nằm ngoài Git. Bảng đối chiếu theo người/ngày được xuất trong `tmp/webcake-history-fix-20261111/doi-chieu-EDU-01-10-11.csv`; đây là đối chiếu tổng, chưa phải kết luận trùng từng đơn. Sheet có hệ số 90%; CRM theo xác nhận mới chưa nhân hệ số này.

## Chưa hoàn tất dữ liệu thật

Lượt quét thực ngày 01–10/11 đã hoàn thành 48/48 dòng qua hai trang API; toàn bộ thuộc page TEST/QA đã xác minh. `can_import=false`, không nhập lại các dòng này. Lượt đầu gặp lỗi đọc tạm thời, resume hoàn thành và không tạo ledger.

Phiên Webcake được kiểm tra chỉ hiển thị 19 page thử, không có page được chia sẻ. Khóa đọc hiện cấu hình chưa trả lịch sử các page EDU thật. Kết quả này không chứng minh lịch sử EDU không tồn tại: nó chỉ xác nhận giới hạn của quyền đọc đang có.

API receiver mà EDU gắn ở Webcake là Webcake gửi đơn mới vào CRM, không phải credential đọc lịch sử ngược lại. Cần xác minh một credential đọc Webcake có quyền trên các page EDU thật rồi chạy lại lịch sử. Chưa tuyên bố đã nhập đủ ngày 01–10, khớp Sheet hay xác minh API key mới tương thích endpoint lịch sử.
