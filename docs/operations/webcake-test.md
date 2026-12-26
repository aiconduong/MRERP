# Webcake test connection — local only

## Sự cố cấu hình bị mất khi redeploy — 06/11/2026

Backend được tạo lại chỉ bằng compose.yaml + compose.crm.yaml đã mất mount
/run/webcake-test và trả 401 trước khi kiểm khóa. Khóa Webcake vẫn khớp registry;
đây không phải token hết hạn. Mount khóa read-only, Team config read-only và
blacklist (backend ghi, worker chỉ đọc) nay thuộc compose.crm.yaml. Overlay
compose.webcake-test.yaml chỉ bổ sung webhook worker/gateway/tunnel. Không đổi
khóa, mở thêm endpoint hoặc bật pull khi sửa deployment.

Trước deploy chạy `python scripts/check_webcake_compose.py`; kiểm cả cấu hình
CRM thông thường và cấu hình kèm tunnel, không xuất environment/secret.
Sau recreate kiểm tra config đọc được trong container, registry xác thực được
khóa và worker còn chạy. Replay payload đã nhận phải trả duplicate và giữ tổng.

Đơn #023 bị từ chối ở bước xác thực, chưa có inbox. Nút Đồng bộ lại trên Webcake
báo thành công nhưng không có POST tương ứng ở gateway sau phục hồi. Không dùng
thông báo này làm bằng chứng giao webhook. Người dùng chỉ chấp nhận webhook
Webcake giao lại; không khôi phục #023 từ bản xuất hoặc tự dựng payload. Chưa
xác định được nguyên nhân bên trong dịch vụ gửi lại của Webcake.

## Cấu hình Team EDU — 06/11/2026

File chuẩn ngoài Git: config-private/webcake/teams/index.json ánh xạ UUID Team sang edu.json. Xem mẫu [EDU books](../../config/webcake-test/edu-books.example.json). WEBCAKE_TEAM_CONFIG_DIR trỏ thư mục được mount read-only riêng ở backend/worker/webhook worker. Không ghi khóa vào file Team. Thêm Team sau bằng file và mục index đã xác minh; không tự áp EDU cho Team khác.

Profile books_php_v1: đọc lựa chọn sách/giá PHP/ship, không cố định giá. product_aliases chỉ được bổ sung khi có bằng chứng danh tính sản phẩm; không gán chung mọi Combo 2 Books. Khi sửa file: sao lưu, tăng version, ghi file tạm rồi replace nguyên tử; reload không cần restart. Pending chỉ xử lý lại có audit; accepted giữ nguyên. File hỏng giữ inbox chờ. Rollback image trước + cấu hình trước, không reset DB.

Không đặt đơn hoặc gửi form dưới mọi hình thức trên link chạy ads thật. Chỉ test end-to-end trên link ladi giả người dùng cung cấp. Không dùng POST giả làm bằng chứng Webcake. Xem cập nhật quy đổi VND bên dưới.

Theo [ADR-0064](../decisions/0064-webcake-form-pilot.md). Không cộng tiền giả vào Order/SheetDay/Thống kê/Ads nghiệp vụ.

## Chạy và dừng

`docker compose -f compose.yaml -f compose.crm.yaml -f compose.webcake-test.yaml up -d webcake-test-gateway webcake-test-tunnel` bật gateway giới hạn một đường dẫn POST. Backend cần mount `config-private/webcake-test` theo overlay. Không công khai cổng 4173/8010 hay API quản trị qua tunnel.

Dừng hai service tunnel/gateway khi kết thúc thử. Quick tunnel đổi URL khi khởi động lại; cập nhật URL bên Webcake. Máy và Docker cần đang chạy. Tắt `enabled` hoặc thay token trong file cấu hình để thu hồi ngay. Không lưu secret vào Git hoặc URL.

## Cấu hình Webcake

- API URL: đọc file local `config-private/webcake-test/api-url.txt` (được tạo khi khởi động tunnel).
- Phương thức POST; content type application/json.
- API Request Header: toàn bộ nội dung file local `config-private/webcake-test/request-header.json`.
- Chọn điều kiện Hoàn thành form; tắt Đồng bộ đơn chưa hoàn tất; không đợi thanh toán.
- Map full_name, phone_number, display_id, inserted_at, location, status về các tên cùng tên của đầu nhận. Ngày nguồn ISO 8601. `address`, `color`, `size`, `page_name` là tùy chọn, không cần gửi email.
- Trạng thái completed/complete/submitted được chấp nhận; Draft bị loại; trạng thái khác chờ xác minh. Phải kiểm tra giá trị status thực tế của Webcake trước nghiệm thu, không ép mọi trạng thái thành completed.
- Giá thử cố định 350.000 VND, một đơn một sản phẩm, shipping chưa xác định. Không nhận giá/UUID nhân sự từ form.

## Xem kết quả

API local `/api/v1/crm/webcake-test/result/` dùng phiên CRM hiện tại, chỉ CEO/Leader/Kế toán trong Team. Trả tổng đơn accepted, pending, excluded, tiền VND và tổng từng ngày trong 7 ngày gần nhất; không trả tên/điện thoại/địa chỉ khách. Route kết quả không được public qua gateway.

Nhận đúng page + ID một lần, cùng ID khác payload trả 409. Cùng điện thoại/ngày trong trang thử là pending. Pilot chỉ lưu HMAC số điện thoại, không lưu họ tên/địa chỉ. Không có chức năng duyệt hàng chờ pilot; chưa chuyển thử thành Order thật.

## Kiểm chứng 04/11/2026

5 kiểm thử backend qua: giá/UUID cố định, retry, conflict, nghi trùng/Draft, xác thực, ngoài trang/ngoài Team/Ads, mất quyền ERP, ngày nguồn và redaction. Kiểm thử thật qua HTTPS bằng dữ liệu giả: thiếu khóa 401; route kết quả public 404; nhận 201; retry 200 duplicate; sổ thử một đơn/350.000 VND cho LINHTX. Đây là POST trực tiếp, **chưa nghiệm thu form Webcake**. Đơn kiểm tra có mã QA, không phải đơn khách thật.

Backup trước migration 0023 nằm trong `backups/webcake-test-20261104`. Rollback app giữ bảng test; không reset DB hoặc snapshot Facebook. Lịch/reader/worker không restart trong đợt này.

### Khắc phục gateway giữ IP cũ — 04/11/2026

