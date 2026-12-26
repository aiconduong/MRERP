# Webcake — phục hồi lỗi tạm thời, 07/11/2026

## Phạm vi

Kiểm thử local bằng dữ liệu giả trên PostgreSQL QA riêng. Không truy cập, chạy hoặc thay đổi Apps Script/Sheet; không thao tác trang quảng cáo thật. Chưa nghiệm thu toàn EDU hoặc VPS.

## Lỗi đã chứng minh từ code

- `process_one` chỉ đặt lịch thử lại ERP khi attempts < 6; sau đó đơn pending không tự phục hồi.
- `team_mapping_unavailable` xóa lịch thử lại trước khi giữ đơn; khôi phục file không tự xử lý đơn.
- `process_pending` không cô lập exception theo receipt; một đơn lỗi chặn các đơn sau trong batch.

## Sửa và kiểm thử

Lỗi kết nối ERP và file mapping tạm thiếu/hỏng được thử lại với backoff 30 giây, tối đa 15 phút mỗi lượt, không hết cơ hội phục hồi sau lần thứ sáu. Mất quyền, nội dung xung đột và lỗi nghiệp vụ vẫn giữ chờ; không được retry để vượt qua quyết định. Exception của một receipt rollback transaction của receipt đó, đặt lịch `processing_retry`, tiếp tục batch; không ghi payload hoặc exception có thể chứa thông tin khách vào log.

Lệnh QA: `python manage.py test crm_domain.test_webcake_webhook crm_domain.test_webcake_team_mapping --noinput` trong container dùng PostgreSQL QA riêng, source mount read-only. Kết quả 48 tests đạt. Regression gồm 9 lần ERP timeout rồi tự phục hồi không cần Webcake gửi lại; file mapping khôi phục; một receipt lỗi không chặn khách khác; gửi lại không thêm ledger.

Hồi quy mở rộng gồm shared Ads và page động: 56 tests đạt. Thêm regression cho hai đơn pending cùng SĐT/ngày: một sách có tên và một combo chưa định danh, ở cả hai thứ tự xử lý. Phân loại chuẩn hóa được lưu trước ACK; receipt cũ chưa phân loại được giữ kiểm tra thận trọng, không mặc định sản phẩm khác.

Đã triển khai backend/CRM worker/webhook worker local sau backup DB 4.152.028 byte, giữ image `before-recovery-20261107`. `manage.py check` đạt; SHA-256 webcake_webhook.py trong worker khớp source: `826e4b7b8626ba2471e6ef85828b9a2a72097f801d07ad3eab38d19a9445b440`. Không migration, không thay tunnel. Pull container vẫn exited. Đây chưa phải nghiệm thu webhook Internet cho toàn EDU.

Đối chiếu ledger trước/sau triển khai không đổi: LINHTX 04/11 4 đơn/380.000 VND; 05/11 4 đơn/1.400.000 VND; 06/11 9 đơn/8.291 PHP. DIEPEDU 06/11 2 đơn/2.398 PHP. Ship không nằm trong các tổng này.

## Bảo toàn doanh số — phát hiện cần xử lý riêng

Trước sửa, `apply_report_sales` ghi đè ô nhân sự/ngày từ mốc binding bằng tổng ledger Webcake, kể cả chuyển thành null khi chưa có đơn. Đã bổ sung giữ ô nền hiện có và trả `overlap_pending` khi webhook giao nhau; không tự cộng chồng. Các ô do chính ledger Webcake sinh ra vẫn cập nhật thay thế, không tự nhận nhầm là nền cũ. Chưa hoàn tất cơ chế đối chiếu phần lịch sử còn thiếu.

Đọc CRM local cho thấy LINHTX bắt đầu 04/11, DIEPEDU 06/11. Bản tổng ngày lịch sử EDU đã lưu trong CRM chỉ có 01–11/10/2026; không có nền tháng 11 trong bảng này. Chưa thay binding, tổng tiền hoặc dữ liệu lịch sử. Cần xác minh các nguồn CRM khác và phần giao nhau với ledger trước khi đổi quy tắc tổng hợp; không tự cộng hai nguồn có khả năng chồng nhau, không lấy ngày tiếp nhận webhook làm bằng chứng coverage nền. Không kết nối Sheet để điều tra này.

