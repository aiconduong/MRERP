# Khôi phục đơn Webcake và dọn TEST/QA — 11/11/2026

## Phạm vi

Theo xác nhận người dùng: đọc `fields.radio.radio_input_3`, xử lý lại đơn chờ, triển khai VPS; dọn dữ liệu thử ở cả local và VPS. Không sửa giao diện, công thức CPQC, Sheet hoặc dữ liệu Webcake bên nguồn. Hợp đồng tại [CRM contract](../../architecture/crm-contract.md), quyết định tại [ADR-0068](../../decisions/0068-webcake-employee-connections.md).

## Nguyên nhân và sửa

- Receiver cũ chỉ đọc alias `fields.radio.ads`; payload thật dùng `radio_input_3`. Đọc cả hai, xung đột giữ kiểm tra. Tự gắn page chưa có ledger với một mã Ads hợp lệ trong Team, làm mới quyền ERP và ghi audit; khôi phục inbox hiện hữu, không giả lập delivery mới.
- Blacklist hợp lệ có 1.996 mục nhưng file mode0600 thuộc root, worker UID1001 không đọc được. Sửa ownership trên VPS; atomic replacement giữ ownership và quyền riêng tư. Không thay nội dung hoặc bỏ kiểm tra blacklist.
- Lựa chọn combo sách kèm dụng cụ dùng dấu `:` hoặc `(` sau COMBO nên regex cũ bỏ sót. Mở rộng cú pháp, giữ nguyên parser giá PHP/shipping và cơ chế giữ giá chưa rõ.

## Kết quả đợt khôi phục

Danh sách đóng băng có 177 receipt (174 ban đầu và 3 phát sinh trước khi chốt). Tất cả đã nhận được nhân sự; 143 accepted, 33 suspected_duplicate, 1 invalid_customer_phone. Các khoản giữ lại chưa cộng doanh số, chưa tự quyết định là đơn trùng thật hay đơn mua thêm.

| Nhân sự | Đơn được cộng từ đợt khôi phục | Doanh số VND |
| --- | ---: | ---: |
| LINHTX | 50 | 22.092.980 |
| VIETEDU | 28 | 13.449.216 |
| LUYENEDU | 23 | 9.757.766 |
| TRUNGHM | 19 | 8.095.718 |
| TRUONGEDU | 11 | 5.105.942 |
| DATNT | 7 | 3.228.974 |
| DIEPEDU | 5 | 2.409.890 |
| Tổng | 143 | 64.140.486 |

Dùng chính sách hiện hành: tiền hàng cộng ship, 398VND/PHP. Không phải toàn bộ doanh số tháng. Đơn mới vẫn tiếp tục vào sau mốc đối chiếu.

API báo cáo thật với context ERP mới trả200; từng nhân sự/ngày10–11/11 khớp tổng ledger độc lập trong transaction repeatable-read. Lần chốt này toàn báo cáo có147 đơn/66.160.734VND, gồm4 đơn mới ngoài đợt khôi phục; CPQC375.084.412,5VND. Không có overlap Sheet trong các ô này. Hash SheetDay, CpqcPolicy, AdCost và Order nguồn Webcake file trước/sau giữ nguyên. Chạy lại recovery trả rỗng và không đổi ledger của177receipt.

## Dọn dữ liệu thử

Backup CRM trước thao tác. Manifest18page đã thử04–07/11, đối chiếu inventory trước khi nhận đơn thật; có guard ngăn xóa nếu phát sinh mới hoặc chứa mã Ads thật. Không xóa theo tên gần giống.

| Môi trường | Page thử | Receipt | Source | Ledger | Order, gồm10đơn mẫu | Test receipt riêng |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| VPS | 18 | 46 | 43 | 40 | 50 | 2 |
| Local | 18 | 45 | 42 | 39 | 49 | 2 |

VPS bỏ thêm1lượt lịch sử chỉ chứa các page thử. Giữ50Order nhập file của công ty, credential Team và UUID nhân sự. Kiểm tra lại manifest trên cả hai môi trường không còn bản ghi mục tiêu. API màn hình kết nối VPS trả51page thật,0page chưa phân bổ tại mốc kiểm tra; không còn page thuộc manifest. Trình duyệt IAB chưa có phiên đăng nhập nên không xác nhận giao diện sau đăng nhập bằng IAB; đã kiểm endpoint màn hình bằng context quyền lấy mới từ ERP.

## Kiểm thử và triển khai

- 129 test PostgreSQL QA cô lập đạt: attribution, Team scope, webhook, combo, blacklist ownership, reporting, history, replay, ERP lỗi, người không hợp lệ, ngoài scope và giữ số Sheet.
- OpenAPI validation, docs checker (293 Markdown) và git diff check đạt. Không đổi frontend nên không chạy lại lint/build giao diện. CRM API healthy, cả hai worker running/restart0; worker đọc đúng blacklist version3/1.996mục, mode0600 UID1001.
- Không gửi đơn giả vào production, không bật lại polling lịch sử.
- Image cuối `mrecrm-vps:radio3-final-20261111` kế thừa `product-speed-20261111`, giữ tối ưu của chat khác. CRM API và hai worker Webcake dùng cùng image. Facebook worker/beat/reader và frontend giữ nguyên container/thời điểm chạy trong lần triển khai này.
- Backup local nằm trong `config-private/backups/webcake-radio3-20261111-081953`; backup VPS trong thư mục release/backups/webcake-radio3-* và webcake-final-*. Chứa dữ liệu riêng tư, không đưa Git.
- Bằng chứng ngoài Git: `tmp/webcake-radio3-regression-final.log`, `tmp/webcake-radio3-20261111/final-audit.txt`, `verified-report.txt`, manifest và script đối chiếu. Không ghi payload khách hay credential vào tài liệu.

## Phần cần xác minh nghiệp vụ

33đơn nghi trùng cần người phụ trách xác nhận trong chức năng kiểm tra đơn hiện có;1đơn cần sửa số điện thoại từ căn cứ thật. Không tự giữ một đơn trong nhóm hoặc đoán số điện thoại để làm đủ174. Việc phục hồi inbox không chứng minh đủ lịch sử trước ngày kết nối Webcake.