Lượt Webcake 09:24 giờ Việt Nam tới gateway nhưng upstream connection refused: gateway giữ IP backend 192.168.208.5, container mới là 192.168.208.4. Sửa proxy resolve tên service qua DNS Docker mỗi 5 giây, không cố định IP lúc nginx khởi động. `nginx -t` qua; HTTPS thiếu khóa trả 401, có khóa với ngày cố ý không hợp lệ trả 400 từ CRM, không tạo đơn. Không có payload đã lưu để tự phát lại lượt thất bại; cần Webcake gửi lại đơn nguồn. Chưa coi đây là nghiệm thu form thành công.

### Tương thích email mặc định — 04/11/2026

Ảnh cấu hình Webcake cho thấy email vẫn được gửi; đầu nhận trước đó reject trường ngoài allow-list. Đã bỏ qua email trước validation và fingerprint, không lưu email. 6 test qua, gồm email trống/null/có giá trị và retry không cộng trùng. Chưa khẳng định đây là lỗi duy nhất của payload thực tế; vẫn cần lượt gửi Webcake sau triển khai để nghiệm thu.

### Numeric display_id — 04/11/2026

Lượt form thật lúc 09:37:50 có display_id dạng int, các trường còn lại dạng str, không thừa/thiếu trường. Validator cũ chỉ nhận str nên trả 400. Đã chuẩn hóa ID nguyên không âm sang chuỗi trước validation/fingerprint; bool, float, số âm và object vẫn bị từ chối. Numeric và string retry cùng ID chỉ tạo một receipt. 7 test backend qua. Chưa dùng kết quả fixture thay nghiệm thu đơn Webcake thực tế.

### Trạng thái form thực tế — 04/11/2026

Đơn nguồn #003 tới đầu nhận lúc 09:39:19 giờ Việt Nam, receipt pending, giá thử 350.000 VND cho LINHTX. Logger cũ chỉ ghi unknown nên chưa xác định được giá trị status nguồn; không được suy ra enum từ nhãn Tạo mới trên UI. Bổ sung private Audit webcake_test.status_received lưu riêng status và trạng thái xử lý, không lưu tên/điện thoại/header. Retry cùng payload cũng bổ sung bằng chứng cho receipt cũ, không tạo thêm receipt hoặc tự duyệt pending. 8 test qua, gồm retry hai lần chỉ một receipt/một audit. Bản chẩn đoán đã triển khai local; chưa nghiệm thu doanh số #003 vì lượt gửi lại chưa tới gateway tại thời điểm kiểm tra.

### Durable inbox triển khai local — 04/11/2026

Migration 0024 giữ dữ liệu cũ, bổ sung evidence/lý do/version/trace/số lần nhận/retry. Backup: `backups/webcake-inbox-20261104/crm.dump`; ảnh rollback backend webcake-status, worker/Beat before-webcake-inbox. Ảnh mới webcake-inbox dùng cho backend/worker/Beat. Worker warm shutdown chờ công việc cũ xong; reader/tunnel không restart. Lock số 2 dành riêng inbox, không khóa WriteLock số 1 của nhập đơn/CPQC.

Cấu hình riêng verified_form_contract chỉ được điền sau khi xem được cấu hình sự kiện và payload thực tế. Định dạng: event=form_completed, accepted_statuses là danh sách status nguồn đã xác minh (casefold), version là mã bằng chứng. Hiện chưa có bằng chứng mới của #003 nên KHÔNG tự thêm enum đoán hoặc ép accepted. Mã nguồn cũ thiếu evidence cần exact retry để nâng cấp business_hash; nếu payload khác, lưu conflict để kiểm tra, không sửa đè.

Worker quét inbox mỗi 15 giây. Lỗi ERP tạm thời thử lại tối đa 5 lần, sau đó retry_exhausted; CEO/Leader đúng Team gọi API reprocess để xét lại. Trạng thái lạ/thiếu evidence/mất quyền không retry nền vô hạn. Lưu dữ liệu trước khi trả nhận thành công, không phụ thuộc broker đang sẵn sàng. Trace ID có trong gateway, log nhận CRM, audit và API kết quả. Không lưu tên/điện thoại/header; phone hash dùng CRM secret độc lập token Webcake để thay token không đổi nhận diện. Thay CRM secret cần kế hoạch di chuyển hash riêng, không tự xoay trong đợt này.

17 test qua trên PostgreSQL QA cô lập, gồm 4 lần nhận đồng thời chỉ một receipt, 4 lần xử lý đồng thời chỉ một lần accepted, lỗi ERP/retry/restart scan, hợp đồng chưa xác minh, thay status, conflict, quyền/redaction và xoay token. Đây là bằng chứng code; chưa nghiệm thu Webcake #003 thật. API vẫn báo #003 pending/legacy_evidence_missing, chưa góp tiền. Cần chứng minh lượt resend nguồn tới gateway trước khi kết luận đã khắc phục end-to-end.


### Kiểm tra resend trực tiếp — 04/11/2026 10:38–10:46

Đã đăng nhập Webcake, xác minh trang 291f85d9-8a1e-4536-b2e9-9208072f2a65 gắn cấu hình CRM - LINHTX - Test, sự kiện Hoàn thành form, POST JSON tới gateway hiện hành. Hai thao tác Đồng bộ lại 1 đơn cho #003 báo thành công nhưng không có request mới tại gateway; receipt vẫn receive_count=1, pending/legacy_evidence_missing, source_status trống, đóng góp 0 VND.

Bằng chứng mã frontend công khai của Webcake: assets/ListFormData.4d24dbc7.js, hàm handleResyncCountForm gọi resyncCountForm; hàm này POST form_data/retry_sync_pos và UI chỉ kiểm tra response.success. Vì không đọc được backend Webcake, chưa khẳng định đường dẫn đó tuyệt đối không hỗ trợ API; đã chứng minh thông báo UI không phải xác nhận webhook tới CRM trong hai lần thử. Không yêu cầu người dùng tiếp tục lặp nút này như một cách gửi webhook đã xác minh.

Thử bật Đồng bộ đơn chưa hoàn tất cũng không tạo request; đã khôi phục OFF và lưu lại lúc 10:45, Chỉ gửi khi thanh toán hoàn tất vẫn OFF. Không thay URL/header/mapping, không tạo đơn mới, không ép receipt accepted. Cần cơ chế gửi lại API tùy chỉnh được Webcake hỗ trợ hoặc bằng chứng nguồn đủ để thiết kế khôi phục có audit; chưa nghiệm thu #003/350.000 VND và chống trùng toàn luồng thật.

