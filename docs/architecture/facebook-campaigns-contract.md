# Campaign Facebook — contract local

## CPQC chỉ lấy chi phí — 12/11/2026

Theo cập nhật [ADR-0037](../decisions/0037-insights-only-backend-collection.md), `insights_only` bỏ trường `actions` và các tham số chuyển đổi khỏi request Insights ở cả trang đầu lẫn trang tiếp theo. Operation gộp `account-insights` không truyền `metric`; metadata tài khoản, tiền tệ, múi giờ, kiểm quyền/revision và cursor vẫn giữ contract hiện có. Không đọc danh mục campaign ở luồng này. Khóa ID/ngày và Decimal giữ nguyên để chống trùng và đối chiếu chi phí.

Job mới lưu `lead_query={}` và không có số lượt đăng ký; dòng mới có `website_leads=null`, CPA không có dữ liệu. Job ready hoặc snapshot cũ có thông tin chuyển đổi vẫn giữ nội dung đã thu thập. Luồng Campaign đầy đủ còn cần chuyển đổi không bị đổi bởi nhánh CPQC. Chưa giảm số lần kiểm quyền hoặc thay quota trong thay đổi này; không dùng việc bỏ `actions` để tuyên bố tốc độ tương đương Apps Script.

## Lịch tự động — 26/10/2026

Theo [ADR-0055](../decisions/0055-configurable-crm-daily-collection.md), `GET/POST campaigns/schedule/` dành cho CEO/Leader theo Team scope hiện hành. POST gồm team, enabled, time HH:mm, version; kiểm CSRF, version, kết nối/account và quyền chạy nền trước khi bật. Trả trạng thái, lần bắt đầu gần nhất, lần tới; không trả khóa hoặc actor. Tắt lịch giữ checkpoint. Worker xác thực lại ERP bằng khóa riêng trước tạo/công bố, reuse collection/outbox; không gọi Meta từ request lưu cấu hình. Múi giờ Việt Nam, mỗi Team một lịch, bắt kịp tối đa một đợt sau downtime, không tạo đợt trùng.

Cập nhật 10/11/2026: `GET campaigns/schedule/?compact=1` giữ trạng thái lịch/collection nhưng không tính hoặc trả `selective` (danh sách nguồn và lịch sử). Mặc định vẫn trả đầy đủ; `check=1` vẫn đối chiếu tiền như trước. Cả hai biểu diễn giữ cùng kiểm quyền ERP, vai trò và Team. Panel đóng và biểu mẫu cấu hình dùng compact; panel mở mới tải chi tiết. Client gộp các lượt polling/focus đang chờ và bỏ response từ Team/kỳ hoặc trạng thái mở đã cũ; thao tác thay đổi vẫn buộc đọc lại trạng thái.

## Điều tiết thu thập — 23/10/2026

Theo yêu cầu người dùng, giữ nguyên checkpoint ready/complete khi tiếp tục đợt. Sau cooldown toàn nguồn, ưu tiên tài khoản chưa thử rồi tài khoản có lần thử cũ nhất; không lặp mãi tài khoản đầu. Lỗi tạm thời đủ ba lần chỉ chặn toàn đợt sau khi các tài khoản còn có thể thử đã được xử lý. Token/quyền/revision/dữ liệu không hợp lệ vẫn chặn ngay. Không công bố một đợt thiếu tài khoản. Nghỉ tối thiểu 20 giây sau tài khoản thành công. Không đổi API, công thức hay quyền.

Reader điều tiết chung các thread và mọi request Meta (kể cả permission/phân trang): khoảng cách cơ sở 5 giây; mức sử dụng cao nhất đọc từ X-App-Usage/X-Ad-Account-Usage/X-Business-Use-Case-Usage ở response thành công hoặc lỗi. Các ngưỡng vận hành local 60/80/90% tương ứng 15/30/60 giây; đây là chính sách bảo thủ của app, không phải hạn mức Meta bảo đảm. Giữ tốc độ thận trọng nếu thiếu header, tôn trọng thời gian phục hồi được trả về. Nếu thời gian chờ vượt deadline, trả rate_limit để CRM lưu retry_at. Cooldown trong DB vẫn giữ qua restart; reader pacing trong bộ nhớ khởi động lại ở mức cơ sở, không xóa cooldown CRM. Không ghi token, URL hoặc raw header vào log.