## Bằng chứng local sau bật Team

- 67 tests đạt; gồm 8 nhân sự × 3 page, 48 lần nhận qua 8 luồng và xử lý bằng 4 worker: 24 đơn, 20.776 PHP, đúng người/ngày nguồn. Đây là HTTP test client/PostgreSQL QA, chưa phải tải qua gateway Internet.
- Bản triển khai backend/worker dùng image config SHA `5ae0a044372d0eafd095cf3c4d8051536e6353812145ff6f76c2b31d3403de4e`; backup tại `config-private/backups/webcake-team-20261107` (ngoài Git). Pull vẫn tắt.
- Quick Tunnel đổi địa chỉ khi khởi động lại Docker. Đã sửa URL trong cấu hình API chung LINHTX, lưu và mở lại xác minh. Địa chỉ tạm không đủ ổn định cho vận hành; VPS cần endpoint cố định.
- Page giả LINHTX gửi đơn QA thật lúc 08:35:57 ngày 07/11. Gateway POST 202, thời gian ACK 0,186 giây; CRM nhận đến xử lý xong khoảng 0,713 giây. Receipt kết thúc `accepted/form_submitted`, 699 PHP tiền hàng + 80 PHP ship. Không sử dụng API đọc danh sách đơn để làm bằng chứng.
- Thống kê ngày 07/11: 1 đơn/282.465,9 VND (699 × 404,1), không gồm ship. Bấm doanh số mở Quản lý đơn hàng đúng LINHTX/ngày 07/11, hiện một dòng với combo và hai khoản tiền riêng.
- Phát lại kỹ thuật payload đã nhận hai lần qua gateway: HTTP 200 cả hai; receive_count từ 1 thành 3; ledger vẫn một đơn/699 PHP. Không gọi đây là Webcake tự giao lại.
- Chưa chứng minh tự cập nhật UI của lượt này: tab theo dõi ban đầu không còn trong phiên, số liệu được kiểm tra ở tab mới. Không suy ra độ trễ hiển thị từ thời gian worker.
- Lượt QA trước đó không tới CRM do URL bị nối thêm thay vì thay thế trong thao tác chỉnh form cấu hình; đã sửa và đọc lại URL chính xác trước lượt thành công. Không khôi phục bằng nhập tay.

Chưa nghiệm thu toàn EDU/VPS. Còn kiểm thử tài khoản thứ hai, page mới, tự cập nhật UI, đối chiếu nền lịch sử và hạn mức gateway (hiện 30 request/phút, burst 5).

## Tài khoản thứ hai — DIEPEDU, 07/11/2026

Sau khi người dùng duyệt xuất bản lại đúng page giả f4ca30be-658c-4a08-b811-604857570a37, đã cập nhật URL trong cấu hình API chung của tài khoản DIEPEDU và xuất bản. Không thao tác trang quảng cáo thật, Sheet hoặc Apps Script.

Đơn giả QA DIEPEDU SHARED LIVE 07-11 tới inbox lúc 08:56:48.816, xử lý accepted/form_submitted lúc 08:56:49.436 (0,620 giây). Mã đơn nguồn 4; receipt a7a2dd55-d76a-48d9-a8d0-af40ca6e513d. Hidden Ads trước gửi là DIEPEDU; chuẩn hóa selected_combo = 1199 PHP, shipping = 0. Giá cấu trúc Webcake vẫn gửi 350000, được giữ riêng raw_amount; giá sử dụng theo combo đúng policy đã chốt, không dùng giá cấu trúc đó làm doanh số.

Tab Thống kê đã mở trước gửi, không reload: DIEPEDU ngày 07/11 từ trống thành 1 đơn / 484.515,9 VND (1199 × 404,1). LINHTX giữ 2 đơn / 766.981,8 VND. Tổng kỳ DIEPEDU 3 đơn / 1.453.547,7 VND. Ảnh ngoài Git: output/webcake-live-20261107/statistics-diepedu-auto.png. Chưa đo chính xác độ trễ render lần này.