### Pull lịch sử và tự cập nhật — 04/11/2026

Theo [ADR-0065](../decisions/0065-webcake-pull-pilot.md), luồng pull riêng lấy toàn bộ lịch sử nguồn bằng API, mỗi 5 phút kiểm tra lại đơn mới và thay đổi đơn cũ. Dữ liệu nằm trong WebcakeSourceOrder, không ghi Order, SheetDay hoặc thay sổ webhook. Cả ba đơn test đã đánh dấu known_test; toàn bộ dữ liệu mới cũng staging, chưa được tự cộng doanh số.

Chạy local: `docker compose -f compose.yaml -f compose.crm.yaml -f compose.webcake-test.yaml -f compose.webcake-sync.yaml up -d --no-deps webcake-sync`. Process tự chạy lại sau khi Docker khởi động. Không cần mở Chrome. Máy/Docker phải bật. Lỗi tạm giữ dữ liệu cũ/backoff, 401/403 chuyển auth_required và không gọi lại đến khi file config private được cập nhật. Chưa hỗ trợ refresh token tự động.

Config ở `config-private/webcake-sync/config.json`, chỉ mount read-only vào process pull; gồm enabled, token, organization_id, actor_uuid, team_uuid và test_source_ids. Actor/Team lấy từ cấu hình pilot hiện hành; kiểm tra quyền ERP trước lấy và trước lưu. Không đọc/log token từ file này. Token không nằm trong database hoặc frontend. Không có endpoint công khai để cấu hình. Docker hết pool subnet nên tái sử dụng mạng egress đang có, không thay mạng reader hoặc cấp public port.

Kết quả cho CEO đã đăng nhập: `/api/v1/crm/webcake-sync/result/` qua app cùng origin. Chỉ trả metadata đơn, không tên/điện thoại/địa chỉ. Đây là endpoint thử, chưa thêm bảng giao diện; bảng Đơn hàng thật giữ nguyên.

Backup trước migration 0025: `backups/webcake-pull-20261104/crm.dump`. Rollback: dừng container webcake-sync, dùng lại image `mrerp-crm-backend:before-webcake-pull`, giữ schema/staging và dữ liệu. Không reverse migration/xóa lịch sử. Backend API được cập nhật riêng, không restart Facebook worker/reader/Beat.

Kiểm chứng: hai lượt gọi API thật từ process CRM đều ready/count=3; không tăng trùng. Order thật 60 và SheetDay 16 có checksum trước/sau giống hệt. PostgreSQL chạy 56 kiểm thử pull/webhook/CRM qua, gồm cập nhật ID, phân trang, lỗi giữa lượt, auth, scope, redaction và concurrent webhook. OpenAPI xuất/validate thành công nhưng còn cảnh báo serializer/auth ở 8 view cũ và 2 authenticator cũ; endpoint pull mới có schema. Không sửa frontend trong đợt này.

Tiến trình loop đã tự chạy thành công lúc 10:52:22 ngày 04/11/2026 (Việt Nam), vẫn 3 đơn/0 lỗi; tự đặt lượt kế tiếp 10:57:22. Đây là lượt do timer xử lý sau khi đưa deadline tới hạn để kiểm chứng, không phải gọi sync_once thủ công.


### Nghiệm thu doanh số thử #003 qua API pull — 04/11/2026

API nguồn thật trả status=0 (integer), is_draft=false, total_price=10000 và currency=null. Không suy tiền nguồn thành 350000: binding sales_pilot phía server đặt giá thử 350000 VND, LINHTX/EDU, chỉ UUID nguồn #003 trên trang thử. Giá nguồn trong WebcakeSourceOrder vẫn 10000 và tiền tệ trống.

Đã đối chiếu receipt cũ với source theo page/display ID/ngày/nhân sự/Team và HMAC điện thoại cũ, rồi ghim bằng chứng recovery trong config private. Không sửa state trực tiếp trong DB. Pull lấy đủ nguồn, kiểm quyền lại và tự chuyển chính receipt cũ sang accepted/pull_form_completed trong transaction, audit giữ source UUID/organization/status/giá thử. API kết quả bổ sung pull_count, last_pulled_at, source_uuid, price_source; receive_count vẫn là lượt webhook, không giả thành lượt pull.

Thực tế: tiến trình loop sau triển khai lúc 11:23:47 ghi #003 accepted; hai lượt sync_webcake --force gọi API thật tiếp theo đều ready/count=3, lần cuối 11:24:13. Kết quả sổ thử: accepted=1, pending=0, sales=350000.00 VND, ngày 04/11/2026; một receipt giữ nguyên UUID, pull_count=3, ba audit pull_verified. Chưa kiểm chứng webhook resend thật; đường đã nghiệm thu là Webcake API GET → staging → receipt thử → kết quả doanh số thử.

Checksum trước/sau của 60 Order và 16 SheetDay trùng nhau. 35 test PostgreSQL QA cô lập qua, gồm giá cố định, pull lặp, phục hồi legacy có/thiếu bằng chứng, sai page, lỗi trang tiếp theo, Draft/status lạ, mất quyền, nội dung mâu thuẫn, webhook retry sau pull giữ liên kết, và concurrency webhook. Không gọi Facebook/đổi bảng Ads. Process pull tiếp tục mỗi 5 phút; token hết hạn vẫn cần kết nối lại.

Backup trước bật: backups/webcake-pull-sales-20261104/crm.dump và sync-config.json (private). Rollback code: image mrerp-webcake-sync:before-pull-sales; tắt sales_pilot để ngừng ghi sổ thử, không xóa receipt/audit. Không có migration mới. Chuẩn bị/triển khai không thay worker Facebook.

### Xem thử trên bảng Thống kê — 04/11/2026

GET reports/?report_source=facebook_sheet&webcake_test=1 hiển thị doanh số/số đơn từ receipt thử accepted cộng vào đúng ngày/UUID của báo cáo, không ghi nguồn hoặc công bố snapshot. Chỉ CEO/Leader/Kế toán trong Team pilot, hỗ trợ bảng nhân sự. Có nhãn Dữ liệu thử Webcake và nút Về báo cáo thật; không dùng tỷ lệ CPQC cho bản thử. Bỏ tham số trở về số liệu thật, xếp hạng Ads/Test không bị tác động. Kiểm thử cộng vào giá trị cũ, gọi lại không tích lũy, ngoài Team/Ads bị chặn và lọc nhân sự/ngày không lọt dữ liệu thử.