Theo [ADR-0034](../decisions/0034-team-facebook-campaigns.md), CRM sở hữu kết nối, snapshot và lịch sử nhận diện; ERP sở hữu Employee, Team, grant và employment. Không đọc database ERP từ CRM.

## API và quyền

Prefix `/api/v1/crm/campaigns/`. Mọi endpoint xác minh ERP session/grant/employment; POST yêu cầu CSRF. CEO mọi Team; Leader Team quản lý; Ads own; accountant bị từ chối. Dữ liệu chưa nhận diện chỉ CEO. Không trả token. Response private/no-store.

- `GET connections/?team=UUID`: metadata kết nối và tài khoản được phép xem.
- `POST connections/`: Team UUID, token, danh sách account_ids (tùy chọn); kiểm tra token và tài khoản qua Meta trước thay cấu hình. Phiên bản kỳ vọng bắt buộc khi đã có kết nối.
- `GET resets/?team=UUID`: lịch sử đã lọc; Ads chỉ tác vụ mình yêu cầu.
- `POST resets/`: account UUID, from/to ISO (1–31 ngày, không tương lai). Cùng key đang chạy trả lại tác vụ; khác kỳ đang chạy trả 409; giới hạn 60 giây/người/tài khoản.
- `GET resets/{uuid}/`: trạng thái đã lọc.
- `POST resets/{uuid}/publish/`: công bố ready sau kiểm quyền lại và kiểm phiên bản; lặp trả cùng kết quả, phiên bản cũ trả 409. Ads chỉ công bố tác vụ mình tạo; Leader/CEO có thể hoàn tất tác vụ trong scope.
- `GET report/?team=&from=&to=&employee=&account=&search=&page=`: danh sách/tổng đã lọc, tối đa 50 campaign/trang, mỗi campaign chứa ngày/chi phí/nhận diện; thiếu coverage trả null, không giả 0. Tổng chỉ có khi đủ coverage.

## Nhất quán và lỗi

Một job queued/running/ready trên connection/account; ready hết hạn cùng giới hạn 10 phút. Secret bất biến theo UUID/revision, không trong DB/queue/log. Thay kết nối hủy quyền công bố phiên bản cũ. Coverage account/ngày trỏ đến đúng một snapshot; thay kỳ chồng không cộng trùng. Ghi nhận snapshot/ngày atomically. Chưa đủ tài khoản không gọi toàn Team hoàn tất. Campaign key account ID + campaign ID. Decimal 24,6, currency/timezone nguyên nguồn.

Danh mục và Insights phải lấy đủ cursor, dữ liệu trùng mâu thuẫn bị từ chối; trùng giống nhau chỉ giữ một dòng nguồn. Worker request timeout 30 giây, retry tối đa 3, deadline 10 phút. Chỉ GET me/permissions, me/adaccounts, act_ID, act_ID/campaigns, act_ID/insights. Không redirect hoặc theo next URL. Lỗi chỉ dùng mã/thông điệp cố định.

## Acceptance / vận hành

Test role/scope/CSRF/redaction/employment; exact prefix/đổi tên/lịch sử; paging/zero/missing/Decimal/currency/timezone; concurrency/retry/token revision/worker restart/queue failure/atomic overlap. Regression nguồn CEO, Sheet, đơn và báo cáo. Backup CRM + secret riêng tư trước migrate, không thay debug/pilot. QA fixture giả riêng; Meta thật phải đối chiếu cùng kỳ/account/currency/timezone. UI panel đóng mặc định, xóa ô token sau lưu/đóng, không storage; staff không thấy credential. Chưa chuyển tổng nguồn thành CPQC nghiệp vụ.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## Luồng CPQC Insights bền — ADR-0037

