# Đọc lịch sử MR QUÝ’s Group — 12/11/2026

## Phạm vi và nguồn

Theo [ADR-0065](../../decisions/0065-webcake-pull-pilot.md), đọc Webcake bằng GET, không thay đổi page, form, kết nối, publish hoặc gửi đơn thử. Kỳ Việt Nam 01–10/11/2026; PHP400 và CPQC giữ nguyên. Người dùng yêu cầu giữ riêng đơn hủy/hoàn, chưa cộng.

Credential hiện hữu thấy workspace MR QUÝ’s Group (`102285`). Reader cũ chọn workspace cá nhân (`144218`). API `form_data/all` ở workspace thật trả rỗng, nhưng `pages/page/{uuid}/form_data` trả đơn thật. Danh sách `pages/all` có 28 page, khớp 8 trong 76 page EDU đã có trước lượt nhập. Ba page ngoài danh sách thử trực tiếp đều trả403 (một page timeout lần đầu, retry trả403): chưa kết luận toàn bộ 68 page còn lại đều403 hoặc không tồn tại.

Quét đầy đủ từng page: **588 đơn**, không trùng UUID hoặc khóa page/display ID; ngày01/11 có53. Mã radio: LINHTX532, LUYENEDU56. Ngày nguồn được chuyển UTC → Asia/Ho_Chi_Minh trước kiểm khoảng. Manifest và payload tối thiểu nằm trong staging private trên VPS, không đưa dữ liệu khách/token vào Git.

## Nhập và giới hạn

Run `5b533a4f-4494-4c09-95fa-fab66c04bc48` xử lý588/588 dòng:

| Kết quả trước đối chiếu Ads/blacklist/trùng khách | Số đơn |
| --- | ---: |
| Tạo receipt lịch sử mới, chờ luồng chuẩn | 377 |
| Hủy/hoàn, không nhập vào doanh số | 183 |
| Trạng thái nguồn bị chặn, chưa nhập | 10 |
| Nháp, chưa nhập | 4 |
| Đã có nhưng khác biểu diễn giá nguồn, giữ bản cũ | 13 |
| Đã có ở hàng chờ, giữ nguyên | 1 |

377 đơn gồm LINHTX330 và LUYENEDU47. Đây **không phải** số đơn đã công bố: Ads–radio, blacklist và nghi trùng còn chạy qua worker chuẩn. Không bỏ kiểm tra hoặc tự duyệt để tăng tổng. Đơn không có ID tiếp tục dùng radio theo chính sách hiện có; có ID phải đối chiếu.

Điểm kiểm tra cuối lượt: **121 đơn LINHTX đã accepted**, thêm52.935.600VND doanh số gốc, tương ứng47.642.040VND hiển thị90%; **256 receipt còn chờ** (252 chưa xử lý xong,4 đã gặp giới hạn tốc độ khi đối chiếu Ads). Run scan/import done không đồng nghĩa toàn bộ receipt đã công bố. Worker nền tiếp tục xử lý; các số này là mốc kiểm chứng, không phải trạng thái cuối cùng hoặc kết luận đủ toàn Team. Helper tạm đã dừng; service webhook/history chuẩn vẫn chạy, không bỏ kiểm tra Ads hoặc đổi backoff.

Workspace nguồn được lưu riêng trong details và audit; namespace receiver EDU cũ giữ nguyên để chia sẻ khóa chống trùng webhook. Kiểm source UUID và page/display ID xuyên namespace trước staging, không thấy giao nhau với namespace khác. Không sửa organization của page/đơn/kết nối cũ. Đây là lượt bổ sung vận hành từ manifest; nút lịch sử thông thường chưa được đổi thành bộ quét đa-workspace/page.

## Kiểm chứng

- PostgreSQL QA tách mạng/database, không có credential thật:51 test history/Ads attribution và24 test shared Ads, gồm concurrency, đều đạt.
- SQLite riêng:61 test reporting/webhook/shared Ads/history attribution đạt,2 test chỉ dành PostgreSQL được bỏ qua. Lần chạy concurrency bằng SQLite lỗi table locked; chạy lại đúng PostgreSQL đạt, không sửa code để né test.
- Helper trạng thái giữ nguyên enum, chặn boolean/string/enum lạ/thiếu is_draft; delivered history được công bố và replay không tăng đơn; cờ payload đơn lẻ không đủ vượt mốc lịch sử.
- Hash551 Order cũ,501 ledger accepted cũ,104 binding, cấu hình tỷ giá và dữ liệu lịch sử: không đổi. Tổng111 snapshot chi phí cũ không đổi.
- API báo cáo01–10/11 trả200;14 ô doanh số theo người/ngày kiểm được đều bằng ledger × hệ số hiển thị, số đơn bằng ledger. Tổng báo cáo tại mốc kiểm tra:156 đơn,62.022.240VND hiển thị90%, CPQC359.593.762,5VND. CPQC snapshot giữ nguyên.
- `check_docs.py` và diff check phạm vi thay đổi đạt. Không đổi giao diện hoặc schema/API response nên không build lại frontend.

## Triển khai