Phát lại kỹ thuật payload đã nhận hai lần qua gateway: HTTP 200 cả hai, receive_count = 3; ledger vẫn 1 đơn / 1199 PHP ngày 07/11. Đây không phải bằng chứng Webcake tự giao lại. Đã chứng minh hai tài khoản Webcake dùng cấu hình chung nhận diện Ads đúng người; chưa coi là nghiệm thu mọi page mới hoặc cơ chế retry của Webcake.

## Page giả mới tự đăng ký — 07/11/2026

Người dùng chốt có thể bắt đầu doanh số từ 0, ưu tiên chứng minh luồng; không cần đợi nền lịch sử. Điều này không cho phép xóa lịch sử hoặc ghi đè dữ liệu đã có.

Tạo page giả mới trong tài khoản DIEPEDU bằng nhân bản mẫu thử, tên TEST EDU DIEPEDU PAGE MOI 07-11, UUID 3098c99b-6c7a-477e-a154-505891bb63f6. Không nhân bản pixel/email/cấu hình lưu dữ liệu. Gắn qua Webcake UI: Hoàn thành form → Tất cả form → CRM EDU ADS SHARED TEST. Không nhập URL/header mới, không thêm registry hoặc cấu hình page trong CRM. Trước gửi, CRM xác nhận page count 0 và inbox count 0; hidden fields.radio.ads trên form là DIEPEDU.

POST thật nhận 09:09:28.977, accepted 09:09:29.285 (~0,309 giây). Receipt 36697450-e469-4b94-b2f6-9632e33a1fa8, display_id 5. Sau gửi registry tự có một page, một ledger đúng DIEPEDU/ngày 07/11, 699 PHP tiền hàng + 80 PHP ship. Tab Thống kê mở từ trước, không reload, tăng DIEPEDU từ 1/484.515,9 VND lên 2/766.981,8 VND; LINHTX giữ 2/766.981,8 VND. Bấm doanh số mở Quản lý đơn hàng đúng Nguyễn Thị Diệp/ngày 07/11, hai dòng từ hai page, nguyên tệ và ship hiển thị riêng.

Hai lần replay kỹ thuật qua gateway đều HTTP 200, receive_count 3; tổng ngày vẫn 2 đơn/1.898 PHP. Không gọi replay này là Webcake giao lại. Ảnh ngoài Git: output/webcake-live-20261107/new-page-statistics.png và new-page-orders.png.

Quan sát UX cần sửa tiếp: nội dung trang giả sao chép vẫn ghi LINHTX dù hidden Ads và title là DIEPEDU; Orders hiển thị URL thay tên trang khi webhook thiếu page_name; badge Cần kiểm tra hiển thị 16 dù đang lọc người/ngày, cần xác minh phạm vi hàng chờ. Không coi ba phần này là đã nghiệm thu.


## Sửa phạm vi hàng chờ — 07/11, 09:20

Nguyên nhân badge Cần kiểm tra 16: RecordsView đếm toàn scope quyền; WebcakeReview chỉ lọc Team và tính pending_count trước lọc; frontend không truyền người/ngày cho hai hàng chờ. Đã dùng review_filters chung (Team, UUID nhân sự, ngày nguồn từ/đến), áp sau scope authorization cho badge và hai API danh sách. Frontend truyền cùng phạm vi, remount khi đổi phạm vi để reset trang. Chưa mở rộng bộ lọc tìm kiếm/sản phẩm/giao hàng sang hàng chờ.

37 kiểm thử SQLite QA độc lập đạt (review scope và blacklist regression); TypeScript build đạt. Test xác nhận người/ngày đúng, count/list đồng nhất, ngoài Team rỗng, Staff/Ads bị chặn, input ngày/UUID sai trả 400. Không coi kiểm thử SQLite này là chứng minh concurrency PostgreSQL; bằng chứng concurrency nằm ở đợt trước.

Đã build và triển khai local frontend cùng backend/worker/Beat/webhook worker; image CRM config SHA 7b0cc2f4ec3f7cb9b98ca2aaff9bbb5dbee3f162f1fa9329d80cc3638b28d7ee. Không migration, không đổi tiền hoặc đơn, không restart tunnel. Image rollback mrerp-crm-backend:before-review-scope-20261107. compose mount checker đạt.