Bổ sung 23/10/2026: GET collection ưu tiên đợt đang mở của chính actor trong Team, kể cả khi bộ lọc báo cáo đang xem kỳ khác; nếu không có đợt mở thì trả đợt mới nhất đúng kỳ như trước. UI ghi rõ kỳ thực tế của đợt, khóa tạo trùng và công bố sau kiểm quyền hiện hành khi ready. Không trả tiến độ/UUID của actor khác hoặc Team ngoài scope; không sửa kỳ/checkpoint của đợt đang chạy.

Đã chốt theo [ADR-0037](../decisions/0037-insights-only-backend-collection.md): không thay endpoint reset Campaign đầy đủ. Thêm GET/POST `campaigns/collections/` và POST `campaigns/collections/{uuid}/action/`. GET nhận team/from/to; POST thêm refresh boolean tùy chọn. Action: pause, resume, cancel, publish. Một đợt mở trên mỗi kết nối; cùng actor/kỳ trả lại cùng UUID, khác actor/kỳ trả 409 không lộ UUID. Mọi endpoint giữ session/grant/employment/scope/CSRF; tiến độ chỉ actor sở hữu xem, không trả payload hoặc thông tin tài khoản ngoài scope.

Đợt chốt kỳ và revision; từng tài khoản chốt ngày cuối theo timezone tại lúc bắt đầu. Mặc định tận dụng snapshot complete đúng actor/kỳ/revision; refresh=true lấy mới. Worker chỉ nhận UUID đợt, không session/token. Lease 12 phút cho worker giới hạn 11 phút; tác vụ account 10 phút. Checkpoint tài khoản ready/complete giữ qua restart; lỗi giữa trang tải lại tài khoản từ đầu, không cộng trùng. Beat 10 giây chỉ tiếp tục đợt đã được yêu cầu, không tự tạo kỳ mới. Quota theo retry_at; lỗi mạng tối đa 3 lần/account; token/quyền/revision/data lỗi dừng và cần thao tác rõ ràng. Đợt hết hạn sau 7 ngày.

Chỉ Insights campaign/ngày, ID và currency/date vẫn cần cho kiểm tra; không tải danh mục không phát sinh. Sparse row không sinh campaign giả; ngày không có dòng chỉ thành 0 nhờ coverage hoàn chỉnh. Công bố toàn đợt trong transaction sau kiểm quyền ERP hiện hành và source revision qua reader. Frontend mở lại có thể POST publish khi ready; backend không giả phiên để công bố. Các endpoint đầy đủ cũ giữ nguyên.


Cập nhật 15/10/2026: `GET campaigns/reset-progress/` bổ sung `covered_days`, `expected_days`, `covered_from`, `covered_to`, `coverage_complete` trên từng tài khoản được phép xem. Đây là phạm vi snapshot đã công bố cho kỳ yêu cầu, không phải số tài khoản đã lấy trong đợt hiện tại. Kỳ cần lấy được chặn đến hôm nay theo múi giờ tài khoản. Dữ liệu lịch sử không mất chỉ vì đổi revision token.


### 16/10/2026 — Giảm truy vấn khi công bố collection

Collection cùng credential/revision được xác minh Meta ở đầu và cuối publication transaction, thay cho xác minh lặp theo từng account. Từng job vẫn phải khớp source_revision của batch và scope ERP. Nếu kiểm tra cuối thất bại, toàn bộ dữ liệu và coverage trong transaction rollback; publication riêng một account vẫn giữ kiểm tra riêng. Không cache quyền token, không đổi allow-list, không đổi tỷ giá hoặc điều kiện campaign.

### Nhãn nguồn và cập nhật xếp hạng (16/10/2026)