Image `mrecrm-vps:webcake-page-history-20261112` xây trên image backend đang phục vụ, chỉ thay history/reporting và thêm bộ kiểm trạng thái. Không ghi đè phiên bản Facebook/CPQC khác đang triển khai. Cập nhật CRM backend, history worker và webhook worker; không khởi động lại Facebook reader/worker/beat.

Backup CRM trước cập nhật: `backups/webcake-page-history-20261112T072951Z/crm.dump` tại release VPS; đã kiểm danh mục bằng pg_restore. Bằng chứng riêng tại `/home/admin/mrerp-vps-test/webcake-page-history-20261112/`, quyền private. Chưa diễn tập restore trong lượt này.

Phần chưa xong: quyền đọc các page còn thiếu và công bố các receipt đang chờ Ads. Không tuyên bố đủ doanh số EDU hoặc đối chiếu khớp Sheet.

## Xử lý tiếp phần đã đọc, 12/11

- Kiểm tra GET trên69 page EDU chưa đọc trong MR QUÝ’s Group:69 trả403. Người dùng xác nhận chưa thể cấp quyền, yêu cầu xử lý phần đã đọc; không thử sửa quyền/page hoặc coi403 là không có đơn.
- Điểm nghẽn receipt: xác minh metadata Ads tuần tự chung ngân sách Reader với CPQC. Đã thêm nhóm tối đa20 ID, tái sử dụng metadata Campaign và ưu tiên receipt có cache hợp lệ; không bỏ đối chiếu Ads–radio.
- Thử Graph multi-ID root trên nguồn thật trả HTTP500/code100; GET riêng cùng Ad ID thành công. Bản cuối chỉ dùng GET từng ID đã kiểm chứng, không giữ mở Graph root. Nhóm có hạn590 giây, trả riêng phần xác minh thành công khi các ID còn lại phải hoãn.
- Reader38 test mTLS/contract/whitelist/partial-budget, expansion/fallback và Meta code100 đạt. PostgreSQL QA cô lập80 test batch, attribution, history, webhook, shared Ads và reporting đạt; không dùng credential hoặc database thật trong QA.
- Smoke test nguồn thật:2 Ad ID đã xác minh,0 lỗi,3 request Meta (1 kiểm quyền+2 GET Ad kèm Campaign),47,96 giây trong đó46,83 giây chờ pacing, không retry. Đường GET mở rộng theo từng ID hoạt động; không dùng multi-ID root đã bị nguồn từ chối.
- Backup trước thay đổi: `backups/webcake-ads-batch-20261112T081210Z/crm.dump`, đã kiểm danh mục. Khi đưa image đầu lên, file mã bị quyền600 làm Reader/worker không đọc được dưới user không đặc quyền; đã sửa COPY0644 và bổ sung kiểm tra đọc/import dưới user runtime. Không bỏ user không đặc quyền để né lỗi.
- Tác vụ CPQC song song cập nhật backend; đã đối chiếu ba module Webcake không khác và ghép tiếp lên image mới, không ghi đè thay đổi CPQC. Bằng chứng aggregate/private tiếp tục nằm ngoài Git.
- Mốc giữa lượt:148 đơn mới accepted, còn229 receipt chưa hoàn tất; đây chưa phải kết quả cuối.

### Kết quả phần đã đọc

- 377/377 receipt bổ sung đã accepted:330 LINHTX và47 LUYENEDU. Không còn receipt của run chờ Ads, lệch Ads–radio hoặc nghi trùng. Hai receipt cuối xử lý qua authorize/prefetch/process_one chuẩn; không duyệt ép hoặc tự thay nhân sự.
- 13 đơn đã có accepted được giữ nguyên;1 receipt cũ đã excluded/duplicate_rejected vẫn bị loại. 183 hủy/hoàn,10 trạng thái bị chặn và4 nháp không được nhập. Tổng các nhóm bằng588 dòng nguồn đã đọc; không gộp nhóm hủy/hoàn vào doanh số.
- API báo cáo01–10/11 có412 đơn;21 ô người/ngày khớp ledger theo hệ số hiển thị ERP. Số tiền từng người/ngày nằm trong bằng chứng riêng `result-current.json` trên VPS, không đưa payload khách hàng vào Git.
- Kiểm lại hash551 Order cũ,501 ledger accepted cũ,104 binding, cấu hình tỷ giá, dữ liệu lịch sử và111 tổng snapshot CPQC: không đổi. Không sửa page hoặc kết nối Webcake.
- Sửa phép chiếu trạng thái lịch sử khi đọc: receipt accepted/excluded không còn mang nhãn pending cũ; giữ nguyên run.results trong database. Test bounded query và không sửa audit đạt; regression history26 test trên container riêng đạt.
- Bản cuối: Reader `ads-batch-r7-20261112`, worker `cpqc-seven-slots-ads-batch-r6-20261112`; API bổ sung summary read-only trong `cpqc-seven-slots-ads-history-r8-20261112`. Không khởi động lại worker đang chạy chỉ để đổi summary. Hash các module xử lý đã đối chiếu với local.
- Giới hạn còn lại:69 page403 chưa được cấp quyền; người dùng chọn xử lý phần đã đọc. Không tuyên bố đủ lịch sử toàn EDU hoặc khớp toàn bộ Sheet.