## Bảng Thống kê thường — xác nhận bổ sung 04/11/2026

Người dùng yêu cầu hiển thị trực tiếp trong bảng Thống kê đang dùng, tự nhận đơn mới từ trang LINHTX và chống cộng trùng; xác nhận tiếp tục giá thử cố định 350.000 VND/đơn. Phần này thay giới hạn chỉ staging/xem riêng ở trên trong đúng phạm vi trang đã cấu hình.

CRM sở hữu WebcakeReportBinding và WebcakeReportOrder. Binding server ghim tổ chức/trang, UUID nhân sự/Team, ngày chuyển nguồn và giá thử. #003 được cho phép đưa vào; các đơn thử cũ khác không đưa vào. Đơn mới sau mốc bật lấy từ API đã kiểm chứng, đủ trang và kiểm quyền trước khi công bố. Một source UUID chỉ có một bản ghi báo cáo; tổng tính từ accepted, không cộng dồn mỗi lần pull. Draft/unknown chưa cộng; thay đổi nội dung mâu thuẫn giữ tiền đã chấp nhận và ghi audit để kiểm tra.

Bảng Thống kê và Ads đọc cùng phép tổng hợp: từ ngày chuyển nguồn, số đơn/doanh số LINHTX dùng ledger Webcake thay cho Sheet, không cộng cả hai. Các nhân sự/ngày trước đó giữ nguyên. CPQC giữ nguyên; chưa đủ phạm vi trang nên không trình bày tỷ lệ như toàn bộ doanh số. Giao diện ghi giá thử và chỉ gồm trang đã kết nối. Không sửa Order hoặc SheetDay, không thay nguồn CPQC.

Pull mỗi 5 phút, phiên bản báo cáo đổi khi có đơn được chấp nhận; giao diện đang mở kiểm tra mỗi 30 giây và khi quay lại cửa sổ. Công bố dùng outbox hiện hành cho Ads/Test; Test vẫn đọc Kanban. API không trả thông tin khách từ ledger. Token hết hạn vẫn cần kết nối lại, máy/Docker phải chạy.

## Giá nguồn và hai đơn — xác nhận 04/11/2026

Thay giá thử cố định bằng giá nguồn cho trang LINHTX đã ghim. Người dùng yêu cầu đưa cả #002 và #003 vào Thống kê. Hai đơn API cùng page ID, total_price=10000, shipping_fee=0, status=0, is_draft=false. API currency=null; giao diện nguồn hiển thị đ, nên cấu hình verified_page_currency=VND chỉ cho binding trang này, không ghi đè currency của staging. Khi nguồn có currency khác, thiếu phí ship hoặc chưa xác minh cách tính phí ship dương, không tự đoán tiền hàng.

Chuyển policy fixed_test → source qua xử lý nghiệp vụ trong transaction có audit. Giữ nguyên định danh bản ghi #003, tăng revision và công bố số tiền thay thế; cho phép #002 theo UUID nguồn chính xác. Chỉ reprice các bản ghi khi policy thực sự chuyển và fingerprint/nhân sự/ngày khớp; retry không sửa thêm. Source price thay đổi sau đó vẫn vào kiểm tra conflict. Vô hiệu sales_pilot để ngừng ghi giá thử; receipt thử cũ giữ như lịch sử, không tham gia Thống kê.

Vận hành lâu dài: token phiên hiện tại chưa có refresh đã xác minh cho endpoint Landing form_data/all. Không áp refresh của Webcake Storefront sang Landing. Đề xuất dùng tính năng Connect API/Form Submitted chính thức của Webcake Landing gửi về endpoint HTTPS ổn định với khóa riêng; pull đối chiếu chỉ chuyển sang credential được nhà cung cấp hỗ trợ sau khi xác minh. Chưa triển khai tự refresh hoặc VPS trong thay đổi giá này.


## Webhook vào Thống kê local — xác nhận 04/11/2026

Người dùng duyệt hoàn thiện luồng đã chốt Webcake → API CRM → Thống kê cho trang LINHTX. Đây là thay cơ chế vận chuyển đang tạm dùng pull, không đổi nghiệp vụ doanh số. Giữ giá nguồn, không dùng lại giá thử 350.000 VND.

Endpoint nhận hiện có dùng credential tích hợp riêng và binding server tổ chức/trang/nhân sự/Team. Inbox bền vững có unique tổ chức + trang + display ID, khóa transaction dùng chung với pull. Worker riêng không mount token đăng nhập Webcake; kiểm quyền ERP trước công bố. Đơn nhận lại đối chiếu với cùng source/report row, không tăng tổng bằng thao tác cộng tiền. Mâu thuẫn nội dung giữ để kiểm tra; lỗi ERP tạm thời retry hữu hạn. Form Submitted là bằng chứng gửi form, không đồng nhất với trạng thái thanh toán/giao hàng.

API nội bộ GET /api/v1/crm/reports/webcake-version/ trả fingerprint theo Team, nhân sự và kỳ đang xem, không trả khách hàng. Bảng đang mở kiểm tra mỗi 2 giây, dừng khi ẩn; chỉ tải báo cáo khi version đổi. Poll Facebook hiện có vẫn 30 giây. Mốc 2 giây là chu kỳ kiểm tra, chưa phải cam kết độ trễ đầu cuối.

**Trạng thái triển khai:** migration 0027, receiver capture, worker và frontend đã có trên local. Công bố webhook `publish_enabled=false` cho đến khi thu và xác minh payload thật, nhất là ngày, total_price và shipping_fee. Pull hiện hành chưa tắt vì chưa nghiệm thu webhook. Không được coi Webcake báo đồng bộ thành công là bằng chứng CRM nhận đơn. Xem QA bổ sung ở docs/archive/testing/webcake-webhook-qa-20261104.md.

## Trạng thái sau webhook thật #006 — 04/11/2026