Nguồn `facebook_sheet` hiển thị là **API trực tiếp** theo yêu cầu người dùng; CPQC lấy từ Facebook đã công bố, doanh số và số đơn vẫn từ nguồn Sheet đã nhập. Đây là thay đổi nhãn, không đổi contract hay nguồn của hai chỉ số đơn hàng. Khi view API đang mở và không có request báo cáo đang chạy, client đọc lại báo cáo CRM mỗi 30 giây và khi quay lại tab; không khởi tạo yêu cầu Meta. Xếp hạng tính lại theo doanh số trừ CPQC của kỳ được chọn khi nhận report mới. Giữ chốt thiếu dữ liệu/CPQC chưa xác minh; không coi số thiếu là 0 để xếp hạng.

## GET cost-details/ — bảng CHI PHÍ Facebook (16/10/2026)

Query: team (UUID bắt buộc), from/to (ISO cùng tháng, tối đa 31 ngày; thiếu cả hai dùng đầu tháng đến ngày công bố mới nhất trong scope), employee/account (UUID), product (chính xác), search (tên hoặc ID campaign), unassigned=1 (chỉ CEO), page (1-based, 50 dòng). Trả from/to, results, count, page, totals {spend theo tiền tệ, cpqc nullable}, coverage {accounts, complete_accounts, complete}, accounts/products trong phạm vi quyền, source_signature và policy/snapshot IDs trên từng dòng. Nhóm theo ngày, ITEM, employee, account, currency, rate. Giữ tiền nguồn chưa quy đổi, không tự đặt tỷ giá. CPQC lấy trực tiếp traces của phép converted dùng tại Thống kê; ngoài chính sách hoặc chưa nhận diện không cộng CPQC nhân sự.

Query row=khóa dòng và signature=source_signature tải campaigns phân trang theo cùng scope/bộ lọc; snapshot đổi trả 409, khóa ngoài scope trả 404. Lọc quyền trước nhóm/tổng/count/options. Phạm vi đọc hiện hành theo ADR-0069; CEO unassigned riêng. ERP authentication/employment và no-store kế thừa CampaignView. Đọc current CampaignCoverage cùng EmployeeCampaignCoverage mới hơn theo đúng quy tắc Thống kê; read transaction dùng snapshot PostgreSQL REPEATABLE READ READ ONLY theo [ADR-0062](../decisions/0062-nonblocking-report-snapshots.md), không chờ WriteLock của publishers; không Meta, không payload/secret. Endpoint report cũ giữ nguyên. Nút cập nhật dùng collections Team/kỳ, không account filter; refresh chỉ khi người dùng yêu cầu.

Bảng cost-details bỏ dòng inventory chi phí bằng 0 để không tải danh mục không phát sinh; coverage vẫn quyết định zero/thiếu. Không đổi kết quả phép quy đổi. Thời điểm snapshot và policy UUID được giữ trên nhóm; drawer chỉ tải campaign có chi phí tạo ra nhóm.

Backoff rate-limit được tính chung theo source_revision kể từ lần lấy thành công gần nhất (cửa sổ tối đa một giờ); đổi tài khoản không đặt lại chuỗi chờ 2/4/8/16/30 phút. Retry-After dài hơn vẫn được giữ. Luân phiên giúp xử lý lỗi riêng tài khoản, không thể vượt giới hạn toàn ứng dụng của Meta.

### 26/10/2026 — Giữ liên kết khi ERP đổi mã nhân sự

UUID vẫn là khóa nhân sự. Khi mã ERP đổi nhưng tên campaign còn dùng mã cũ, publication nhận diện thêm mã nguồn đã được gán chính xác trong `CampaignRecognition.history`. Chỉ dùng alias có duy nhất một cặp UUID/Team và UUID vẫn thuộc reference ERP hiện tại, cùng Team. Không đoán theo tên người; giữ ranh giới prefix. Mã ERP hiện tại có ưu tiên; mã lịch sử trùng nhiều chủ sở hữu hoặc ngoài scope không được dùng làm alias. Alias chỉ phục vụ attribution, không cấp quyền CRM.