UI thật sau cập nhật: DIEPEDU 07/11 có Đã ghi nhận 2 / Cần kiểm tra 0; vào hàng chờ cả Webcake và file đều rỗng, quay lại giữ đúng hai đơn 699 PHP + 80 ship và 1199 PHP + 0 ship. Desktop và viewport 390×844 đã kiểm tra, reset viewport sau kiểm thử. Ảnh ngoài Git: output/webcake-live-20261107/review-scope-desktop.png và review-scope-mobile.png. Chưa hoàn tất VPS; chưa có VPS/hostname được cung cấp.


## Chốt phạm vi nghiệm thu local — 07/11/2026, sau 09:20

Người dùng không yêu cầu cấp quyền CRM cho LINHTX/DIEPEDU; giữ nguyên grant. Nhận đơn không phụ thuộc grant CRM của người hưởng doanh số; worker vẫn kiểm Employee/Team/tài khoản theo policy. User chọn “Chưa, chỉ nghiệm thu local trước” đối với đề xuất VPS: không triển khai production/Identity hoặc chuyển dữ liệu. Đề xuất VPS giữ trạng thái chưa duyệt.

48 tests đạt (books team mapping, shared pilot/team và review scope) trên SQLite QA cách ly. Có test Ads thấy tiền PHP/ship riêng, không thấy tên/SĐT/địa chỉ/history/reconciliation, không được sửa giá/blacklist/review và không đọc đơn người khác. Không thay quyền người thật để chạy test.

Đối chiếu DB CRM thật chỉ đọc: inbox 21 accepted; 8 pending cũ (1 currency_unverified, 1 missing_product_mapping, 1 suspected_duplicate, 5 unsupported_currency); unresolved delivery 0; accepted ledger thiếu Order 0. Không sửa quyết định đơn cũ.

Thống kê UI thật ngày 07/11: LINHTX 2 đơn / 766.981,8 VND, DIEPEDU 2 đơn / 766.981,8 VND; tổng 4 / 1.533.963,6 VND. Mỗi người có 1.898 PHP tiền hàng; FX 404,1. Tổng kỳ LINHTX 19 / 5.897.374,9 VND, DIEPEDU 4 / 1.736.013,6 VND. Ảnh output/webcake-live-20261107/local-final-statistics.png. Đây là số từ các đơn thử đã ghi nhận, không phải doanh số thật cả Team/tháng. Không kết nối Sheet/Apps Script để đối chiếu.


## Doanh số gồm ship, tỷ giá 398 — local 07/11

Theo yêu cầu mới, tổng hợp dùng tiền hàng + ship, PHP × 398. Không ghi lại ledger, không đổi số đơn, trạng thái hoặc CPQC; giữ dữ liệu nguyên tệ cho chi tiết. Ship thiếu giữ tổng tạm tính, không coi là miễn ship. Backup CRM và image cũ đã giữ local trước triển khai; không migration.

72 tests doanh số/combo/trace đạt; TypeScript và docs checks đạt. Mở rộng report integrity: 100/101 đạt; test unassigned_money_is_retained_without_exposing_campaigns còn kỳ vọng dòng chưa phân bổ, lỗi tương tự được tái hiện trên image trước sửa, không phải hồi quy thay tỷ giá.

Đối chiếu DB + bảng Thống kê thật ngày 07/11: LINHTX 3 đơn, 3.097 PHP hàng + 80 PHP ship = 1.264.446 VND; DIEPEDU 3 đơn, 2.597 PHP hàng + 160 PHP ship = 1.097.286 VND. Số đơn và tiền hàng nguyên tệ không đổi so với trước triển khai. Tab Thống kê đang mở đọc được tổng mới qua freshness; đơn nguồn vẫn hiển thị 699 PHP / 80 PHP và 1.199 PHP / 0 PHP. Phát phiên bản công bố cho kỳ đã có ledger, không nhận thêm đơn thật hoặc tác động Webcake/Sheet.