Page bổ sung f2df61bd-de06-41a4-ae89-e10f5ec59fbe đã bật công bố theo hợp đồng form thực tế: ngày không có offset là giờ Việt Nam, status New form, giá nguồn và ship riêng. #006 đã được worker đưa vào Thống kê; tổng hiện tại 3 đơn/30.000 VND. Pull dùng token đăng nhập đã tắt và container dừng. Trang 02 giữ dữ liệu cũ; cấu hình capture của trang 02 chưa mở công bố. Xem QA webhook để phân biệt POST thật và replay kỹ thuật. Quick tunnel/preview vẫn có hạn chế vòng đời, không coi là URL production ổn định.

## Registry page động (ADR-0068)

1. Sao lưu DB/config và image; ghi hash Order, nguồn, ledger, Sheet, CPQC.
2. Chạy migrate (0031/0032), import_webcake_connections. Lệnh chỉ nhập cấu hình cũ và audit, không bật mode, không sửa đơn. Một kết nối chỉ có một chủ; mốc báo cáo mâu thuẫn bị chặn.
3. Bật dynamic_webhook_connections=true trong file cấu hình riêng sau kiểm thử. Worker/backend dùng cùng image; worker đọc page DB. Giữ pull tắt.
4. Kiểm GET nội bộ webcake/connections/ và pending reasons. Không thêm route quản trị vào gateway. Thiếu sản phẩm/tiền tệ phải sửa mapping chung đã xác minh; không ép nhận tiền.
5. Đối chiếu hash lịch sử trước/sau, thử page mới và POST thật, kiểm version report và gửi lặp. Báo riêng replay kỹ thuật.

Rollback: tắt dynamic_webhook_connections và quay image/config trước; không reverse migration hoặc xóa dữ liệu đã nhận. Page mới đã nhận còn trong DB để tiếp tục khi bật lại. Các page cũ vẫn dùng identity cũ. Không đổi secret bằng cách tạo chủ kết nối mới.

### Kết quả page động thực tế

Xem [QA page động 05/11](../archive/testing/webcake-dynamic-pages-qa-20261105.md). Registry đã bật; #013 nhận POST thật, đúng 350.000 VND và tự cập nhật Thống kê. Form mẫu có lựa chọn mặc định ẩn với field ID product/currency; giữ giá trị khi ẩn, mapping chung product → product và currency → currency. Khi nhân bản mẫu, cập nhật sản phẩm đúng trang; không cần đăng ký page CRM. Mẫu tùy ý thiếu hai trường chưa được coi là hỗ trợ tự động. Không lấy VND/sản phẩm của page cũ áp mặc định. Refresh bootstrap ưu tiên cấu hình registry đã xác minh cùng chủ, tránh kế thừa timezone cũ. Tunnel local đổi sang HTTP/2 để khắc phục QUIC rớt; URL quick tunnel vẫn thay khi tạo lại. Cấu hình chung Webcake đã cập nhật URL mới, không đổi khóa; pull giữ tắt. Replay kỹ thuật không thay bằng chứng nhà cung cấp giao lại.

### Cập nhật thay thế: fields dùng chung

Theo ADR-0068 bổ sung, không thêm product/currency vào từng page. Một lần sửa cấu hình chung `fields → fields`, giữ các trường cũ; LEFT là nguồn Webcake, RIGHT là tên đầu ra. VND fallback chỉ kết nối LINHTX được duyệt. Không thay page identity, giá hoặc secret.

Chạy migration 0033 sau backup; deploy cùng backend/worker. Bật form_mapping trong policy kết nối có audit, chỉ thêm alias sản phẩm đã xác minh. API nội bộ connections/{uuid}/mapping/ cho CEO/Kế toán, version + reason bắt buộc; không đưa vào gateway. Chỉnh alias không tự đổi đơn cũ: chọn Kiểm tra lại cho pending. Cần kiểm tra hiển thị combo, giá nguồn, tiền hàng/ship và cảnh báo; xác nhận giá không vượt blacklist hoặc thiếu sản phẩm.

Không sửa receipt accepted, không điền fields cho #015 từ UI. Nút gửi lại của nguồn chỉ nghiệm thu khi có POST/receive_count mới. Rollback image/config trước, giữ migration và inbox, không reset DB. Đối chiếu [QA mapping](../archive/testing/webcake-generic-mapping-qa-20261105.md).


## Doanh số Webcake VND — cập nhật được duyệt 06/11/2026

Theo yêu cầu trực tiếp, Thống kê quy đổi tiền hàng PHP bằng cấu hình FX hiện có của báo cáo combo: 404,1 VND/PHP, tỷ giá tạm tham chiếu ngày 31/10/2026; không phải tỷ giá thị trường cập nhật trực tiếp. Đơn nguồn giữ nguyên PHP và ship riêng. Không áp 90%/0,95, không sửa ledger hoặc quyết định đơn cũ. Tiền tệ chưa hỗ trợ giữ doanh số chưa đủ. API trả sales_fx; phiên bản báo cáo bao gồm quy tắc quy đổi để bảng đang mở tự đọc lại. CPQC và bố cục bảng không đổi.

Đối chiếu local 06/11: hai đơn accepted #022/#024 tổng 1.398 PHP = 564.931,8 VND; số đơn 2. Tổng tháng LINHTX 2.344.931,8 VND. #023 chưa được tiếp nhận và không nằm trong số này. 39 kiểm thử Webcake/combo đạt; kiểm tra bảng thật thấy đúng số trên. Không migration hoặc sửa dữ liệu.


## Combo sách EDU không bắt tên từng cuốn — duyệt 06/11/2026

Yêu cầu trực tiếp mới cho phép một lựa chọn combo sách rõ tiền hàng PHP và ship (kể cả miễn ship) được ghi nhận mà không cần tên từng cuốn. Quy tắc `edu-priced-selection-v2` giữ nguyên nhãn lựa chọn, đánh dấu `product_unidentified`; không tạo danh tính sách giả. Nhiều lựa chọn, giá mơ hồ hoặc tiền tệ mâu thuẫn vẫn giữ chờ. Quy định này thay điều kiện bắt tên sản phẩm đối với đúng trường hợp EDU trên; không mở rộng mặc định cho Team khác.

Blacklist và quyền vẫn kiểm tra trước ghi nhận. Khi chưa biết danh tính sách, đơn khác cùng SĐT chuẩn hóa/ngày trong tổ chức được giữ nghi trùng để xét, không tự coi các nhãn combo là sản phẩm khác. Đơn có tên sách cũng kiểm tra xung đột với combo chưa định danh. Khóa customer/day bảo vệ xử lý đồng thời; gửi lại vẫn dùng định danh page/mã đơn và không tạo khoản tiền thứ hai. Không thay quyết định đơn đã accepted.