Mã nguồn quảng cáo là định danh độc lập với mã dùng trong HR/chấm công; không yêu cầu đổi campaign hoặc Sheet theo mã HR. Preview nhập Sheet cũng dùng liên kết nguồn đã xác minh này để tự ghép UUID và giữ mã nguồn trong dữ liệu nhập. Mã nguồn mơ hồ vẫn yêu cầu ghép rõ, không đoán người và không sửa mã HR.

Lịch sử thiếu attribution chỉ được khôi phục khi tên nguồn khớp alias và toàn bộ lịch sử đã nhận diện của campaign cùng một UUID/Team. Không áp dụng cho chuyển người hoặc chuyển Team thật. Publication mới không sửa snapshot cũ. Công cụ vận hành `campaign_identity_repair.restore_missing` có preview mặc định, giới hạn Team/kỳ/UUID đã xác nhận, chỉ sửa dòng hiện đang công bố và chưa có nhân sự; tạo snapshot thay thế, giữ snapshot gốc, số tiền, tỷ giá, thời điểm lấy nguồn, audit và publication outbox. Sao lưu trước khi apply. Không có endpoint sửa dữ liệu công khai mới.

`GET collections/` bổ sung `busy_elsewhere` để chặn tạo trùng đối với Ads không được xem đợt người khác. Theo bổ sung ADR-0037 ngày 26/10, CEO/Leader được xem tiến độ và pause/resume đợt trong Team scope hiện tại dù khác người tạo. Không trả actor UUID, payload hoặc secret. Trả `can_publish`/`can_cancel` theo người tạo; server giữ publish/cancel owner-only, UI không tự công bố khi `can_publish=false`.

Cập nhật 03/11/2026: schedule/collection trùng bỏ qua khóa đang bận để không chiếm worker; account ready đánh thức công bố bằng tác vụ kiểm lại lịch, quyền và nguồn. Beat vẫn phục hồi. Evidence bổ sung thời gian thành công từng operation reader. Xem QA tối ưu.

Theo [ADR-0063](../decisions/0063-reader-call-coalescing-and-pacing.md), operation mTLS account-insights gộp metadata và trang Insights đầu, các cursor tiếp theo giữ API cũ. Pacer đo start-to-start, giữ quota/retry và state qua restart; telemetry tách pacing/HTTP/retry. Không cache quyền hoặc đổi phạm vi nguồn.

## Giới hạn tháng hiện tại — 04/11/2026

Thay quy tắc lấy tháng trước của ADR-0059/0061: chỉ nhận kỳ thuộc tháng hiện tại theo `Asia/Ho_Chi_Minh`, giới hạn ngày cuối theo múi giờ tài khoản. API tạo/resume/publish trả HTTP 400 với `code=period_closed`, `detail=Chỉ cập nhật tháng hiện tại`. Reader dùng cùng mã lỗi, kiểm tra trước mỗi request/retry và sau nhận kết quả. Chặn công bố khi kỳ vừa hết hạn, transaction rollback. GET lịch sử không bị chặn. Không ngoại lệ theo vai trò.

`crm_domain.current_month.stop_closed()` là thao tác idempotent: khóa cùng publication, hủy collection cũ, fail job chưa công bố và gỡ schedule reference/priority cũ; giữ payload đối soát và dữ liệu đã công bố. Lịch đang bật tiếp tục tháng mới với tần suất hiện có. Không purge queue.

## CPQC theo người/ngày — 04/11/2026

Theo [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md), GET/POST cpqc/refresh/ nhận team, employee, date; POST thêm mode known/missing. CEO/Leader theo scope, trả collection/progress hiện hành, không payload. Một lượt mở mỗi kết nối; trùng người/ngày trả cùng UUID. Chỉ cập nhật tháng hiện tại. Công bố EmployeeCampaignCoverage sau đối chiếu nguồn; Thống kê và Ads dùng chung overlay có provenance, giữ tiền người/ngày khác. Lịch toàn nguồn mới hơn thay thế overlay. Kiểm tra nguồn còn thiếu không được gọi là đã đủ toàn Team.