Đơn chờ xử lý lại qua Review API `retry` với version và lý do, rồi worker áp dụng đầy đủ quy tắc. Kết quả kiểm thử và triển khai: [QA combo EDU](../archive/testing/webcake-edu-combo-20261106.md).


## Lịch sử: cấp cấu hình riêng — đã được thay thế cho EDU ngày 07/11/2026

Phần này mô tả bản cũ; không dùng làm hướng dẫn kết nối EDU hiện tại. Dùng mục “Cấu hình chung EDU” bên dưới. Không thêm lại tab Kết nối Webcake hoặc yêu cầu Leader cấp header riêng.

Vào CRM → Kết nối Webcake. CEO/Leader chọn Cấp cấu hình cho người trong Team; ngày bắt đầu không được đè doanh số/số đơn Sheet. Nhân sự Ads có grant CRM chọn Lấy cấu hình của mình. URL chung; header riêng từng người. Lưu một lần trong tài khoản Webcake của người đó; mapping trường nguồn bên trái và trường CRM bên phải theo bảng. Trên mỗi page chọn Hoàn thành form → Tất cả form → cấu hình riêng của người đó. Tắt đồng bộ đơn chưa hoàn tất và chỉ gửi khi thanh toán hoàn tất.

Cấu hình vận hành webhook_public_url nằm trong config-private/webcake-test/config.json, phải là HTTPS và đúng endpoint /api/v1/crm/webcake-test/receive/. Khi tunnel thay URL, cập nhật giá trị này và cấu hình Webcake đang dùng; màn hình không tự sửa Webcake. Không đưa khóa ra URL. Thư mục config-private/webcake-connection-keys cần backup riêng cùng DB, chỉ mount backend ở /run/webcake-connection-keys; worker không cần đọc khóa. Không xóa file hoặc tự xoay khóa để xử lý lỗi. Giữ bootstrap LINHTX cũ và khóa cũ.

Bản này không migration. Rollback image trước thay đổi, giữ dữ liệu và thư mục khóa; không reset inbox/ledger. Quyền cấp/đọc và giới hạn: ADR-0068, contract CRM. Nghiệm thu tài khoản Webcake thứ hai thật chỉ thực hiện khi có tài khoản/page thử; QA giả không thay bằng chứng đó.


## Thử nghiệm khóa chung Ads — 06/11/2026

shared_ads_pilots trong config-private/webcake-test/config.json gồm enabled, key_digest, organization_id, team_uuid, anchor_connection, test_page_ids và members (ads_code/connection_id/employee_uuid). Khóa raw riêng trong file private, không Git/log. Trường mặc định ẩn trên form thử có ID ads; giữ gửi giá trị khi ẩn, cấu hình API gửi fields → fields. Hai tài khoản Webcake dùng cùng header thử, các cấu hình cá nhân cũ giữ nguyên.

Đã gặp tunnel còn container Up nhưng Cloudflare báo Unauthorized: Tunnel not found; URL cấu hình Webcake còn cũ. Phải đối chiếu URL thực và POST gateway, không coi container Up hay Webcake success là nghiệm thu. Rollback thử: tắt enabled và nối lại cấu hình cá nhân còn giữ; không xóa inbox/Order/ledger. Image rollback mrerp-crm-backend:before-shared-ads-20261106; backup CRM riêng trong config-private/backups/webcake-shared-ads-20261106.

## Cấu hình chung EDU — local hiện hành 07/11/2026

Một cấu hình API chung được lưu một lần trong mỗi tài khoản Webcake: POST tới URL nhận hiện hành, application/json, header chung EDU được chuyển riêng an toàn. Giữ mapping nguồn đã kiểm chứng, đặc biệt fields → fields và định danh page/mã đơn/ngày. Không đưa khóa vào tài liệu, URL hoặc log. Nhân sự không cần User ID Webcake hay header riêng.

Form mẫu có trường radio ID `ads`, giá trị mặc định là mã nguồn của đúng nhân sự (LINHTX, DIEPEDU…). Trường ẩn vẫn phải gửi giá trị; POST đã kiểm chứng có `fields.radio.ads`. Khi nhân bản mẫu của người khác, phải đổi mã Ads về người sở hữu; CRM không thể suy ra chủ tài khoản Webcake từ khóa chung. Page mới chỉ chọn Hoàn thành form → Tất cả form → cấu hình chung đã lưu. Không đăng ký page hoặc xin Leader duyệt trong CRM. Tắt Đồng bộ đơn chưa hoàn tất; không bật điều kiện chỉ gửi sau thanh toán vì đây là số đơn khách đặt.

Server dùng scope Team của khóa và alias CRM đã xác lập để tìm Employee UUID; mã thiếu/trùng/chưa biết giữ chờ, không gán mặc định cho LINHTX. Nhân sự mới chưa có alias không tự được nhận diện chỉ vì tên Webcake giống tên ERP. Worker kiểm quyền và Team hiện tại trước ghi nhận. Page thuộc chủ khác không được tự chuyển. Giữ cấu hình cá nhân cũ để rollback; không tự gỡ kết nối ngoài phạm vi được người dùng duyệt.

Combo sách rõ giá PHP được nhận theo profile EDU, không bắt tên từng cuốn; ship tách riêng. Doanh số Thống kê = tiền hàng × FX đã duyệt, không cộng ship, không nhân 90%/0,95. Gửi lại cùng page/mã đơn không tạo đơn hoặc tiền lần hai. Nghi trùng/blacklist vẫn giữ nguyên quy tắc.

Bằng chứng thật: hai tài khoản LINHTX/DIEPEDU đã gửi POST từ page giả; bảng đang mở tự cập nhật đúng người. Phát lại kỹ thuật không tăng tổng. Xem [bằng chứng local](../archive/testing/webcake-recovery-20261107.md) và [đo gateway](../archive/testing/webcake-gateway-20261107.md). Chưa coi đây là bảo đảm Webcake tự giao lại khi mạng lỗi hoặc hỗ trợ mọi mẫu/page.

Giữ mọi ô doanh số nền đã tồn tại. `overlap_pending` báo trường hợp nền cũ và webhook cùng người/ngày; chưa cộng chồng hoặc ghi đè. Người dùng ngày 07/11 cho phép bắt đầu từ 0 cho phần chuyển mới; không cần chờ cung cấp nền để nghiệm thu. Vẫn phải bảo toàn ô cũ nếu tồn tại. Không đọc, sửa hoặc chạy Sheet/Apps Script để thực hiện đợt này.

Triển khai lại phải chạy `python scripts/check_webcake_compose.py`; kiểm tra này bao gồm backend, CRM worker và webhook worker, giữ mount cấu hình/Team/blacklist. Gateway hiện 5 request/giây, burst 100 delay 10 theo duyệt; quá hàng chờ vẫn trả 429. Quick Tunnel có thể đổi URL sau restart: đối chiếu URL thực với cấu hình Webcake trước nghiệm thu. VPS cần endpoint cố định và cơ chế production đã duyệt; không đưa nguyên chế độ xác thực local lên Internet.

Nhận webhook không phụ thuộc việc nhân sự có quyền đăng nhập CRM. Quyền CRM và cấu hình gửi đơn là hai phạm vi riêng; không tự cấp quyền xem CRM khi nhận page mới.

## Hàng chờ chung — 07/11/2026

Chỉ thay giao diện Cần kiểm tra: Webcake và file Excel dùng cùng danh sách, tìm trong các dòng đã tải, lọc lý do và mở xử lý ngay dưới dòng. Tải thêm đọc tiếp cả hai nguồn theo trang 50, giữ nguyên scope Team/nhân sự/ngày. Hai nguồn phải tải thành công trước khi cập nhật danh sách; lỗi không được trình bày như hàng chờ rỗng.

Giữ nguyên phần Đã ghi nhận và công thức doanh số. Cột hàng chờ vẫn ghi Tiền hàng, ship riêng, không dùng tổng gồm ship của mockup làm doanh số thật. API review Webcake bổ sung employee_uuid/employee_name từ context đã xác thực, sau lọc scope; không đổi quyết định hay dữ liệu đơn.

Chấp nhận đơn nghi trùng gọi keep hiện có với version, lý do và xác nhận đã kiểm tra; Webcake trả pending thì UI báo đang xử lý lại, không tuyên bố đã cộng doanh số. Blacklist vẫn không có nút vượt chặn. Chưa triển khai quy tắc tỉ lệ hoàn cao hoặc xác định lại mã Ads bằng tay; không tạo trạng thái giả. Giữ sửa giá, mapping theo quyền, lịch sử và xem Webcake đã loại trong mục Khác.


## Doanh số gồm ship — 07/11/2026

**Đã chốt theo yêu cầu trực tiếp mới nhất:** doanh số đơn đã chấp nhận = tiền hàng + ship. Thống kê hiển thị VND với 398 VND/PHP do người dùng chỉ định; chi tiết giữ PHP và tách hai khoản. Thay quy tắc không gồm ship và tỷ giá 404,1 tại các mục lịch sử phía trên. Áp dụng khi đọc cả đơn đã lưu và đơn mới, không sửa số tiền nguồn hoặc quyết định đơn cũ; không hồi tố tổng lịch sử không có đơn nguồn. CPQC không đổi. Thiếu ship: tổng tiền đã biết là tạm tính, không xác nhận ship=0; miễn ship=0 là dữ liệu đầy đủ. Pending/excluded không cộng; gửi lại không tăng đơn hoặc tiền.

Bằng chứng kỳ vọng: 699 + 80 PHP = 779 PHP = 310.042 VND; 1.199 PHP miễn ship = 477.202 VND. Chi tiết xem tiền hàng và ship nguyên tệ. Freshness chứa phiên bản công thức và FX; phát công bố lại cho các kỳ Webcake đã có dữ liệu. Không migration, không tác động Sheet/Apps Script.


## VPS thử giới hạn page — duyệt 10/11/2026

Người dùng duyệt bật webhook trên VPS thử cho đúng hai page giả LINHTX/DIEPEDU,
HTTPS cố định, giữ local và page thật nguyên trạng. Bổ sung file page-access ngoài Git:
version, enabled, Team UUID, Page ID → enabled/mã Ads. Đây là điều kiện bổ sung bắt buộc
để shared pilot chạy trong production mode; không nâng shared local thành toàn công ty.
Thiếu/hỏng file hoặc sai page/Ads/Team từ chối; worker đọc lại giới hạn trước xử lý.
Giữ xác thực secret, ERP eligibility, blacklist, duplicate và org/page/order uniqueness.

Cấu hình Webcake riêng dùng URL VPS; khóa thử chung hiện có được giữ, quyền giới hạn bởi
page boundary. Backend/worker đồng bộ image; worker dùng UID chủ file0600. Công bố đơn
không đổi quyết định lịch sử, không sửa nguồn CPQC. Operator đổi file bằng version,
backup và reason; không thêm tab. Xem [vận hành](../../ops/vps/TEST-2C4G.md) và
[QA thực tế](../testing/webcake-vps-qa-20261110.md). User sau đó yêu cầu nghiệm thu tiếp
chỉ tài khoản LINHTX hiện đang đăng nhập; chưa tuyên bố DIEPEDU đã gửi POST thật tới VPS.


## Theo dõi page dùng API cũ trước khi xóa

Vào Kết nối Webcake → Cấu hình API → Thêm cấu hình để cấp khóa riêng cá nhân/Team. Cấu hình mới không tự đổi Webcake: cần gắn nó tại nguồn. Trong Nhân sự → Xem page, lọc API lần gửi gần nhất để xem page còn dùng cấu hình cũ. Chưa xác minh nghĩa là chưa quan sát credential từ khi tính năng được bật; không kết luận an toàn xóa khi còn page này. Dấu vết phản ánh lần gửi gần nhất, không kiểm chứng trực tiếp cài đặt hiện tại trên Webcake. Backup gồm database CRM và thư mục khóa riêng (file api-UUID); migration0036 chỉ thêm bảng, giữ nguyên dữ liệu. Không rollback về phiên bản không hỗ trợ API mới sau khi cấp khóa mà chưa có kế hoạch duy trì nhận đơn.


## Dùng API chung mỗi Team