### Reload đủ phạm vi nguồn — 05/11/2026

Theo [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md), Reload một người/ngày ưu tiên nguồn đã biết rồi kiểm tra các tài khoản còn lại đã cấp. Chỉ tái sử dụng snapshot chung complete cùng revision trong 30 phút. Lượt mới công bố coverage chung, thay thế không cộng dồn; giữ lịch sử overlay để tương thích. API tiến độ phân biệt checked/remaining/failed, scope_changed và reconciled; waiting là yêu cầu bền vững đang chờ lượt hiện tại, có thể tạm dừng. Chỉ tuyên bố đủ nguồn được cấp khi đối chiếu tiền và coverage đạt. Không tự thêm tài khoản hoặc gán Team.


### Chi tiết CPQC: nguồn và thời điểm (13/11/2026)

`cpqc/trace/` bổ sung `source_status` (`scope=known_employee_accounts`, `published`, `expected`, `last_fetched_at`) và `refresh_unavailable_reason`. Đếm tài khoản đã biết của nhân sự trong phạm vi được xem, đúng ngày và bộ lọc tài khoản; snapshot chung hoặc overlay mới hơn của đúng người. Snapshot complete có số 0 vẫn được tính; lượt chưa công bố/lỗi không cập nhật số nguồn hay giờ lấy. Thời điểm là lần lấy nguồn gần nhất trong các snapshot đang dùng, không phải thời điểm hoàn tất toàn bộ nguồn. Không khẳng định bao phủ toàn Team.

Reload luôn có vị trí trong dialog; chưa được phép thì khóa nút và nêu lý do, không mở rộng quyền. Chi tiết tự đọc lại mỗi 30 giây/khi quay lại cửa sổ, giữ bảng đang có. Thay nhãn Đủ/Chưa đủ nguồn bằng thời điểm và số nguồn nhân sự. Không sửa tiền, công thức, lịch lấy hoặc dữ liệu lịch sử.

### Nguồn CPQC của Team (14/11/2026)

Theo [ADR-0080](../decisions/0080-leader-team-ad-accounts.md), đợt 1:

- `GET campaigns/source/?team=`: CEO, Leader và Ads trong phạm vi Team được xem. Trả về:
  - `source`: `fingerprint` (8 ký tự đầu của source revision), `checked_at`, `configured`. Riêng CEO và Leader thấy thêm `identity`, `app`, `permissions`, `businesses` khi đã có lần kiểm tra.
  - `accounts`: `account_id`, `access` (`readable`, `inactive`, `missing_permission`, `unknown`), Business Manager, `last_fetched_at`, lỗi gần nhất trong 3 ngày nếu chưa có lần thành công nào sau đó, `cpqc` (`counting` hoặc `blocked`), `shared_with`.
  - `can_refresh`.
- `GET campaigns/source/` (không có team): tóm tắt cho mọi Team trong phạm vi người xem.
- `POST campaigns/source/` với `{team, action: "refresh"}`: chỉ CEO hoặc Leader của Team (Leader có `team_read_access` thì Team phải nằm trong `write_teams`). Gọi Reader `source-info`, mỗi revision tối đa một lần mỗi 60 giây, lưu kết quả vào cache 24 giờ theo source revision.
- Không có token hay đoạn token nào trong response. Lỗi từ Reader trả 502 hoặc 409 và không được lưu vào cache.

### Token riêng theo Team (ADR-0080 đợt 2a, chưa triển khai)

- **`GET facebook/configuration/?team=`** trả `can_configure` (được đổi token hiện tại), `can_create` (được chuyển Team sang token riêng), `source` (`shared`, `own` hoặc `null`) và `shared_teams`.
- **Quyền** (server kiểm, giao diện chỉ ẩn nút):
  - Token chung `legacy`: CEO hoặc Leader được chỉ định (ADR-0038), vì đổi token ảnh hưởng mọi Team đang dùng.
  - Token riêng của Team: CEO hoặc Leader của Team đó (Leader có `team_read_access` thì Team phải nằm trong `write_teams`).
  - Chuyển sang token riêng: CEO hoặc Leader của Team, khi Team chưa có nguồn hoặc đang dùng `legacy`.
  - Các vai trò khác bị từ chối 403.
- **`POST facebook/configuration/`:**
  - `{team, action: "challenge", mode: "create"}` sinh `source` mới dạng `team-` kèm 12 hex. Không có `mode` thì là đổi token của nguồn hiện tại.
  - `{team, action: "rotate", envelope, source}` lưu token. `source` phải là nguồn hiện tại của Team, hoặc một nguồn `team-…` chưa Team nào dùng.
  - Khi chuyển nguồn, CRM đổi `source_id` của `CampaignConnection`, tăng revision và hủy tác vụ đang mở của riêng Team đó. Chi phí đã công bố giữ nguyên.
  - Ghi Audit `facebook_source_created` và `facebook_source_revision`, không chứa token hay envelope.
- **Tài khoản theo quyền token** (chỉ với nguồn riêng; `legacy` vẫn do CEO gán):
  - Sau khi lưu token và khi bấm Kiểm tra lại: tài khoản mới được thêm, tài khoản mất quyền chuyển `available=False`. Không xóa dòng nào.
  - Chỉ đánh dấu mất quyền khi danh sách đầy đủ và Team không có đợt thu đang mở.
  - Tài khoản đổi tiền tệ hoặc múi giờ mà đã có chi phí công bố thì bị tạm ngừng, không ghi đè.
  - Mỗi phiên `cost-run` thêm tài khoản mới từ `listing`, không bao giờ bỏ tài khoản.
- **403 theo tài khoản:** trong lượt chạy theo lịch, tài khoản bị Meta từ chối nhận mã `account_permission` và được cô lập như `invalid_data`; lượt vẫn công bố các tài khoản khác. Nếu mọi tài khoản của một nhóm đều bị từ chối, CRM gọi `status` một lần: token mất `ads_read` thì vẫn chặn cả lượt (`permission`).
- **Đọc theo nguồn:** mọi lần gọi Reader cho CPQC dùng `source_id` của Team. `campaigns/source/` trả thêm `kind` (`shared` hoặc `own`) và `shared_teams`.
- **Nhiều token (ADR-0124, 02/12/2026):** Team có token riêng thêm được Token 2…N (`CampaignToken`, tối đa 10). Mỗi tài khoản do một token đọc (`CampaignAccount.token`, trống = Token 1); job, nhóm chi phí, kiểm revision và công bố dùng nguồn của tài khoản. Tài khoản hai token cùng thấy thuộc token thêm trước. Một token không còn thấy tài khoản thì tài khoản chuyển sang token khác có thấy trong lần liệt kê gần nhất (`listed`); chỉ `available=False` khi không token nào thấy.

Cập nhật 17/11/2026 theo [ADR-0082](../decisions/0082-keep-only-published-cpqc-snapshot-rows.md): sau khi công bố, dòng `CampaignDay` của cặp (lượt lấy, ngày) không còn coverage/overlay trỏ tới bị xoá; bản ghi lượt lấy, bản gốc trước khi sửa mã nhân sự và đợt lấy còn mở vẫn giữ. Lệnh `purge_superseded_snapshots` dọn toàn bộ, chạy lại an toàn.

Cập nhật 17/11/2026 theo [ADR-0083](../decisions/0083-idle-accounts-daily-read-only.md): tài khoản nhóm `rotation` không vào lượt `daily_audit`; chỉ đọc một lần mỗi ngày ở khung xoay vòng (hôm qua + hôm nay). Có chi tiêu thì tự chuyển sang `recent_spend`.

## Tổng khi thiếu nguồn

Theo `packages/crm/src/domain/cpqc.ts`: còn thiếu tài khoản hoặc ngày thì CPQC đã lấy vẫn hiện, kèm cảnh báo "tạm tính" và `cost_complete=false`; không dùng để chốt %CPQC hay xếp hạng.