Kết nối Webcake → Team → Gắn page mới: chọn Team; lấy API có sẵn (hoặc tạo một API Team nếu chưa có). Webcake page → Kết nối → Hoàn thành form → chọn API Team. CRM tự nhận page từ lần gửi có page_id/URL hợp lệ. fields.radio.ads tiếp tục dùng nếu đã nhận diện; thiếu mã hoặc mã mới chưa biết nằm ở Chưa phân bổ. Leader dùng Phân bổ trên page để xử lý các receipt chưa công bố. Không thay chủ page cũ có số. Cấu hình tiền tệ/sản phẩm vẫn phải hợp lệ; không dùng tỷ giá EDU cho Team khác. Page API cũ chưa xác minh không được coi là đã chuyển. Backup CRM/ERP và khóa trước triển khai; rollback giữ schema nullable, không cho code cũ xử lý Team inbox null.

## Lấy lịch sử theo Team (10/11/2026)

Credential riêng tại `/run/webcake-history/config.json`, quyền file 0600 đúng UID worker. Schema: `connections` gồm `team_uuid`, `organization_id`, `enabled`, `token`, `test_source_ids`. Không đưa file vào Git, log, browser hoặc image. Token hiện tại chưa có refresh được xác minh; hết phiên phải kết nối lại, không tự đổi sang credential khác. Cấu hình polling cũ tiếp tục tắt.

Từ ADR-0107 (26/11): Team cấu hình trên "Cấu hình chung" dùng khóa trong `WEBCAKE_SWEEP_KEYS_DIR` (`config-private/webcake-sweep-keys`, backend ghi, history worker chỉ đọc, chủ 1001:1001, quyền 0600) và đọc theo từng page; file `config.json` chỉ còn là dự phòng cho Team chưa cấu hình. Worker tự tạo lượt đọc mỗi 10 phút cho Team đã bật, không cần `WEBCAKE_AUTO_RECONCILE`.

Áp `compose.webcake-history.yaml` sau các overlay hiện có, bật profile `webcake-history`; worker có mạng egress riêng để đọc API Webcake và kế thừa môi trường Webcake production, chạy `process_webcake_history --loop`, chỉ xử lý lượt chủ động, không tự quét định kỳ. Backup CRM và cấu hình trước migrate0038. Chỉ cập nhật CRM API, hai worker Webcake và frontend; không restart lịch Facebook.

CRM → Kết nối Webcake → Team → Lấy đơn lịch sử → Kiểm tra tháng này → Nhập đơn còn thiếu. Các khoản có Sheet cùng nhân sự/ngày chờ đối chiếu, không thay baseline; giá/tiền tệ chưa xác minh và page TEST/QA chờ kiểm tra. Mốc báo cáo của page giữ nguyên. Không kết luận đủ doanh số Team chỉ dựa vào total_entries của workspace. Rollback image giữ bảng staging và mọi đơn đã công bố; không restore backup cũ đè đơn mới.

## Gắn LadiPage (ADR-0109, 27/11/2026)

Cấu hình kết nối → Team → Doanh số → ô **LadiPage** → **Cách gắn LadiPage**:

1. LadiPage → Tích hợp → Tài khoản liên kết → API.
2. Lấy API URL và Header bằng **Lấy khóa Team**. Dán y như Webcake: `{"Authorization": "Bearer <khóa Team>"}`. Content type `application/json`.
3. Tick **Gửi API qua LadiPage**. LadiPage sẽ gửi từ máy chủ của họ và giữ bản sao lưu 7 ngày.
4. Khớp tên ô: Họ tên → `name`, SĐT → `phone`, Mã Ads → `ads`, Tên sản phẩm → `product` (để CRM tự loại đơn lặp: cùng khách, cùng sản phẩm, cùng ngày). Ô gói/giá giữ nguyên tên.
5. Form của từng page → Lưu data → chọn cấu hình → **Xuất bản lại page**.

**Cách CRM nhận:** CRM tự nhận ra đơn LadiPage và tự ghi nhận page vào khóa Team. Đơn vào đúng người theo mã Ads.

**Khi page không có đơn:** LadiPage không có API đọc lại đơn sót. Page có trạng thái "Im lặng 3 ngày" thì kiểm:
- form còn gắn cấu hình không;
- page đã được xuất bản lại chưa.

**Mô phỏng cục bộ:** `PYTHONIOENCODING=utf-8 CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_ladipage -v 0`

## Trường tùy chỉnh JSON của Webcake (27/11/2026)

Webcake cho viết thân đơn bằng JSON thay cho danh sách trường. Khi bật công tắc này, danh sách trường bị ẩn và chỉ còn mẫu JSON được dùng. Trong mẫu, `"{{x}}"` có ngoặc kép thì gửi dạng chữ, còn `{{x}}` không ngoặc thì giữ nguyên kiểu giá trị.

**Cách dùng:** Cấu hình API → Mapping → JSON → **Sao chép JSON**, rồi dán nguyên văn vào Webcake. Mẫu có đủ 15 trường của danh sách, kể cả `product`. `fields` và `variations` để không có ngoặc kép.

**CRM xử lý giá trị dạng chữ thế nào:** bộ nhận đơn (`webcake_webhook.from_json_template`) đưa giá trị về đúng kiểu như cách gửi cũ:
- `"0"` thành 0;
- `"true"` và `"false"` thành đúng/sai;
- `fields` hoặc `variations` gửi dạng chữ JSON thì được đọc lại thành dữ liệu;
- ô `{{x}}` không được điền thì bỏ qua.

Nhờ vậy đơn nháp vẫn bị loại, và một đơn gửi lại bằng JSON vẫn chỉ tính 1 đơn.

**Đã thử 1 đơn thật (28/11/2026):** page QA EDU PHUONGEDU 07-11, Team EDU, số điện thoại giả. Kết quả:
- CRM nhận đơn, không bị từ chối.
- Dấu `"` trong tên khách và trong tên gói được Webcake tự thoát (escape).
- `fields` lên đúng dạng đối tượng, `variations` lên dạng `[]`.
- `status` ("New form") và `is_draft` ("is_draft") giống hệt cách gửi bằng danh sách.

Khác cách cũ:
- Webcake không điền `{{currency}}`, nên ô này nhận chữ "currency".
- `product` bị bỏ.

Tiền tệ và sản phẩm vẫn đúng (1199 PHP, đủ 2 tên sách) vì CRM đọc từ gói đã chọn.

**Mô phỏng cục bộ:** `PYTHONIOENCODING=utf-8 CRM_DB_ENGINE=sqlite python manage.py test crm_domain.sim_webcake_json -v 0`
