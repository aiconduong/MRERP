# Contract MRECRM local

## Hạn mức API trong CPQC của Team — ADR-0144, 07/12/2026

- Cấu hình kết nối → Team → CPQC có hai tab: "Nguồn CPQC" (giữ nguyên) và "Hạn mức API". CEO, Leader (Team mình) và Kế toán xem; server từ chối vai khác.
- `GET /api/v1/crm/reports/api-quota/?team=` chỉ đọc, giữ 30 giây: tài khoản Facebook/Google của Team (% hạn mức riêng, lần đọc gần nhất, có số đến ngày nào, trạng thái), hạn mức chung (app, BM, nhịp đọc, giờ Meta cho chạy lại) và chuỗi 24 giờ theo 10 phút.
- Bộ đọc Facebook có `GET /v1/usage` (mTLS): số Meta báo ở lần gọi gần nhất, chỉ %, giây, giờ và mã `act_`; không gọi Meta, không có token hay URL. Worker CRM lấy mẫu mỗi phút (`crm_domain.sample_api_quota`) vào `crm_domain_apiquotasample`, giữ 7 ngày.

## Tỷ lệ Tổng kỳ — cập nhật tiếp 11/11/2026

Theo yêu cầu mới nhất, `metrics` và tổng kỳ từng nhân sự/Team dùng tổng CPQC / tổng doanh thu đang hiển thị × 100, cùng điều kiện dữ liệu và màu với tổng ngày; không lấy trung bình tỷ lệ ngày. Thay giới hạn tổng kỳ ở mục trước đó, giữ nguyên điều kiện bảng xếp hạng. Không đổi tiền, số đơn, cờ thiếu dữ liệu hoặc schema. `RATIO_VERSION=daily-and-period-observed-sales-v4` làm mới cache và bảng đang mở.

## Tỷ lệ CPQC theo ngày — 11/11/2026

Theo [ADR-0060](../decisions/0060-cpqc-report-integrity.md), ô ngày có `cost_sources_complete`, `ratio_scope=configured_sources` và `ratio_scope_mismatch`. Theo yêu cầu mới nhất ngày 11/11, tỷ lệ ngày dùng CPQC / doanh thu đang ghi nhận × 100; không bị chặn bởi `sales_scope_partial` nhưng giữ nguyên cờ này. Cần đủ nguồn CPQC cấu hình, doanh thu dương, đủ giá/ship và không chồng nguồn chưa xử lý. Tổng ngày dùng toàn bộ chi phí (kể cả chưa phân bổ/người bị ẩn) và doanh thu đang hiển thị; không sửa ô thiếu thành 0. Không khẳng định đủ doanh thu mọi trang. Thiếu giá của đơn đã nhận, thiếu nguồn CPQC, doanh thu 0 hoặc lọc tài khoản khác phạm vi vẫn trả tỷ lệ trống. Tổng kỳ/xếp hạng giữ tiêu chí cũ. Sản phẩm chưa xác định vẫn không có tỷ lệ riêng. Cache/freshness chứa `RATIO_VERSION` để bảng đang mở tải lại. Không thay tiền hoặc schema.

## Host bảng chi phí tại Quảng cáo — 10/11/2026

**Đã chốt:** `/crm/ads` dùng component riêng CRMAdvertisingWorkspace, tái sử dụng
CRMProductCosts và GET reports với `report_source=facebook_sheet&view=product_day`.
Giữ nguyên ý nghĩa payload product_costs, tổng tiền, quyền và API đồng bộ. View sản phẩm
tổng hợp mới trong Reports phải dùng contract riêng; không đổi nghĩa product_day đang
phục vụ chi phí. Tham số tab cũ tại /crm/ads được chuẩn hóa về màn chi phí, giữ các bộ
lọc from/to/team/employee/account. Không redirect route /crm/reports trong đợt này.

Chưa chọn Team không gọi báo cáo; đổi scope không hiển thị bảng cũ. Lỗi API ẩn dữ liệu;
timeout 45 giây có Thử lại. Freshness poll 30 giây khi trang hiện, publication đổi thì
tải lại báo cáo. SelectiveSyncPanel/ReportFacebookReset giữ cơ chế hiện hành. Không
migration, không ghi dữ liệu khi chỉ mở/lọc trang, không đổi reader/worker/scheduler.


## Cập nhật EDU PHP — 06/11/2026

Theo ADR-0068 bổ sung, Team config file được đọc theo UUID phía server, ưu tiên hơn mapping kết nối. API mapping nội bộ trả read_only/managed_by=team_config_file và không cho ghi đè file qua mapping nhân sự. normalized.version=webcake-books-php-v1 giữ config_hash, giá/ship PHP, lựa chọn nguồn và cảnh báo. team_mapping_unavailable/book_selection_missing giữ pending, không đổi sang VND.

ReportOrder.currency giữ PHP, Order.value VND null. Thống kê VND/count dùng chung ledger: count gồm đơn accepted, sales chỉ tiền VND, sales_partial khi có PHP chưa quy đổi. Revenue trace trả native_totals theo currency, tổng amount hiện hành vẫn VND; ship lấy normalized. API doanh số Quản lý đơn hàng giữ tổng riêng từng tiền tệ. confirm_price PHP chỉ CEO/Kế toán, yêu cầu currency=PHP khớp normalized; override gắn payload/config hash, không vượt các kiểm tra khác. Không sửa đơn accepted.

**Đã chốt** qua [ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md). Không phải Identity production.

## Ownership và authorization

MRERP sở hữu CRM access grant gắn Employee, Team, account/employment. CRM sở hữu Order/OrderLine, AdCost, Settlement, ImportBatch và Audit. CRM chỉ giữ UUID và display snapshot, không FK hoặc cross-read ERP DB. Mỗi request lấy context mới qua HTTP nội bộ cố định; mutation gọi POST context để MRERP kiểm CSRF. Timeout 5 giây, không retry mutation/redirect và không cache context. Không log cookie hoặc trả storage path.

MRERP: `/api/v1/integrations/crm/context/` GET/POST trả context/reference tối thiểu cho account hợp lệ đã có CRM grant; `/api/v1/people/access/crm/` GET/POST để CEO xem/cấp/thu hồi role, có version/audit. CEO được bootstrap CRM grant bằng migration; các vai trò khác phải được cấp rõ ràng.

## API CRM

**Bổ sung đã chốt theo feedback 09/10/2026:** `reports/` bổ sung `groups.employee_date` gồm `key` (Employee UUID hoặc `unassigned`), `date`, `count`, `value`, `ad_cost`. Đây là tổng hợp theo cặp nhân sự/ngày từ cùng queryset đã kiểm quyền và bộ lọc của báo cáo, không trả đơn hoặc liên hệ khách. Các nhóm và tổng hiện có giữ nguyên. Ngày không có đơn có count/value bằng 0; thiếu khoản chi là null, khoản chi 0 giữ 0. Chi phí chung giữ ở `unassigned`, không phân bổ; một đơn nhiều dòng sản phẩm chỉ đếm một lần.

Namespace `/api/v1/crm/`: `context/`, `orders/`, `orders/{uuid}/`, `costs/`, `settlements/`, `settlements/{uuid}/confirm/`, `reports/`, `templates/{kind}/`, `exports/{kind}/`, `imports/`, `imports/{uuid}/`, `imports/{uuid}/commit/`, `imports/{uuid}/source/`. kind: orders/costs/settlements. UI xem trước chia 50 thay đổi/trang, xác nhận vẫn toàn batch. List phân trang mặc định 50, tối đa 100; filter from/to/team/employee/source/status/search, ordering allowlist. Imports chỉ người tạo trong scope hiện tại hoặc company writer đọc; Ads bị chặn toàn bộ.

Preview lưu bản phân tích đã validation và baseline version từng object (0 nghĩa chưa có); POST commit với version batch, lý do sửa COD nếu có. Transaction khóa batch và khóa toàn cục ghi CRM (một hàng mutex) trước kiểm baseline/ghi để xử lý cả race tạo object mới. Retry batch đã commit trả kết quả trước. Có bất kỳ lỗi nào rollback toàn bộ. Team/phụ trách được xác minh lại khi commit.

Order import là snapshot đầy đủ dòng sản phẩm của từng mã đơn xuất hiện; không xóa đơn khác. Mã nguồn chỉ metadata. Mã Team đối chiếu Team.code, nhân sự đối chiếu Employee.employee_code; UUID ổn định là khóa lưu. Company order code và cost/settlement code unique, không fuzzy merge. Tiền Decimal không âm, JSON trả chuỗi Decimal để tránh mất chính xác; ô tiền COD/fee thiếu giữ null. File không được chứa công thức/macro, dòng quá giới hạn hoặc zip mở rộng quá 50 MB.

## COD

Settlement chưa xác nhận không góp tiền cho đơn. Confirmation cần version và order UUID có vận đơn trùng duy nhất; nhiều ứng viên không tự chọn. Sửa settlement đã xác nhận giữ before/after và lý do; trả về chưa xác nhận để kế toán kiểm tra lại. Thay vận đơn của đơn đã có settlement được xác nhận bị chặn.

COD tổng báo thu, tổng phí, tổng thực nhận chỉ có giá trị khi tất cả dòng liên quan có đủ cột tương ứng. Chênh lệch chuyển tiền = báo thu − phí − thực nhận. Chênh lệch thu hộ = COD phải thu − báo thu. Không có dòng xác nhận hoặc thiếu cột: chưa nhận/chưa có dữ liệu; không suy ra 0. Tiền thực nhận không được mặc định bằng giá trị đơn giao thành công.

## File và vận hành

File private tên UUID, tải có kiểm quyền, SHA-256; retention 90 ngày từ upload có Celery task/management command idempotent. Xóa file không xóa ImportBatch/data/audit. CRM DB/media/Redis/worker/Beat riêng. Backend chỉ development/test; frontend proxy namespace CRM trước `/api` ERP. Khi CRM lỗi ERP không gọi nó trong Dashboard.

## Hiệu suất tháng — ADR-0031

**Đã chốt** local qua [ADR-0031](../decisions/0031-crm-sales-performance.md). Tổng kết/mục tiêu unique Team UUID + Employee UUID + tháng (ngày 01); tiền Decimal 18/2 nullable, lợi nhuận signed. Mục tiêu có thể tạo trước tổng kết; chỉ bản xác nhận mới có số liệu dùng xếp hạng. Version chung bảo vệ cả nhập tổng kết và sửa mục tiêu.

- `GET performance/?month=YYYY-MM&team={uuid}&metric=personal_sales|clearance_sales|clearance_profit|completion` trả bảng, mục tiêu, dense rank, số tự tính riêng và chi phí chung. Team bắt buộc, scope kiểm trước query.
- `GET performance/{uuid}/` trả nguồn xác nhận, lịch sử và mục tiêu, không payload khách/file storage. Ads chỉ nhận lịch sử field hiệu suất, không file nguồn.
- `POST targets/` với Team/Employee/tháng/target/version (0 tạo mới)/reason. Leader/CEO; sửa mục tiêu cần reason, tháng cũ chỉ CEO. Khóa mutex CRM, revalidate refs và version; conflict 409.
- Import/template kind `performance`: tháng, mã Team, mã nhân sự và năm chỉ số. Khóa sinh từ Team/Employee/tháng; không fuzzy tên. Xác nhận publish, audit người/lý do/nguồn. Retry không tạo trùng; target đổi sau preview gây conflict. So sánh field nghiệp vụ, không metadata xác nhận.
- Reports giữ keys cũ và thêm nhóm `employee_uuid` với metrics, nhóm không phân công/chi phí chung. Ads reports cũ vẫn own; performance mới chỉ tổng hợp Team. Không dùng scope mới cho records/export/source.
- Context ERP thêm `performance_employees` (UUID/code/name/Team) trong scope, giữ `employees` own cho Ads. Không xuất hồ sơ HR hoặc credential.

Hiệu suất chọn một tháng; filters nguồn/trạng thái không áp dụng tổng kết. UI lưu tab/bộ lọc báo cáo trong URL, Back/Forward/reload giữ trạng thái.
## Trình bày báo cáo Ads gộp — 10/10/2026

UI local mặc định `view=employee_day` dùng nguyên `groups.employee_date`, tổng từng người từ `groups.employee_uuid`, tổng ngày từ `groups.date` và tổng kỳ từ `metrics` của cùng response. Không nhân chéo các aggregate để suy ra dữ liệu ngày/người. Đổi cửa sổ 3/7 ngày không đổi query nghiệp vụ hoặc tổng kỳ; bộ lọc áp dụng qua URL, các view `employee_uuid`, `team_uuid`, `date` giữ lại. Không có endpoint, schema hoặc quyền mới.

`Doanh thu đơn` là nhãn hiển thị của giá trị đơn (`value`), không phải tiền đã nhận. Tỷ lệ = chi phí / giá trị đơn, làm tròn hai chữ số trước khi tô màu tham chiếu ảnh; cost null hoặc mẫu số 0 không có tỷ lệ. Không thay chính sách thiếu dữ liệu của API và không chia chi phí chung cho nhân sự. Bảng chỉ hiển thị tập dữ liệu server cho phép; quyền xem đơn chi tiết giữ nguyên.

## Facebook source local — ADR-0032

Namespace `facebook/`: GET status, GET accounts, POST accounts/refresh; GET/POST fetches; GET fetches/{uuid}, GET fetches/{uuid}/rows. CEO-only ở server, CSRF cho POST, context ERP xác minh mỗi request. Input fetch: account_id, from, to; output snapshot ID/status. Một tác vụ active/tài khoản; cửa sổ 31 ngày theo múi giờ nguồn; worker GET Meta bằng token server. Queue chỉ ID. Snapshot khóa dòng campaign/ngày, tiền Decimal, account/currency/timezone snapshot. Chỉ publish sau toàn bộ trang; worker retry không cộng trùng. Lịch sử và rows phân trang 50. Timeout 10 phút, stale job chuyển failed khi đọc/tạo job kế tiếp. Token không trả về hoặc lưu DB/log. Không đổi contract reports/costs.


### Bổ sung được duyệt 12/10/2026 — nhập token trong app

Yêu cầu trực tiếp mới cho phép CEO có CRM grant dán Access Token hiển thị rõ vào tab nguồn Facebook, thay bước bắt buộc dùng launcher. Nút Hướng dẫn mở các bước và hyperlink Meta. `POST /api/v1/crm/facebook/token/` kiểm phiên/quyền/CSRF, ghi atomic secret local; không trả token, không lưu DB/log/queue/browser storage. Ô nhập được xóa sau khi lưu thành công; server không có API đọc lại token. Backend mount secret có quyền ghi, worker chỉ đọc. Công cụ local cũ vẫn dùng được. Kiểm thử role/CSRF, token sai, lỗi ghi không lộ secret, nhập/lưu/reload và mobile. Đây là thay thế giới hạn chỉ nhập token bằng công cụ local của ADR-0032, chưa áp dụng production.


### Chốt token chỉ đọc — 12/10/2026

Theo yêu cầu mới, từ chối lưu/sử dụng token chưa xác minh đầy đủ quyền. Chỉ chấp nhận ads_read (bắt buộc) và public_profile (tùy chọn); mọi quyền granted khác, dữ liệu quyền bất thường hoặc lỗi xác minh đều chặn. Xác minh trước lưu và trước khi đọc tài khoản/Insights trong mỗi client backend/worker; token cũ không được miễn kiểm tra. Không tự thu hồi quyền ở Meta. Launcher nhập file trực tiếp ngừng dùng để tránh bỏ qua kiểm tra. Dữ liệu đã lấy vẫn xem được. Đây là hàng rào trong app, không phải cách ly token khỏi agent có toàn quyền máy; chốt cách ly ngoài môi trường Codex chưa triển khai.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** POST imports/ với kind=sheet_metrics nhận team_uuid, from, to, orders_tsv, costs_tsv, orders_empty, costs_empty, mapping (mã → UUID). Header TSV: Ngày, Mã nhân sự, Doanh số hoặc CPQC. Preview trả uuid/version/errors/warnings/unmapped/changes. POST imports/{uuid}/commit/ nhận version, reason, complete=true; conflict 409. GET imports/{uuid}/ trả dữ liệu chuẩn hóa còn hạn. reports/?report_source=sheet&from=&to=&team=&employee= trả source, coverage, metrics, groups với composite key Team/Employee; thiếu coverage trả null metrics. Một kỳ không quá một tháng lịch. Ngày thiếu năm theo năm kỳ; tiền Việt Nam, tối đa 6 chữ số lẻ và 18 chữ số nguyên, không âm. Giới hạn mỗi nguồn 20.000 dòng/2MB. Mỗi Team/ngày có bản công bố atomic và version; commit kiểm baseline cả ngày trống. Dòng nguồn hết hạn 90 ngày được xóa, không xóa tổng lịch sử.


## Nhập theo nhân sự — cập nhật được duyệt 13/10/2026

**Đã chốt theo yêu cầu tiếp tục nâng cấp:** mặc định chọn Team và một nhân sự ERP trước khi nhập. Nguồn chi phí gồm Ngày/CPQC; nguồn đơn gồm Ngày/Doanh số, mỗi dòng là một đơn. Nhận TSV dán hoặc file XLSX/CSV/TSV hai cột theo mẫu, không chạy công thức. Có thể chỉ cập nhật một nguồn. Nguồn không chọn và nhân sự khác được giữ nguyên; ngày không phát sinh chỉ thành 0 trong nguồn/người/kỳ đã xác nhận. Chưa nhập giữ null, tỷ lệ chỉ có khi đủ cả doanh số và CPQC.

API sheet_metrics bổ sung employee_uuid và sources (orders/costs), orders_file/costs_file tùy chọn. Nếu có employee_uuid, server kiểm nhân sự thuộc Team hiện hành; không cần mapping/mã trong dữ liệu. Không truyền employee_uuid giữ luồng nhập Team cũ. Preview lưu phạm vi, nguồn, baseline; commit atomic merge người/nguồn, kiểm xung đột Team/ngày và lý do thay thế. Metadata nguồn/ngày giữ phiên bản riêng từng nguồn; dòng raw private 90 ngày như trước. Không thay Order/AdCost, quyền hoặc bố cục bảng.

Acceptance bổ sung: chi phí trước rồi đơn; nhập lại chi phí không đổi đơn/người khác; null khác 0; sai Team/UUID; file công thức/cột thừa/sai ngày; preview cũ conflict; lịch sử phục hồi đúng phạm vi; desktop/mobile. Local, không seed dữ liệu đang dùng.


## Bảng Team cố định — phản hồi thay thế 13/10/2026

**Đã chốt:** bỏ dropdown đổi người tại dòng. Chọn Team tự hiện đầy đủ danh sách nhân sự ERP trong quyền, kể cả chưa có bản nhập; từng người có bốn dòng theo ngày, dữ liệu ghép bằng Team UUID/Employee UUID/ngày. Thiếu dữ liệu giữ null/—, không tạo số 0. Giữ dữ liệu lịch sử đúng Team nghiệp vụ, không chuyển số theo tên hoặc cơ cấu hiện hành. Nguồn Sheet mặc định hiện tất cả dòng; sau nhập trở về bảng Team. Giữ bộ lọc nhân sự tùy chọn trên toolbar, bố cục/cuộn ngang/toàn màn hình. Yêu cầu này thay thao tác chọn người tại dòng vừa thêm.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](../architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## CPQC Facebook và tổng hiện có — ADR-0036

Đã chốt local theo [ADR-0036](../decisions/0036-campaign-cpqc-report.md). `report_source=facebook_sheet` dùng CPQC từ snapshot campaign với policy phiên bản, số đơn/doanh số từ Sheet; không cộng hai nguồn CPQC. Tổng cộng các giá trị đã có theo từng chỉ số, trả null nếu không có giá trị; coverage và ratio_applicable đi kèm. Không cần đủ tháng mới hiện tổng.

CEO tạo preview policy theo Team/kỳ: tài khoản/currency/rate, chế độ campaign all_recognized hoặc selected với account_id/campaign_id, căn cứ và xác nhận phạm vi tài khoản. POST preview không đổi báo cáo; commit kiểm policy/source baseline và scope, lưu phiên bản immutable. GET report chỉ đọc snapshot đã công bố, không gọi Meta. API nhóm `/cpqc/`: policy options/history, preview, commit UUID, trace theo người/ngày. Aggregate theo quyền Sheet; trace CEO/Leader Team/Ads own, kế toán không đọc raw. Không hard-code EDU hay tỷ giá. Thiếu policy, tỷ giá, nguồn hoặc nhận diện không chuyển thành 0.


## Bổ sung 14/10/2026 — tiếp tục nguồn thiếu, chặn tổng thiếu

Theo yêu cầu mới, CPQC một ngày chỉ được công bố khi có snapshot hoàn tất của tất cả tài khoản trong policy và danh sách được cấp khớp policy. Ngày thiếu dù có chi phí dương vẫn null, không cộng vào tổng kỳ. Tổng của ngày đủ nguồn vẫn hiển thị dù chỉ có một ngày; coverage tiếp tục chỉ rõ chưa đủ cả tháng. Không đánh đồng đủ tài khoản với đã đối chiếu đúng nghiệp vụ Sheet.

GET `/api/v1/crm/campaigns/reset-progress/?team=&from=&to=` trả tài khoản trong scope, tác vụ mới nhất đúng kỳ/revision và retry_at. Quyền và field redaction giống nguồn campaign; Ads chỉ thấy tác vụ của mình. Tiến độ dùng CampaignReset lưu bền; mở lại trang và bấm tiếp tục chỉ thử nguồn chưa hoàn tất. POST reset/publish từ chối trong thời gian nghỉ nguồn, trả code=rate_limit và retry_at. Thời gian nghỉ được lưu trong CRM, theo Retry-After nguồn hoặc backoff 120–1800 giây; tôn trọng thời gian nguồn yêu cầu nếu dài hơn. Không cache/bỏ kiểm tra quyền token.

Giao diện chạy tuần tự, nghỉ năm giây giữa các nguồn, tự chờ quota; có Tạm dừng, panel đóng/mở độc lập. Rời trang dừng gửi tác vụ mới; tác vụ đã gửi vẫn chạy, kết quả ready giữ tối đa 24 giờ và chỉ được công bố sau kiểm tra phiên ERP/quyền/revision mới. Thu thập vẫn giới hạn 10 phút mỗi tác vụ. Không tuyên bố chạy nền khi trình duyệt đã đóng. Migration 0010 chỉ thêm retry_at, cần backup trước cập nhật local.

Reset progress hỗ trợ `since` ISO timestamp có múi giờ: chỉ tính tác vụ tạo từ mốc bắt đầu làm mới. UI lưu mốc không nhạy cảm này trong URL `facebook_refresh_since`; reload tiếp tục đúng đợt, không coi snapshot cũ trước mốc là kết quả mới. Không lưu token/cookie trong URL.

## Thu gọn Thống kê và chi phí theo sản phẩm — 16/10/2026

**Đã chốt theo kế hoạch người dùng duyệt.** Giữ Sheet đã xác nhận làm mặc định và Facebook + Đơn Sheet là nguồn độc lập. Panel Dữ liệu mặc định đóng, gom nhập Sheet, tiến độ Facebook và quy tắc CPQC theo quyền hiện hành; không sửa số liệu hoặc tác vụ đang chạy.

`GET reports/?report_source=facebook_sheet&view=product_day` bổ sung `product_costs`: `rows[{name,ad_cost,days[{date,ad_cost}]}]`, `days[{date,ad_cost,complete}]`, `ad_cost`, `complete`. Tiền là chuỗi Decimal hoặc null. Các field báo cáo cũ giữ nguyên. Tổng hợp dùng cùng coverage/policy/trace CPQC đã công bố, không gọi Meta. Leader/CEO/Kế toán theo scope báo cáo; Ads chỉ nhận tên sản phẩm của chính mình và bị từ chối khi yêu cầu người khác. Không trả campaign ID, tên campaign nguyên bản hay nguồn nhập. API phiên/grant/employment vẫn fail-closed.

Tên sản phẩm lấy từ cấu trúc mã nhân sự-VIT/TEST-sản phẩm-[AD…]; tên không có hậu tố chỉ chấp nhận khi phần sản phẩm không có dấu phân cách mơ hồ. Chuẩn hóa khoảng trắng/hoa thường, không sửa chính tả hoặc ghép tên gần giống. Không nhận diện được vào nhóm Chưa xác định sản phẩm, giữ tiền trong tổng. Đây không phải mapping danh mục Product ERP/CRM. Thiếu nguồn không thành 0; tổng kỳ cộng phần đã biết và giữ trạng thái chưa đầy đủ.

Nguồn Sheet hiện không có chiều sản phẩm: view=product_day vẫn trả báo cáo Sheet nguyên trạng; UI báo chưa có chi tiết sản phẩm và giữ bảng nhân sự. Không lấy Facebook thế vào Sheet. Không migration, không đổi tỷ giá hay phép tính CPQC.

## Sửa cách xem sản phẩm theo ảnh Sheet — 16/10/2026

**Đã chốt theo phản hồi ảnh mới:** thay bảng sản phẩm có cột ngày bằng bảng dòng chi tiết Ngày / ITEM / Nhân sự / Ghi chú / CPQC (VND) / Tỷ giá. `product_costs.details` bổ sung `date, product, employee_uuid, employee_code, employee_name, currency, rate, ad_cost, note`. Cộng cùng ngày/sản phẩm/nhân sự/tiền tệ/tỷ giá; tỷ giá khác giữ dòng riêng. Các hàng không phát sinh chi phí không thêm vào bảng chi tiết. Không có nguồn NOTE trong Meta thì note=null; không tự điền AGENCY theo ảnh. Tổng kỳ độc lập phân trang và giữ nguyên công thức.

Thay hành vi fallback mô tả trước đó: nguồn Sheet thiếu chiều sản phẩm hiển thị trạng thái chưa có chi tiết và nút về bảng nhân sự; không tiếp tục hiển thị bảng nhân sự khi chọn Sản phẩm. Có nút chuyển tường minh sang chi tiết Facebook (cần Team), không tự đổi nguồn. Dữ liệu Sheet không bị sửa hoặc thay thế.


### Chi tiết Sheet từ (CHI PHÍ) — 16/10/2026

Theo yêu cầu trực tiếp, nhập bản đọc chi phí sản phẩm vào SheetCostSnapshot riêng, không ghi SheetDay, AdCost hoặc Order. GET reports nguồn sheet với view=product_day trả product_costs khi có bản chi tiết. Giữ nguyên giá trị CPQC hiển thị đã sao chép; không nhân tỷ giá lần nữa. Không suy đoán tiền tệ khi nguồn không có cột tiền tệ. Tên sản phẩm, NOTE và từng dòng trùng được giữ nguyên; source_row định danh dòng trong bản nhập. Tổng chi tiết độc lập với tổng nhân sự đã xác nhận, không tuyên bố khớp giá trị nền của công thức.

Nhập local qua hàm import_details với tham chiếu nhân sự lấy từ API ERP, kiểm tra mã chính xác/duy nhất, cột và Decimal; khóa transaction và hash chống nhập lặp. Bản mới thay bản chi tiết Team đang đọc, giữ lịch sử. Không có API ghi mới. Báo cáo lọc Team trước đọc bản nhập và lọc nhân sự trước tổng hợp; Ads chỉ thấy dòng của mình. Không trả tài khoản quảng cáo hoặc dữ liệu nhân sự khác trong product_costs. Ngày chưa đọc không thành 0; complete=false cho bản sao chưa được xác nhận đầy đủ.


Theo yêu cầu 16/10/2026, chi tiết (CHI PHÍ) bổ sung ads_spend (Decimal string từ cột G) và account_name (cột H), sau khi lọc quyền nhân sự/Team như các dòng chi tiết. Không suy diễn currency, không tính lại CPQC. Bản nhập v2 giữ hai trường này và không ghi đè snapshot v1.

### 16/10/2026 — Tên TK chạy trong Thống kê API

Nguồn facebook_sheet nhận account (CampaignAccount UUID tùy chọn). Server kiểm Team/own scope trước tính CPQC; ngoài scope trả 403. Response bổ sung accounts (uuid, account_id, name) đã lọc quyền và selected_account. Cả tổng kỳ, người/ngày, sản phẩm và trace chỉ cộng snapshot của tài khoản được chọn, dùng nguyên policy/rate. Coverage chi phí xét nguồn đã chọn, không biến ngày thiếu thành 0. Doanh số/số đơn vẫn từ Sheet theo Team/nhân sự/kỳ, không phân bổ theo tài khoản. Không account giữ hành vi cũ; nguồn sheet không đổi. UI Tên TK chạy hiện trên thanh lọc API, giữ trong URL qua đổi cách xem/ngày; đổi Team hoặc nguồn xóa account. Trace nhận cùng account. Không tạo lượt Meta khi lọc.

### Website Lead trong trace CPQC (thử nghiệm, 16/10/2026)

GET /api/v1/crm/cpqc/trace/ giữ contract cũ và thêm mỗi row: website_leads (decimal string hoặc null), leads_available (boolean), cpa (decimal string hoặc null), lead_query (object căn cứ attribution). Reader Insights nhận lựa chọn cố định metric=website_lead, không nhận fields/URL tùy ý; chỉ nhánh này lấy actions và trả website_leads. Kết quả cũ không suy thành 0. CampaignReset giữ lead_query độc lập payload tạm; CampaignDay.website_leads nullable. Token/quyền/phân trang/phạm vi trace không thay đổi.

GET /api/v1/crm/cpqc/trace/ nhận thêm `unit` (ADR-0096, người dùng 21/11/2026): ô của khối GG (`unit=GG`, hoặc người Ads Google bị buộc vào khối GG) trả các campaign Google CRM đã lưu (`source: google`), cùng số và tỷ giá với bảng khối GG; giữ cả người đã nghỉ; bộ lọc `account` là tài khoản Google của Team; `source_status` đếm tài khoản Google có lượt đọc thành công ngày đó trên số tài khoản chưa đóng (tài khoản CANCELED chỉ được đếm khi vẫn đọc được ngày đó); không có Reload tay. Khối FB và cả Team giữ nguồn Facebook.

### Điều chỉnh thử nghiệm 16/10/2026: CompleteRegistration

Theo yêu cầu tiếp theo, lượt lấy mới dùng duy nhất offsite_conversion.fb_pixel_complete_registration thay website Lead. Reader hỗ trợ metric cố định website_registration bên cạnh website_lead tương thích; trường website_leads/cpa giữ shape để không phá client, ý nghĩa xác định bằng lead_query.action_type của từng snapshot. Dữ liệu cũ không gắn lại nhãn sự kiện. Giao diện ẩn mã ngoặc [AD…] bằng formatter, không sửa tên gốc/database/Meta. Lấy lại EDU 01/10 trong phạm vi 15 tài khoản phát sinh, chỉ công bố nếu so sánh chi phí với bản hiện hành không đổi.

## Projection Ads cho MRERP — ADR-0047

GET /api/v1/crm/rewards-leaderboard/?month=YYYY-MM&report_source=sheet|facebook_sheet&sort=revenue|profit|ratio trả month/source/sort/results; mỗi row có employee_uuid/employee_code/display_name, teams (uuid/name/sales/ad_cost), sales/ad_cost/profit/ratio dạng decimal string nullable, complete và rank nullable. Mặc định tháng hiện tại/sheet/revenue. Theo xác nhận 04/11/2026, revenue xếp doanh số giảm dần, không phụ thuộc CPQC; null không có hạng và đứng sau 0. ERP dùng revenue cho cả snapshot cũ (xếp lại từ sales đã công bố) và API trực tiếp; profit/ratio chỉ giữ tương thích. Cộng Team theo UUID trước khi xếp, đồng hạng 1/1/2; nguồn và null/0 dùng cùng hàm report CRM. Không trả source rows, campaign/accounts, khách, đơn hoặc token.

Thêm `top=1..5` (ADR-0135, cho Bảng tin): xếp theo doanh số, bỏ người doanh số 0 hoặc chưa có, mỗi row chỉ `employee_uuid/employee_code/display_name/team_name/rank` (Team có doanh số lớn nhất), kết quả chung toàn công ty giữ 10 phút trong cache CRM theo tháng và nguồn. Không có `top` thì giữ nguyên như trên và không qua cache.

RewardsSessionBridge gọi fixed sibling /api/v1/integrations/crm/rewards-context/ bằng cookie như bridge local; context cần purpose=rewards_leaderboard và role=rewards_reader. ERP xác minh view_rewards và account/employment, trả Employee/Team reference tối thiểu gồm lịch sử cơ cấu. API CRM thông thường vẫn chỉ dùng context grant cũ. Đọc cross-Team dùng cùng publication lock, không lấy Meta. Chỉ local/test; [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md).

## Đồng bộ bảng hạng sau công bố — ADR-0049 Accepted

Người dùng đã duyệt kết nối service và bật local ngày 23/10/2026. CRM ghi ReportPublication cùng transaction khi công bố campaign, Sheet hoặc quy tắc CPQC. GET không tạo event. POST `/api/v1/crm/ranking-sync/` chỉ đọc event theo cursor hoặc projection Ads của tháng với hai cách sắp xếp. Khóa riêng Ed25519, JWT tối đa 30 giây ràng buộc body/method/path, không nhận session thay cho signature; không trả token, order, customer, campaign hoặc Sheet thô. ERP sở hữu snapshot/cursor/retry, không truy cập database CRM. Xem [ADR-0049](../decisions/0049-ranking-publication-sync.md).

## Company orders — ADR-0056

`POST imports/` thêm multipart kind=company_orders, file, timezone (IANA, mặc định Asia/Ho_Chi_Minh), mapping (JSON source_code → employee UUID). Trả uuid/version/rows/errors/counts/committed_at/result; rows có row_number/state/errors, thông tin nguồn và mapping đã kiểm scope. `GET imports/{uuid}/` giữ đúng payload loại mới. `POST imports/{uuid}/commit/` dùng version, recheck mutex/classification/refs; conflict 409, retry idempotent.

`GET company-orders/review/?page=&team=&employee=`: pending trong quyền, 50 dòng/trang, count toàn scope/filter, matches chỉ các đơn nguồn/đơn CRM trong quyền (tối đa 20 ứng viên hiển thị). `POST company-orders/review/{uuid}/`: version, action=keep|exclude, reason bắt buộc tối đa 1000; khóa ghi chung, audit. State pending không có Order; keep tạo một Order và một OrderLine chưa biết số lượng/giá, exclude chỉ lưu kết quả kiểm tra. Không tự gộp/xóa đơn cũ.

`GET orders/` thêm product (khớp tên chính xác không phân biệt hoa/thường), groups.date/team/employee/product và review_count (tổng hàng chờ trong scope, độc lập bộ lọc danh sách). count là tổng đơn trong bộ lọc trước phân trang. Detail của manager thêm company_import chỉ gồm ngày/múi giờ/mã nguồn/gói/URL/dòng/batch; không trả cho Ads. Order.value, OrderLine.quantity/unit_price nullable; snapshot giữ JSON null. Báo cáo CRM cũ trả null tổng tiền nếu có đơn thiếu tiền; Sheet/ranking không đổi. File gốc private 90 ngày, nguồn và audit trong DB giữ theo policy nghiệp vụ.


Cập nhật 31/10/2026: File đơn hàng công ty không cung cấp trạng thái giao hàng; đơn nhập và đơn được giữ từ hàng chờ dùng “Chưa có dữ liệu giao hàng”. Migration 0017 sửa mặc định “Chưa giao” chỉ cho đơn có nguồn nhập công ty, phiên bản 1 và chưa có audit chỉnh sửa; ghi audit và tăng phiên bản. Không suy ra đã/chưa giao từ UTM. Quản lý đơn hàng giữ tìm kiếm ở ngoài, các bộ lọc chi tiết mở bằng nút Bộ lọc có số điều kiện đang áp dụng.


API đơn hàng bổ sung tìm kiếm tên khách/SĐT cho vai trò được đọc thông tin khách; Ads không được dùng các trường này làm điều kiện tìm kiếm (kể cả để suy ra số lượng). API hàng chờ trả thêm `duplicate_group` là khóa phân nhóm và `matches[].uuid` cho dòng nguồn liên quan đã qua kiểm tra scope. Đây chỉ là định danh phục vụ bố cục; quyền xử lý và kiểm tra phiên bản vẫn tại server. Các nhóm có thể trải qua nhiều trang, không dùng phần hiện trên trang để kết luận toàn bộ nhóm đã xử lý.


Điều chỉnh được duyệt: danh sách đơn ưu tiên Campaign / Landing page; tên khách chỉ hiện khi mở chi tiết. `marketing.campaign_name` lấy duy nhất từ `utm_campaign` của URL nguồn, không đoán từ tên sản phẩm hay mã nhân sự; thiếu/không rõ ghi Chưa có tên campaign. `marketing.landing_url` chỉ giữ HTTP(S) host/path, bỏ query/fragment và từ chối URL có credential. API không trả raw nguồn cho Ads; quyền xem đơn vẫn theo scope hiện có.


Theo [ADR-0057](../decisions/0057-combo-order-sales.md): GET orders trả pricing (amount, currency, shipping, source, version), can_edit_price và sales theo total/employee/team/date/product. Mỗi nhóm có count, priced_count, currencies. POST orders/{uuid}/price/ hoặc company-orders/{source_uuid}/price/ nhận version, amount, currency, shipping nullable, reason. POST imports/{uuid}/rows/{row_number}/price/ nhận cùng body, trả preview và version mới. Giá không âm, tối đa 18 chữ số với 2 số lẻ; stale version trả 409, Ads trả 403, ngoài scope trả 404. Tiền tệ nhận PHP/VND/USD/THB/MYR/SGD/EUR/GBP/IDR; không quy đổi. Quy tắc nghi trùng/fingerprint không đổi.


Thống kê đơn hàng mặc định nhóm Ngày · Nhân sự: API sales.employee_day nhóm theo ngày nguồn của đơn và UUID nhân sự, trả date, employee_uuid, count, priced_count, currencies. Cộng toàn bộ đơn trong bộ lọc, không chỉ trang hiện tại; tiền hàng không gồm ship, không gồm dòng chờ nghi trùng. Một người ở nhiều Team trong ngày chỉ có một dòng tổng trong phạm vi đang lọc. Ngày mới nhất hiển thị trước.

### Reports combo overlay
ADR-0058: GET reports với report_source=facebook_sheet trả sales_source=accepted_company_orders, sales_fx (currency/target/rate/source/checked_on/provisional), sales_partial trên metrics/groups và priced_count trên employee_date. Count/value từ accepted sources, null khi không có dữ liệu; unknown currency không quy đổi. CPQC/account scope không đổi; không trả PII. Hàm report_cpqc dùng cho ranking không đổi.

### Interval schedule / freshness
ADR-0059: campaigns/schedule GET/POST thêm mode=daily|interval (interval cố định 30 phút); time bắt buộc với daily, request cũ giữ daily; kiểm version. GET trả last_success_at, last_fetched_at, error_code an toàn và collection tiến độ. GET reports/freshness với team/from/to và employee/account tùy chọn trả version, data_through (ngày mới nhất đủ scoped accounts trong kỳ, không khẳng định các ngày trước đều đủ), partial_through, fetched_at, published_at, enabled/mode/state/error_code; không trả PII hoặc token.

Schedule GET bổ sung priority_from/priority_to (nullable; vận hành nội bộ có audit), không nhận các trường này qua POST. Khi có priority, scheduler hoàn tất collection hiện tại rồi ưu tiên coverage thiếu của khoảng được chỉ định trước recent. Bỏ priority khi đủ coverage.

### CPQC integrity — ADR-0060
Report toàn Team cho CEO/Leader bổ sung unassigned_ad_cost (chuỗi Decimal) và dòng employee_uuid=null, tên Chưa phân bổ. Không trả khoản này cho Ads hoặc bộ lọc một nhân sự; không trả tên campaign chưa nhận diện. Product costs bổ sung unassigned_ad_cost riêng, không giả tạo dòng sản phẩm. Xem [ADR-0060](../decisions/0060-cpqc-report-integrity.md).

## CPQC chọn lọc — ADR-0061

GET `/api/v1/crm/campaigns/schedule/?team=UUID` với mode selective bổ sung `selective`: slots, accounts (priority/reason/fresh/checked_today/date/fetched_at/state/error_code/retry_at), checked/expected, yesterday_checked, history. Evidence gồm tiền nguồn/lưu, chênh lệch, số dòng, thời gian thu thập/công bố và lượt gọi reader/trang; không chứa credential hoặc payload campaign.

POST schedule giữ version/enable/time, thêm mode selective. POST `/api/v1/crm/campaigns/schedule/run/` nhận đúng `{team}` yêu cầu lượt chọn lọc ngay, từ chối 409 nếu còn đợt mở. CEO/Leader trong scope; dùng người cấu hình để kiểm quyền chạy nền. GET schedule với `check=1&from=YYYY-MM-DD&to=YYYY-MM-DD` đối chiếu snapshot CPQC trong kỳ: source, assigned, unassigned, excluded, report, difference (chuỗi Decimal), coverage_complete, status matched/incomplete/mismatch, issues, version. Không gọi Facebook khi đối chiếu bản lưu.

Collection thêm selective/telemetry; item có date_from riêng. Endpoint publish job/batch selective từ chối 409; scheduler đối chiếu và công bố. Event ranking-sync chờ ổn định 30 giây trước khi trả cho cursor. Xem [ADR-0061](../decisions/0061-selective-cpqc-five-slots.md).

## Webcake pilot inbox — ADR-0064

POST `/api/v1/crm/webcake-test/receive/`: giữ header xác thực riêng; giới hạn body 16 KB. Response 201 mới/200 lặp gồm test, received, receipt_id, duplicate, state, reason, trace_id. received=true chỉ xác nhận lưu bền vững. Trường phụ bỏ qua; tiền/UUID từ cấu hình server. Gửi lại khác dữ liệu nghiệp vụ được ghi conflict, không ghi đè tiền/nhân sự. Giá trị status được lưu riêng để kiểm chứng, không coi trạng thái giao hàng là điều kiện doanh số.

GET `/api/v1/crm/webcake-test/result/?page=1`: CEO/Leader/Kế toán đúng Team; tổng accepted/pending/excluded, sales và tổng ngày tính trên toàn bộ kỳ thử 7 ngày, chi tiết phân trang 50 receipt gồm mã nguồn, status nguồn, lý do, số lần/lần cuối nhận, trace, đóng góp tiền và lần thử tiếp theo. Không có tên/điện thoại/địa chỉ/token.

POST `/api/v1/crm/webcake-test/receipts/{uuid}/reprocess/`: CEO/Leader đúng Team và trang thử, kiểm tra phiên/CSRF qua bridge hiện có; không public qua gateway. Ghi audit và xét lại quy tắc/quyền; không ép accepted hoặc bỏ qua conflict. Mất quyền/ngoài Team/Ads/Kế toán bị từ chối. Worker quét dữ liệu đã nhận mỗi 15 giây, retry lỗi tạm thời có giới hạn, không phụ thuộc webhook gửi lại.

## Webcake pull staging — ADR-0065

GET `/api/v1/crm/webcake-sync/result/?page=1`: chỉ CEO CRM đã xác minh account/employment, trang 50 dòng. Trả test=true, count, page, connections (state, last_success_at, next_run_at, error_code, source_count) và orders (source_id, display_id, page_name, source_created_at, source_updated_at, amount, currency, known_test). Không trả PII, token hoặc config path. Không endpoint sửa hay promote. Lỗi 403 ngoài role; 400 page không hợp lệ.

### Webcake pull → doanh số thử (04/11/2026)

ADR-0065 bổ sung binding server cho một source UUID/page/display ID → LINHTX/Team/350000 VND. Sau complete scan và revalidate ERP, ghi WebcakeTestReceipt atomic cùng staging; số tiền thử lấy từ binding, không sửa tiền nguồn. GET webcake-test/result/ bổ sung pull_count, last_pulled_at, source_uuid, price_source; tổng vẫn SUM(amount) của receipt accepted. Retry theo cùng nguồn không sinh receipt mới. Dữ liệu thật và quyền API giữ nguyên.

### Số đơn trong sổ thử Webcake — 04/11/2026

Kết quả thử bổ sung order_count tổng kỳ và từng ngày, bằng COUNT receipt accepted, mỗi mã đơn duy nhất tính một lần; không đếm số sách/combo hoặc số lượt pull/webhook. Draft và pending không được cộng. Trường count cũ vẫn là số receipt phục vụ phân trang. Phạm vi binding thử #003 hiện có giữ nguyên; không tự mở tất cả đơn nguồn thành doanh số thật.

### Xem thử trên bảng Thống kê — 04/11/2026

GET reports/?report_source=facebook_sheet&webcake_test=1 hiển thị doanh số/số đơn từ receipt thử accepted cộng vào đúng ngày/UUID của báo cáo, không ghi nguồn hoặc công bố snapshot. Chỉ CEO/Leader/Kế toán trong Team pilot, hỗ trợ bảng nhân sự. Có nhãn Dữ liệu thử Webcake và nút Về báo cáo thật; không dùng tỷ lệ CPQC cho bản thử. Bỏ tham số trở về số liệu thật, xếp hạng Ads/Test không bị tác động. Kiểm thử cộng vào giá trị cũ, gọi lại không tích lũy, ngoài Team/Ads bị chặn và lọc nhân sự/ngày không lọt dữ liệu thử.

### Webcake report ledger (04/11/2026)

Theo ADR-0065 bổ sung, API reports facebook_sheet đọc WebcakeReportOrder accepted cho binding nhân sự/trang đã duyệt từ ngày cutover; thay số Sheet cùng người/ngày, không cộng chồng. Response thêm webcake_sales {employees, test_price, partial_scope}, không PII. Dữ liệu ngày không có đơn giữ null; giá thử server VND, count theo source UUID duy nhất. reports/freshness bao gồm phiên bản ledger trong scope Team/nhân sự. Publication key theo UUID nguồn/revision/tháng, retry không tăng phiên bản. Tham số webcake_test cũ không còn thêm tiền vào báo cáo.

Cập nhật giá nguồn 04/11: binding price_mode=source, verified_page_currency chỉ dùng khi currency nguồn trống và đã xác minh cho trang. Policy correction fixed_test → source có audit, revision và publication; retry giữ nguyên tổng. Giá không rõ giữ null. API webcake_sales.test_price=false sau chuyển; receipt thử cũ không phải nguồn báo cáo.


### Webcake webhook local — 04/11/2026

Đầu nhận POST webcake-test/receive/ giữ đường dẫn và xác thực cũ; khi cấu hình report_webhook được bật, lưu WebcakeWebhookInbox trước trả 202 (mới) hoặc 200 (gửi lại), gồm receipt_id, state, reason, trace_id. Chưa công bố nếu hợp đồng nguồn chưa xác minh. GET reports/webcake-version/ kiểm quyền Team/Ads-own qua context ERP, chỉ trả version, Cache-Control private/no-store; dùng mỗi 30 giây trên bảng có binding Webcake (ADR-0081; trước đây 2 giây). Chi tiết và trạng thái nghiệm thu theo ADR-0065 và QA webhook 04/11/2026.

## Webcake blacklist và review — ADR-0066

Bổ sung local 05/11: cùng POST receive hỗ trợ `webhook_connections` trong cấu hình private, gồm `id`, `enabled`, `token`, `page_ids`. Khi có danh sách này, xác thực chỉ chọn các page binding thuộc khóa đó; khóa legacy không tự có quyền toàn bộ trang. Khóa sai/tắt/cấu hình mơ hồ trả 401; đúng khóa nhưng URL trang ngoài danh sách trả 400 trước khi lưu. Worker vẫn kiểm quyền ERP trước công bố. Không bổ sung API quản trị kết nối công khai. Bằng chứng và trạng thái triển khai: [QA nhiều tài khoản](../archive/testing/webcake-multi-account-qa-20261105.md).

Đã chốt local theo [ADR-0066](../decisions/0066-webcake-file-blacklist.md). `config-private/webcake/phone-blacklist.json` là cấu hình chuẩn ngoài Git; worker đọc lại trước quyết định, thiếu/hỏng giữ pending. File atomic replace có version/bản trước/audit; cập nhật không hồi tố doanh số. API nội bộ xác minh phiên ERP hiện hành, không đi qua tunnel:

- `GET /api/v1/crm/webcake/blacklist/?search=&page=`: CEO/Kế toán; version/count/results, 50 số/trang.
- `POST` cùng URL: preview `{action:"preview",numbers:[string]}` trả valid/duplicates/existing/invalid_rows/version; lưu `{version,numbers,blocked,reason}`. Tối đa 50.000 số; bản cũ trả 409; thiếu quyền 403. Unblock dùng blocked=false.
- `GET /api/v1/crm/webcake/review/?state=pending|excluded|all&page=&team=`: CEO/Kế toán toàn công ty; Leader theo Team. Chỉ trả liên hệ của receipt trong scope, không xuất liên hệ đơn xung đột ngoài scope.
- `POST /api/v1/crm/webcake/review/{uuid}/`: `{version,action:keep|exclude|retry,reason}`; keep chỉ nghi trùng, không vượt blacklist, trạng thái accepted không sửa. Worker kiểm lại quyền và blacklist trước công bố.
- `GET /api/v1/crm/webcake/version/`: hash thay đổi trong scope, không PII; giao diện chỉ tải lại khi version đổi.

Khóa identity organization/page/display ID và khóa nhóm organization/phone/product/source day. File số chuẩn hóa không tự thêm mã quốc gia. Product canonical server cho form một sản phẩm; nhiều sản phẩm cần mapping trước. WebcakeReportOrder accepted tạo Order OneToOne cùng transaction, API Orders dùng cùng tiền hàng/ship; file nhập không ghi đè đơn Webcake. Thiếu giá vẫn đếm đơn, tổng tiền hiển thị chưa đủ. CPQC, Test Kanban và luồng pull không thay đổi.


### Chi tiết nguồn doanh số theo nhân sự/ngày — 05/11/2026

Bấm doanh số trong bảng Thống kê mở khung nguồn đã được duyệt. `GET /api/v1/crm/reports/revenue-trace/?team=<uuid>&employee=<uuid>&date=YYYY-MM-DD&page=1&review_page=1` chỉ đọc DB đã công bố, không gọi nguồn hoặc thay trạng thái đơn. Mỗi trang tối đa 50 đơn; tổng/count/priced tính toàn bộ phạm vi trong cùng snapshot đọc nhất quán.

Sau ngày chuyển nguồn, dùng chính WebcakeReportOrder accepted và binding của bảng Thống kê; ship không cộng doanh số. Đơn chưa có giá vẫn được đếm, tổng hiển thị tạm tính. Đơn webhook pending/excluded hiển thị riêng với lý do, không có nút duyệt trong khung. Nhận lại không tạo bộ đếm mới. Trước chuyển nguồn, hiển thị tổng Sheet và mốc công bố; không dựng danh sách đơn từ số tổng.

CEO/Kế toán/Leader xem trong phạm vi ERP cấp; Ads chỉ xem chính mình và không nhận tên/liên hệ khách. Staff và ngoài Team bị từ chối tại server. Trường nguồn được chọn rõ, không trả payload, khóa hoặc số điện thoại. Modal giữ bảng hiện tại, có phân trang, trạng thái tải/lỗi/thử lại và cuộn ngang trên mobile. Không thay công thức, lịch, webhook hoặc dữ liệu lịch sử.

Chi tiết doanh số trả `page_name` và `page_url` từ cấu hình từng page đã xác minh (`page_name`, `location`); URL chỉ HTTPS, không credential/query/fragment. UI mở tab mới bằng tên trang, không hiển thị UUID thay tên. `product_field` cấu hình riêng từng page cho phép đọc combo từ `source.details.fields` của đơn nhập cũ; không đoán từ mọi trường tùy chỉnh và không suy giá từ mô tả combo. Cấu hình thiếu chỉ ảnh hưởng nhãn/link, không ảnh hưởng số tiền đã ghi nhận.

### Order list context and drill-through — 05/11/2026

`GET /api/v1/crm/orders/` bổ sung `order_context.placed_at` và `order_context.package` từ nguồn đã lưu; nguồn không có để null, không suy giờ từ ngày. Không trả toàn bộ payload nguồn. Field redaction khách hàng/điện thoại/địa chỉ cho Ads giữ nguyên. `sales` tiếp tục tổng hợp toàn bộ queryset đã áp scope và filter trước phân trang; thống kê nguyên tệ dùng endpoint này. Route `/crm/reports?tab=orders` liên kết `/crm/orders?employee=<uuid>&team=<uuid>&from=<date>&to=<date>&trace=orders` và bảo toàn search/source/product/status đang áp dụng. Tham số trace chỉ tạo nhãn UI, không thay quyền hay bộ lọc nghiệp vụ. Không migration và không thay snapshot CPQC/Sheet lịch sử.

Bộ lọc `employee=unassigned` chọn `employee_uuid IS NULL` sau scope hiện hành; không mở rộng phạm vi Ads. Thống kê giữ nguyên from/to đầu vào (kể cả nhiều tháng) đến khi người dùng chủ động chọn tháng mới.

## Webcake page động — 05/11/2026

Theo [ADR-0068](../decisions/0068-webcake-employee-connections.md), đầu nhận giữ nguyên URL và phản hồi. Khóa thuộc nhân sự, page tự đăng ký từ UUID hoặc URL preview đã kiểm chứng. Trường mới: page_id, page_name, product, combo, currency; variations được giữ giới hạn kích thước để xác minh hợp đồng, chưa tự suy sản phẩm từ cấu trúc chưa biết.

Lý do chờ: missing_page_identity, invalid_page_identity, conflicting_page_identity, page_owner_conflict, invalid_page_location, currency_unverified, unsupported_currency, missing_product_mapping. ACK chỉ xác nhận lưu, không xác nhận doanh số. GET /api/v1/crm/webcake/connections/ là API nội bộ: CEO/Kế toán xem phạm vi hiện có, Leader Team, Ads kết nối của mình; Staff bị chặn. Không trả khóa, payload hay thông tin khách trong trạng thái này. Session bridge vẫn kiểm tra tài khoản/nghỉ việc.

Registry và inbox/Order cùng thuộc CRM. reporting_enabled=false giữ đơn trong CRM khi chưa chốt cutover, không thay ô Thống kê. Các đơn cũ mặc định true để giữ hành vi cũ.

## Webcake shared selected fields (ADR-0068, 05/11/2026)

- Webhook giữ `fields` object/list bị giới hạn (8 KB, 150 nodes, depth 5), raw payload tách normalized. `fields.radio`, `fields.checkbox`, `select_*` chứa giá trị thực đã chọn; không dùng field ID làm product/combo cố định. Payload/PII không ghi log.
- Kết nối LINHTX được duyệt default VND; explicit currency khác/mâu thuẫn chặn công bố. Combo rõ ưu tiên hơn giá cấu trúc, ship riêng, không nhân số lượng. Không rõ giá được đếm nếu qua sản phẩm/blacklist/duplicate/quyền; chưa có tiền không ghi 0.
- GET/POST `/api/v1/crm/webcake/connections/{uuid}/mapping/`: CEO/Kế toán; POST có version, reason, product_aliases, default_currency, structured_price_meaning. Capability này không cấp cho Leader/Ads. Giá trị source cụ thể và alias chuẩn được xác nhận, không dùng page name hoặc tên sản phẩm chung.
- POST `/api/v1/crm/webcake/review/{uuid}/`: thêm confirm_price (CEO/Kế toán, amount, shipping nullable, version, reason). Pending only, VND verified, override gắn payload hash và audit; không vượt các kiểm tra khác. Leader vẫn retry/keep/exclude trong Team.
- GET review trả normalized và connection_id cho đơn trong scope, can_manage_mapping cho UI. Order pricing trả source_amount/source_shipping/warnings/difference; package là combo nguyên văn. Không trả raw fields qua API Order cho Ads.
- Unique receipt/source/report không đổi khi mapping tăng version. Bổ sung pending không mâu thuẫn được nhận và lưu bằng chứng; accepted bất biến. API quản trị không mở qua tunnel.


## Doanh số Webcake VND — cập nhật được duyệt 06/11/2026

Theo yêu cầu trực tiếp, Thống kê quy đổi tiền hàng PHP bằng cấu hình FX hiện có của báo cáo combo: 404,1 VND/PHP, tỷ giá tạm tham chiếu ngày 31/10/2026; không phải tỷ giá thị trường cập nhật trực tiếp. Đơn nguồn giữ nguyên PHP và ship riêng. Không áp 90%/0,95, không sửa ledger hoặc quyết định đơn cũ. Tiền tệ chưa hỗ trợ giữ doanh số chưa đủ. API trả sales_fx; phiên bản báo cáo bao gồm quy tắc quy đổi để bảng đang mở tự đọc lại. CPQC và bố cục bảng không đổi.

Cập nhật 04/12/2026 ([ADR-0075](../decisions/0075-mkt-viewer-sales-display.md)): tổng Doanh số của Thống kê đơn hàng, bảng xếp hạng Đổi thưởng, Top doanh số, mốc KPI, hộp Doanh số khi bấm ô, tab hiệu suất và tab Sheet đều hiện 90% doanh số nguồn. Giá từng đơn, ship, COD và dữ liệu lưu giữ nguyên.


## Combo sách EDU không bắt tên từng cuốn — duyệt 06/11/2026

Yêu cầu trực tiếp mới cho phép một lựa chọn combo sách rõ tiền hàng PHP và ship (kể cả miễn ship) được ghi nhận mà không cần tên từng cuốn. Quy tắc `edu-priced-selection-v2` giữ nguyên nhãn lựa chọn, đánh dấu `product_unidentified`; không tạo danh tính sách giả. Nhiều lựa chọn, giá mơ hồ hoặc tiền tệ mâu thuẫn vẫn giữ chờ. Quy định này thay điều kiện bắt tên sản phẩm đối với đúng trường hợp EDU trên; không mở rộng mặc định cho Team khác.

Blacklist và quyền vẫn kiểm tra trước ghi nhận. Theo sửa quy tắc người dùng chốt 11/11/2026, chỉ giữ trùng khi cùng SĐT chuẩn hóa/ngày và có bằng chứng cùng sản phẩm. Profile sách EDU đọc sản phẩm từ `fields.radio.radio_input_2` hoặc dạng phẳng, ưu tiên hơn nhãn combo; thiếu bằng chứng không được coi là trùng mọi sản phẩm. Giá và Page ID không thay thế định danh sản phẩm. Không dùng trường radio_input_2 chứa lựa chọn Buy Combo chung làm định danh. Khóa customer/day bảo vệ xử lý đồng thời; gửi lại vẫn dùng định danh page/mã đơn và không tạo khoản tiền thứ hai. Không thay quyết định đơn đã accepted.

Đơn chờ xử lý lại qua Review API `retry` với version và lý do, rồi worker áp dụng đầy đủ quy tắc. Kết quả kiểm thử và triển khai: [QA combo EDU](../archive/testing/webcake-edu-combo-20261106.md).


## Cấu hình kết nối Webcake theo nhân sự — 06/11/2026

Các API dưới đây giữ tương thích cho kết nối cũ; không phải quy trình cấp header riêng cho EDU hiện tại. Cấu hình chung Team ngày 07/11 thay quy trình đó và không thêm tab UI.

- GET /api/v1/crm/webcake/setup/: nhân sự hợp lệ trong Team đã có profile books_php_v1; trả trạng thái kết nối, số page, mốc doanh số, can_create, today, endpoint. Không trả khóa hoặc payload khách.
- POST cùng endpoint: action=create hoặc configuration, employee_uuid; create nhận date_from. CEO/Leader được tạo/đọc trong scope; Ads chỉ đọc own. Kiểm phiên/CSRF qua bridge. Khóa theo tổ chức/Employee bảo vệ hai lần cấp đồng thời; thao tác cấp lại trả cấu hình hiện có, không đổi khóa.
- Response cấu hình: name, endpoint, method, content_type, header, fields và date_from; no-store/private, audit không chứa header. Không đưa endpoint quản trị ra tunnel.
- CRM context thêm webcake_eligible boolean cho employee references; không chứa hồ sơ HR. Worker kết nối mới kiểm boolean sau fresh automation context.
- ADR-0114 (28/11/2026): chia đơn theo mã Ads trên form (Webcake/LadiPage) không dùng `webcake_eligible`; nhận mọi hồ sơ đang làm của Team và `former_employees` cho đơn không sau `left_on`. Đơn sau ngày nghỉ giữ lý do `employee_left_before_order`.
- ADR-0118 (28/11/2026): `POST /api/v1/crm/google/ads-codes/fixes/` `{team, wrong, right}` (CEO/Leader của Team) và `DELETE …/fixes/<uuid>/`; `GET /api/v1/crm/google/ads-codes/` trả thêm `fixes`. Dòng báo cáo "Nhân sự mới" có `fixed_from`. Mã sai được đổi thành mã đúng trước mọi bước nhận diện (GG, FB, đơn form).
- ADR-0119 (01/12/2026): `GET/POST /api/v1/crm/webcake/manage/sheets/` (`{team, link}`, CEO/Leader của Team; trả `service_account` và danh sách Sheet) và `DELETE …/sheets/<uuid>/`. Worker lịch sử đọc Sheet qua google-ads-reader `GET /v1/<source>/sheet?id=&gid=` (chỉ đọc) và nhập đơn thiếu qua `webcake_history.import_one` (trace `sheet-`, transport `company_sheet`). Đơn đặt hàng có `source_platform: 'Sheet'`. Khoảng trống số đơn có trạng thái `sheet` ("Đã bổ sung từ Sheet"). Lỗi Tự đọc đơn mới: `no_order_access`.
- ADR-0125 (03/12/2026): `POST …/manage/sheets/` nhận thêm `kind=blacklist` ("Danh sách đen"; tab không có số điện thoại trả 400 `blacklist_layout`). Mỗi Team một nguồn đang bật; `rows_seen` là số đang chặn; lỗi `blacklist_guard` khi lần đọc rỗng hoặc mất quá nửa (giữ danh sách cũ). Bảng `TeamPhoneBlock(team_uuid, key)` chỉ lưu khóa `9XXXXXXXXX`. `webcake_blacklist.check(phone, team)` so file chung theo khóa và danh sách của Team. Lệnh `apply_team_blacklist` hồi tố đơn tháng hiện tại.
- ADR-0134 (04/12/2026): đơn POS trạng thái 6 ("Đã hủy") có `payload.status = 'pos_canceled'`; chỉ bộ đọc POS gửi được giá trị này, webhook gửi thì bị bỏ. Đơn chưa tính và chưa có quyết định của người duyệt bị tự loại với `reason = 'pos_canceled'` ("Tự loại: POS đã huỷ đơn"); đơn đã tính không đổi. Lệnh `apply_pos_canceled --team --from [--commit]` đọc lại POS các đơn đang chờ.
- ADR-0138 (04/12/2026): `PosConnection.only_ladipage = false` thì bộ đọc POS nhận cả đơn Webcake trên POS (bỏ ô `radio_input_N`, giá theo COD); `true` (mặc định) giữ bỏ qua với lý do `pos_webcake_order`. Malaysia tắt ngày 04/12. Lệnh `apply_pos_webcake --team --from [--commit]` nhận đơn Webcake trên POS mà CRM chưa có.
- 01/12/2026 (người dùng: Cần kiểm tra phải có link nguồn như Đã ghi nhận): mỗi đơn ở `GET /api/v1/crm/webcake/review/`, `…/review/groups/` (từng dòng) và `…/review/history/` (`order`) có thêm `link`: trang khách đặt (Webcake/LadiPage), chỉ http(s); dòng "Trang đặt" khi mở đơn là link bấm được.
- Cấu hình API gửi fields/variations cùng trường định danh, ngày, tiền và khách đã được đầu nhận kiểm tra. Không dùng User ID Webcake để gán nhân sự. Thiếu Page ID trên custom domain vẫn giữ chờ theo contract định danh hiện hành.


## Thử nghiệm Ads dùng chung local — 06/11/2026

Theo ADR-0068, khóa thử chung riêng chọn danh sách org/Team/mã Ads/Employee UUID/page giả phía server. Payload giữ fields.radio.ads; không thêm header nhân sự và không suy tên từ thông tin khách. Trả pending với missing_ads_code, unknown_or_ambiguous_ads_code, ads_owner_unavailable hoặc ads_pilot_page_out_of_scope; page_owner_conflict hiện hành vẫn áp dụng. Không trả dữ liệu chủ page khác. Order/inbox/report không đổi định danh khi đổi transport key; quy tắc tiền/ship/blacklist/duplicate hiện hành giữ nguyên. Chưa là API provisioning Team tổng quát.

### Mở rộng Team local — 07/11/2026

`scope=team` bỏ allowlist page thử, giữ tổ chức/Team của khóa phía server. Mã từ `fields.radio.ads` được trim/uppercase và tra alias CRM đã gắn Employee UUID; không suy từ tên khách, tên tài khoản Webcake hoặc chủ khóa. Thêm lý do `ads_owner_outside_team`, `team_reporting_window_unconfigured`; alias chưa rõ giữ `unknown_or_ambiguous_ads_code`. Bản ghi sở hữu được tạo dưới khóa tổ chức/Employee, không cấp credential cá nhân. Worker kiểm `webcake_eligible` trước công bố. Chính sách này chỉ được bật local, không mở production.

Báo cáo trả `webcake_sales.overlap_pending` và cờ dòng `sales_overlap_pending` khi webhook cùng ô với nguồn nền đã có; giữ nền, đánh dấu phạm vi chưa đủ, không ghi đè hoặc cộng hai tổng. Mốc Team không chứng minh nguồn nền đã được đối chiếu. Frontend xử lý trạng thái giao nhau và đối chiếu nền vẫn cần nghiệm thu riêng.


## Doanh số gồm ship — 07/11/2026

**Đã chốt theo yêu cầu trực tiếp mới nhất:** doanh số đơn đã chấp nhận = tiền hàng + ship. Thống kê hiển thị VND với 398 VND/PHP do người dùng chỉ định; chi tiết giữ PHP và tách hai khoản. Thay quy tắc không gồm ship và tỷ giá 404,1 tại các mục lịch sử phía trên. Áp dụng khi đọc cả đơn đã lưu và đơn mới, không sửa số tiền nguồn hoặc quyết định đơn cũ; không hồi tố tổng lịch sử không có đơn nguồn. CPQC không đổi. Thiếu ship: tổng tiền đã biết là tạm tính, không xác nhận ship=0; miễn ship=0 là dữ liệu đầy đủ. Pending/excluded không cộng; gửi lại không tăng đơn hoặc tiền.

Bằng chứng kỳ vọng: 699 + 80 PHP = 779 PHP = 310.042 VND; 1.199 PHP miễn ship = 477.202 VND. Chi tiết xem tiền hàng và ship nguyên tệ. Freshness chứa phiên bản công thức và FX; phát công bố lại cho các kỳ Webcake đã có dữ liệu. Không migration, không tác động Sheet/Apps Script.


## Webcake customer fields — 07/11/2026

Customer name/phone use the top-level string when present; absent or blank values fall back only to the verified `fields.full_name` / `fields.phone_number` strings. Raw inbox payload and hash remain unchanged. Invalid non-string top-level values are not replaced silently. Review returns `source_created_at`, `received_at` and `customer_issue`; existing role/scope restrictions remain. Missing name and invalid phone have separate reasons. Retrying a pending receipt retains all blacklist, duplicate, permission and price checks; accepted receipts remain immutable.

## Phạm vi dòng Ads — 09/11/2026

**Đã chốt** theo [ADR-0070](../decisions/0070-job-titles-and-ads-participation.md): Reports và Performance cùng bảng Ads tổng hợp chỉ trả dòng có job_title `Nhân sự chạy Ads`, không thuộc rank Leader/Manager/CEO. Dùng context ERP hiện hành kể cả kỳ cũ. Thiếu vị trí không suy từ quyền CRM hoặc campaign. Lọc sau tính tổng: tổng Team/ngày và CPQC nguồn giữ nguyên. Bảng Test không đổi.

## Contract Identity native — 09/11/2026

Theo [ADR-0069](../decisions/0069-native-identity-vps-crm-access.md), context thêm role viewer, team_read_access, can_read_contacts và write_teams. teams/employees là phạm vi đọc. Request ghi dùng write_teams và quyền thao tác cũ; viewer bị từ chối. Native session trả auth_method=native; hết phiên trả not_authenticated, mật khẩu tạm chặn business API bằng password_change_required. Bridge production yêu cầu X-MRERP-Service ký Ed25519 TTL tối đa30 giây, nonce chống replay; không nhận header từ browser. Context không chứa khóa.

## Tỷ giá doanh số — 09/11/2026

Theo [ADR-0071](../decisions/0071-sales-exchange-rate-control.md), GET/PUT `/api/v1/crm/reports/sales-fx/` dùng Team/tháng. PUT: `team, month, rate, version`; CEO/Kế toán trong write scope. GET cho người có CRM đọc đúng Team. Mặc định 398; lưu audit, optimistic version, publication và fingerprint. Không đổi tiền nguyên tệ hay CPQC.

**Cập nhật 18/11/2026 ([ADR-0084](../decisions/0084-monthly-fx-day-five-and-target-notice.md)):** CEO/Kế toán chỉ sửa ngày 05 (giờ Việt Nam) cho tháng hiện tại; quản trị hệ thống sửa bất kỳ lúc nào. GET trả thêm `can_edit`. Thêm GET/PUT `/api/v1/crm/reports/sales-target/` (`team, month, target, ads_percent, version`): target VND và %ADS chỉ để hiển thị; Leader trong write scope, CEO, quản trị hệ thống được sửa.

## Reload nhân sự/ngày — 09/11/2026

Đã chốt theo yêu cầu trực tiếp: Reload chỉ lấy tài khoản đã từng có campaign của Employee UUID trong snapshot đã công bố, giao với tài khoản hiện được cấp/khả dụng của Team. Đúng một ngày trong tháng hiện tại. Không tự quét toàn Team kể cả mode legacy missing; chưa biết nguồn trả trạng thái rõ ràng, không gọi Meta. Lịch nền hiện có tiếp tục phát hiện tài khoản mới; không mở lại tháng cũ.

Mỗi tài khoản chỉ công bố khi lấy đủ trang, qua đối chiếu; áp overlay nhân sự/ngày, lỗi giữ snapshot cũ. Không thay số đồng nghiệp, không cộng chồng, không cho snapshot cũ ghi đè mới. Lượt Reload mới không tái sử dụng snapshot cũ hơn thời điểm bấm. Tiến độ ghi nguồn đã biết, không đánh đồng hoàn tất Reload với coverage toàn Team. Lượt employee_day shared_scope cũ đang mở được dừng an toàn, giữ dữ liệu đã công bố và lịch sử. Không đổi lịch/rate limit/token/CPQC/doanh số/đơn.

Nghiệm thu: scope known-only/không nguồn/nguồn bị thu hồi; legacy missing không mở rộng; hai người chung tài khoản; nhiều trang/lỗi và số0 hợp lệ; thứ tự publication nền/Reload; retry/dedup/queued promotion; nguồn mới được nền tìm thấy và có ở Reload sau; quyền và tháng hiện tại. Đối chiếu tiền trước/sau bằng snapshot cùng phạm vi, tách kiểm thử giả lập khỏi kết quả Meta thật.

Endpoint Reload trả `409` với `code=no_known_sources` nếu chưa có nguồn đã biết; trả `202` cùng `known_only=true`, `expected`, `checked`, `remaining`, `scope_changed`, `reconciled`. `expected` chỉ là số nguồn đã biết đã chốt cho lượt, không phải tổng tài khoản Team.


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
# Quản lý kết nối Webcake — 10/11/2026

- `GET /api/v1/crm/webcake/manage/`: nhân sự trong read scope, số page/cần kiểm tra, lần nhận đơn, cấu hình API metadata và khả năng thao tác; không secret/payload khách.
- `GET /api/v1/crm/webcake/manage/pages/`: `employee`, `search`, `attention`, `page`; 20 page/lượt, tổng trên toàn bộ kết quả lọc. Trạng thái dựa vào inbox và ledger accepted (loại known_test), không dựa vào thời gian tạo registry.
- `GET /api/v1/crm/webcake/manage/check/`: `employee`, `location` (HTTPS, không credential/query/fragment); chỉ đối chiếu registry/inbox trong scope. Không gọi Webcake/URL nhập, không ghi đơn/registry. Page không có bằng chứng chưa được coi là kết nối thành công.
- `POST /api/v1/crm/webcake/manage/configuration/`: `employee_uuid`, `configuration_id`; trả cấu hình hiện có sau kiểm scope, CSRF, eligibility. Khóa cá nhân dùng resolver hiện có; khóa Team chỉ CEO/Leader quản lý Team, đọc file private và kiểm digest khớp cấu hình đang bật. Response no-store, audit không chứa secret. GET metadata không chứa key/digest.
- `PATCH` cùng endpoint: `configuration_id`, `version`, `name` (trim, 1–120 ký tự). `DELETE`: `configuration_id`, `version`, `confirm=true`. Chỉ CEO/Leader có write scope và nhân sự đủ điều kiện. GET metadata thêm `version`, `can_manage`; cấu hình đã xóa không hiển thị. Version cũ/đã xóa trả 409; sai quyền 403; đầu vào sai 400. Response no-store và audit tên/phạm vi/version không secret. Xóa chỉ thu hồi credential tương ứng, không tắt ownership record hoặc xóa tiền. Lượt nhận mới trả 401 `webcake_configuration_deleted`; kiểm lại trước durable receipt, delivery đã nhận trước xóa giữ nguyên. Endpoint cấp/lấy khóa cũ không vượt tombstone. Đổi tên chỉ có hiệu lực tại CRM.
- Cấp mới giữ `POST webcake/setup/` và guard lịch sử hiện có. Không migration. Không thay các endpoint cũ.


## Tham chiếu sản phẩm báo cáo — 10/11/2026

Theo [ADR-0073](../decisions/0073-product-reporting-references.md), `product_costs.rows/details` bổ sung `product_uuid` nullable; trường tên và số tiền cũ giữ tương thích. Revenue trace bổ sung `report_product` gồm product_uuid, name, reason, source, mapping_version, catalog_version. Không thêm trường khách hàng vào tham chiếu. Resolver chạy sau kiểm quyền/phạm vi hiện có, chỉ tra catalog Team được xem. Combo chưa rõ trả `combo_primary_unknown`; source product thiếu/placeholder không biến thành sản phẩm thật. Alias mơ hồ fail-closed. Không thay normalized product dùng cho dedup hoặc doanh số. Cache cách xem product_day chứa catalog/version; MKT không đổi vì catalog.


## Webcake configuration/evidence — 10/11/2026

POST `/api/v1/crm/webcake/manage/configurations/`: name (1–120), scope (personal/team), team_uuid, employee_uuid (personal), request_id UUID; trả id, name, scope, employee_uuid; 201 lần đầu, 200 replay cùng nội dung. CEO/Leader đúng Team; khóa lưu file riêng, response tạo không trả secret. Cấu hình mới mang ID api:<UUID>, dùng endpoint configuration hiện có để lấy header/đổi tên/xóa mềm với version. GET manage thêm can_create_configuration, create_teams, api_filters, unverified_pages; configurations thêm last_seen_pages. GET pages thêm last_api nullable và observed_apis (id, name, deleted, last_received_at), query configuration=<ID>|unverified. Chỉ ghi bằng chứng từ credential xác thực tại receipt; duplicate vẫn cập nhật dấu vết mà không đổi khóa chống trùng đơn. Không backfill suy đoán.

## Tổng hợp sản phẩm — 10/11/2026

- `GET /api/v1/crm/reports/products/`: `team`, `from`, `to`, `employee` UUID tùy chọn. Cùng read scope/context ERP; employee phải là vị trí Ads trong Team. Người chỉ được xem mình luôn bị giới hạn về UUID của mình. Trả metrics/groups/coverage theo ledger, danh sách `ads`, `team_metrics`, `selected_employee`, `team_uuid`. Trong payload này nhóm employee_uuid/employee_date của ledger là nhóm **ProductReference UUID** hoặc `unknown`, không phải Employee. Endpoint riêng tránh thay hợp đồng MKT.
- `GET /api/v1/crm/reports/products/sources/`: cùng phạm vi, `report_product=<UUID>|unknown`, `page` (50 dòng), `kind=history` để đọc số tổng lịch sử; mặc định campaign nguồn. Product UUID ngoài Team trả403, UUID sai định dạng400. Không trả PII khách. Nguồn lịch sử có ngày/mã Ads/count/value/version/published_at; không biến thành Order.
- API danh sách/xuất đơn thêm `report_product=<UUID>|unknown`, lọc các Order thực sự đóng góp vào MKT trong ngày/người/sản phẩm. Giữ redaction và phạm vi hiện tại. Webcake bị che bởi tổng lịch sử trong cùng ô không được cộng lần hai.
- Metadata freshness với `tab=products` gồm phiên bản catalog. Báo cáo tự đọc lại khi nguồn hoặc mapping đổi; thiếu dữ liệu không đổi thành0. `%CPQC` từng sản phẩm chưa được coi đầy đủ chỉ dựa vào coverage Team; tổng theo điều kiện MKT hiện có.

Tối ưu 11/11/2026: Tổng hợp sản phẩm tái sử dụng phép tính tổng Team trong cache
15 giây, cùng khóa phiên bản nguồn/catalog/tỷ giá và phạm vi quyền như endpoint.
Giới hạn một mục cache sản phẩm/tổng Team là 4 MiB; các endpoint khác giữ giới hạn
512 KiB. Mỗi request vẫn xác thực ERP, nguồn đổi bỏ qua kết quả cũ; Redis lỗi dùng
đường tính trực tiếp. Không thêm endpoint công khai hoặc sổ dữ liệu mới.
Frontend theo dõi phiên bản theo Team/kỳ, không khởi động lại polling khi đổi mã
Ads; nhường lượt kiểm tra phiên bản khi đang tải lựa chọn mới. Giữ lịch kiểm tra
2 giây cho đơn và 30 giây cho CPQC khi trang hiện, không lưu báo cáo ở localStorage.

Cập nhật 17/11/2026 theo [ADR-0081](../decisions/0081-shared-team-report-cache.md): kết quả `/reports/products/`, tổng Team và Tổng hợp MKT giữ 600 giây (bảng cũ hiện ngay 1800 giây); người đọc cả Team có cùng phạm vi dùng chung kết quả sau khi Team được kiểm quyền; vòng `warm_reports` giữ sẵn trang vừa xem khi dữ liệu đổi. Nhịp kiểm tra đơn đổi thành 30 giây. Giao diện nhớ bảng theo từng tab trong trang và tải sẵn từng tab một.


## Team receiver — 10/11/2026

ERP context thêm webcake_teams: active/read scope trừ CRM_COMPANY_READ_TEAM_UUIDS, không lọc theo tên. GET Webcake manage thêm teams (uuid/name/code/pages/unassigned/attention/last_order_at/can_configure/page_search); pages/check nhận team thay employee, employee giữ tương thích. Configuration POST nhận team_uuid hoặc employee_uuid cũ. POST team-configuration/ chỉ team_uuid, CEO/Leader write scope; idempotent theo org+Team, trả id/team_uuid/created, dùng lại Team API có sẵn. POST allocate/ nhận page_id/team_uuid/employee_uuid; chỉ page chưa phân bổ, chưa binding/ledger; requeue receipt pending với config hash mới và audit. Dữ liệu nhận với employee null không công bố vào doanh số cá nhân; worker chờ phân bổ, không suy từ người cấp khóa. Migration0037 chỉ nullable ownership nội bộ, không đổi binding/orders. API cá nhân cũ còn nhận; giao diện không cấp mới API cá nhân. Quyền đọc Team không mở secret hoặc quyền ghi.

## Webcake history API (10/11/2026)

Bổ sung 12/11: người dùng yêu cầu đọc MR QUÝ’s Group để lấy bù EDU 01–10/11, không tác động page thật. Lịch sử có trạng thái nguồn đã xác minh (mới/xác nhận/đóng gói/giao hàng/đã giao/chờ xử lý) được xét nhập qua run đầy đủ. Theo xác nhận trực tiếp, hủy/hoàn trả giữ `source_status_review`, không tự công bố. Xóa/chặn/nháp/enum lạ không được coi là đơn hoàn tất. Giữ status nguyên bản; không mở rộng trạng thái cho pull không có run lịch sử hoặc payload tự khai báo.

Lượt vận hành đọc GET theo page kiểm organization/page UUID, phân trang đủ và lưu manifest, workspace thực, hash bằng chứng. Workspace được chia sẻ có thể không xuất hiện trong API tổng hợp. Khi namespace receiver cũ khác workspace nguồn, đối chiếu source UUID và page UUID + display ID xuyên namespace trước nhập; giữ namespace receiver hiện hữu để không cộng trùng webhook, lưu workspace nguồn riêng, không đổi đơn/page/kết nối cũ. Đây không phải cơ chế tự động nhận mọi workspace vào Team. Không đổi API công khai, không tuyên bố bao phủ toàn Team từ một credential.

`GET /api/v1/crm/webcake/manage/history/?team=<uuid>` trả `configured`, lượt gần nhất và tóm tắt. `POST` nhận `team_uuid`, `action=scan|import|resume`, `run_uuid` khi nhập/tiếp tục. Quyền đọc áp Team; thay đổi chỉ người được cấu hình Team. Credential không nằm trong request/response hoặc database.

Tóm tắt đối chiếu trạng thái hiện tại của receipt cho các dòng `existing_pending`: accepted của chính run thành `imported`, accepted đã có thành `existing`, excluded thành `existing_excluded` (đã loại, không cộng). Pending giữ nguyên. Đây là phép chiếu khi đọc, không sửa results gốc của run, đơn hoặc ledger; không tiếp tục báo chờ cho đơn đã hoàn tất. Truy vấn receipt theo đúng namespace và cặp page/display ID của run, không đọc dữ liệu Team khác.

Lượt có trạng thái queued → scanning → ready → importing → done, lỗi là failed kèm mã an toàn; mỗi trang và mỗi đơn có checkpoint. Quét đóng băng đầu tháng Việt Nam đến thời điểm yêu cầu, giới hạn 10.000 bản ghi; thay đổi tổng/phân trang trùng bị từ chối. Trả counts và tối đa 200 dòng kết quả không có thông tin khách; page ngoài phạm vi được che danh tính. Lượt chưa quét đủ không được nhập.

Migration 0038 thêm WebcakeHistoryRun chứa staging riêng, không đổi ledger. Khóa định danh nguồn dùng chung webhook, khóa nhập Sheet bảo vệ đối chiếu nhân sự/ngày. Import kiểm lại quyền, cấu hình, Sheet và trùng tại transaction; dùng publication hiện hành. Không tạo verified_form_submission giả, không sửa bản ghi cũ.

## Nhận diện Ads form thật — duyệt 11/11/2026

Đọc trường `fields.radio.radio_input_3`, giữ tương thích `fields.radio.ads`. Trim/uppercase; nếu cả hai khác nhau, giữ kiểm tra. Không suy người từ tên page/khách. Tự gắn page chưa phân bổ chỉ khi mã được xác định duy nhất trong Team, nhân sự còn hợp lệ, các đơn chờ không mâu thuẫn và page chưa có ledger. Khôi phục đơn pending hiện có, không tạo lần giao giả, không đổi payload hay đơn đã công bố. Worker dùng cùng chống trùng, chuẩn hóa giá và publication hiện hành.

Người dùng duyệt dọn dữ liệu TEST/QA ở cả local và VPS sau backup, dựa trên manifest ID và bằng chứng đợt thử. Giữ mọi đơn thật, Sheet, CPQC, Employee UUID và credential Team đang dùng. Không xóa theo tên gần giống hoặc xóa dữ liệu nguồn bên Webcake.

Bộ đọc `books_php_v1` nhận cả lựa chọn `Buy COMBO: 1 BOOK...` và `Buy COMBO ( 1 Book...`, kể cả combo có dụng cụ. Vẫn chỉ lấy giá PHP và shipping rõ ràng từ giá trị đã chọn; không lấy giá từ tên page, không đoán giá thiếu hoặc giá có nhiều phương án. Atomic replacement blacklist giữ UID/GID của file hiện hành và mode 0600 để API không làm mất quyền đọc của worker. Blacklist lỗi vẫn giữ đơn chờ, không bỏ kiểm tra.

## Team mặc định CRM — 11/11/2026

**Đã chốt theo yêu cầu trực tiếp:** khi mở màn hình CRM không có bộ lọc Team, nhân sự vào Team đang thuộc; CEO và nhân sự BackOffice ưu tiên EDU. ERP context trả `default_team_uuid` chỉ trong `teams` được phép xem, hoặc null. Đây là lựa chọn điều hướng, không cấp thêm quyền. Orders, Quảng cáo, ba tab báo cáo, Webcake và đối soát dùng cùng quy tắc. Team trên deep link được giữ nguyên; `team=` biểu diễn người dùng bỏ chọn, không tự điền lại. Báo cáo giữ màn hình chọn Team. Không có Team mặc định hợp lệ thì không lấy Team đầu tiên thay thế.

BackOffice là Team hành chính, không chạy quảng cáo. Quyền đọc công ty của người BackOffice không biến Team này thành nguồn quảng cáo; không tạo nguồn, chi phí hoặc lịch lấy dữ liệu cho BackOffice từ thay đổi này.

**Bổ sung 11/11/2026:** BackOffice không xuất hiện trong các lựa chọn Team của giao diện CRM (gồm Quản lý đơn hàng, báo cáo, Quảng cáo, đối soát và Webcake). Đây là lọc điều hướng bằng mã Team BACKOFFICE, không xóa Team/hồ sơ ERP, không thay phạm vi quyền server hoặc số liệu lịch sử. Người BackOffice vẫn mặc định EDU trong phạm vi được phép xem.

## Danh sách blacklist — 11/11/2026

GET `/api/v1/crm/webcake/blacklist/` nhận `state=blocked|unblocked|all`, lọc trước phân trang và đếm; bỏ tham số giữ `all` để tương thích. UI mặc định `blocked`, không hiển thị version kỹ thuật, giữ optimistic version khi lưu. Nguồn nhập ban đầu được dịch ở lớp hiển thị, không sửa lý do/audit đã lưu. Bỏ link quay lại Thống kê trong Quản lý đơn hàng. Không thay quy tắc chặn, chống gửi lại hoặc nghi trùng theo lịch sử đơn, không tự thêm người từng mua vào blacklist.

Theo yêu cầu giao diện tiếp theo ngày 11/11: Blacklist dùng danh sách SĐT và thao tác, bỏ cột lý do/nguồn. Tìm kiếm và Thêm số cùng hàng; Bỏ chặn/Chặn lại xác nhận ngay tại dòng. Không bắt nhập lý do; request vẫn ghi mô tả thao tác và actor/version trong audit, không sửa lý do cũ khi chỉ đọc. Nhập nhiều số/file TXT giữ bước kiểm tra trước lưu.

Theo xác nhận tiếp theo: queue `webcake/review/?state=pending` gồm pending và excluded có reason `phone_blacklisted`; `state=excluded` không lặp các dòng blacklist. `pending_count` và `orders.review_count` dùng cùng phạm vi, không đổi state lưu trữ hoặc doanh số. Thêm `reason_label`, `reason_detail` tùy trường nguồn: thiếu số khác số có hai chữ số. Mã `suspected_duplicate` vẫn tương thích nhưng UI ghi **Trùng số điện thoại**. Không nới kiểm tra điện thoại, giá hoặc combo; đơn đã accepted giữ nguyên. Bỏ chặn không tự chấp nhận đơn cũ; xử lý lại vẫn kiểm tra quyền, version và trùng số.

Lựa chọn Team CRM bỏ mã `TREND` cũ, giữ `TREND_ADS` và `TREND_TEST`. Đây là thay đổi điều hướng; 19 Staff chưa phân nhóm và dữ liệu lịch sử Trend giữ trong ERP, chờ danh sách đã được người dùng hẹn cung cấp. Không tự chuyển họ sang Ads/Test, không đổi quyền hoặc tổng báo cáo.

## Lịch sử Webcake trước mốc bật kết nối — 11/11/2026

**Đã chốt:** theo ADR-0065 bổ sung 11/11. POST `webcake/manage/history/` action `scan` nhận thêm `date_from`, `date_to` tùy chọn; phải có cả hai, tối đa 31 ngày, không vượt hôm nay (Asia/Ho_Chi_Minh). Không truyền kỳ giữ mặc định đầu tháng đến hiện tại. Lượt đang chạy khác kỳ bị từ chối, không âm thầm đổi kỳ.

Bản xem trước chỉ đọc. Mã `fields.radio.radio_input_3` hoặc dạng phẳng `fields.radio_input_3`, cùng alias `ads` cũ, phải thống nhất và khớp duy nhất UUID nhân sự hợp lệ trong Team. Tên page không dùng để đoán nhân sự. Page mới chỉ tạo khi nhập; người có mã xác minh có thể được tạo owner nội bộ, không cấp thêm khóa API. Page đã thuộc người/Team khác không bị chuyển.

Chỉ lượt quét đủ và đang nhập được công bố source lịch sử trong đúng khoảng ngày, kể cả trước mốc nhận webhook. Kiểm quyền/nhận diện/Sheet/chống trùng lại khi ghi. Binding cũ, tiền nguyên tệ, receipt và ledger accepted không bị sửa. Báo cáo/freshness/chi tiết doanh số bao gồm ledger lịch sử đã chấp nhận trước mốc kết nối; ngày trống không suy thành 0. Nguồn lỗi hoặc thiếu quyền chỉ giữ staging, không giả lập đơn.

Đọc API Webcake theo trang 25 bản ghi, timeout 45 giây, tối đa 10.000 bản ghi/400 trang. Credential chỉ ở server; không dùng khóa nhận webhook CRM làm quyền đọc Webcake. `test_page_ids` server chặn các page thử đã xác định, kể cả khi registry QA đã được dọn. Giữ chống trùng với Sheet; PHP dùng tỷ giá tháng đang cấu hình, không nhân 90%, không đổi CPQC.

## Đối chiếu phạm vi trước khi hiện %CPQC — 11/11/2026

Đã chốt theo yêu cầu mới nhất, thay quy tắc tỷ lệ quan sát/tổng kỳ cũ: chỉ hiện % khi doanh số đã đối chiếu với nguồn Webcake và CPQC đủ nguồn được cấp, cùng nhân sự/ngày và cửa sổ giờ Việt Nam. Doanh số thực sự bằng 0 đã được chứng minh hiển thị **0% theo quy ước**, không phải phép chia cho 0. Thiếu chứng cứ để trống. Không chặn hoặc ép các tỷ lệ lớn hơn 100% khi dữ liệu đã đủ.

- CPQC: coverage mọi tài khoản cấu hình hoàn chỉnh, snapshot lấy sau khi ngày kết thúc, múi giờ tài khoản có cùng biên ngày Việt Nam. Không đổi tiền, tỷ giá hoặc policy. Ngày đang chạy chưa có cutoff chung có thể kiểm chứng thì chưa hiện %.
- Doanh số: quét đọc Webcake đủ trang hai lần với cùng mốc kết thúc, manifest phải giống nhau; so page + mã đơn, nhân sự, ngày, tiền hàng và ship với ledger. Mỗi page cấu hình cần dấu vết nguồn trong kỳ để tránh coi tài khoản không có quyền xem là page không bán được. Đơn nguồn thiếu ở CRM, dữ liệu mâu thuẫn, page chưa xác định hoặc đơn còn chờ làm đối chiếu chưa đạt. Các quyết định loại có căn cứ vẫn được bảo toàn.
- Tổng kỳ dùng tổng tiền đang hiển thị, chỉ bật khi mọi ngày đã đến trong kỳ đều đạt. Ngày tương lai trống không làm sai kỳ; không chỉ chọn các ngày có doanh số. Tổng Team không bỏ chi phí của người ẩn/chưa phân bổ để làm tỷ lệ đẹp.
- Chứng cứ gắn phiên bản cấu hình page và ledger; có đơn mới, đổi quyết định hoặc cấu hình thì chứng cứ cũ không còn dùng được. Cache/freshness phản ánh thay đổi này. Không ghi lại Order, giá, ship, số đơn, doanh số lịch sử hoặc CPQC.
- `WebcakeSalesReconciliation` là dữ liệu kiểm chứng CRM riêng; không đọc DB ERP. API quản trị chỉ CEO/Leader có quyền ghi trong Team, không đưa qua tunnel. Worker hiện có xử lý yêu cầu đọc nguồn, không bật tiến trình pull nhận đơn hoặc tự nhập bù.
- Giới hạn: chứng minh danh sách page đã cấu hình, không chứng minh mọi page công ty. Sai workspace, token hết hạn hoặc chưa có quyền đọc nguồn phải báo chưa đối chiếu, không suy đủ từ webhook thành công.

API nội bộ `POST /api/v1/crm/webcake/manage/reconciliation/` nhận `team_uuid`, `date_from`, `date_to` (tối đa 31 ngày, không vượt hôm nay); trả 202 cho yêu cầu mới/đang chạy. `GET ...?team=UUID` trả trạng thái, số bản ghi và mã lý do, không trả dữ liệu khách hoặc credential. Yêu cầu lỗi nguồn giữ trạng thái failed; người có quyền yêu cầu lại sau xử lý nguồn. Kết quả quét hoàn chỉnh có thể vẫn complete=false ở các ngày, vì quét xong không đồng nghĩa tiền đã khớp.
API báo cáo bổ sung `sales_reconciled`, `sales_confirmed_zero`, `cost_window_complete`, `reconciliation_reason`, `reconciliation_run`, `reconciliation_checked_at` ở ô ngày; `ratio_applicable` và `sales_confirmed_zero` ở tổng ngày/kỳ. Trường tiền/số đơn giữ nguyên, kể cả null; confirmed zero chỉ đổi hiển thị tỷ lệ. Các mốc màu giữ <=30% xanh, >30–33% cam, >33% đỏ.

## API đối chiếu Ads và duyệt nhóm — ADR-0074

- `GET /api/v1/crm/webcake/review/groups/`: áp write scope CEO/Kế toán/Leader; lọc Team/nhân sự/ngày trước nhóm, tìm trong nhóm, lọc `label=ads_mismatch|suspected_duplicate`, phân trang 20 nhóm. Trả UUID, version và token bằng chứng từng receipt; hai căn cứ, các đơn đối chiếu và tổng tiền nguồn phía UI. Không trả token hoặc payload tùy ý. Đơn ngoài Team được che thông tin.
- `POST /api/v1/crm/webcake/review/batch/`: `request_id` UUID, `group_key`, `rows[{uuid,version,token}]` (1–500), `action=keep|exclude`, `employee_uuid` khi giữ đơn lệch, `reason`. Scope + toàn bộ phiên bản kiểm tra trong transaction; lỗi bất kỳ không áp một phần. 409 nếu stale/khác nhóm hoặc request_id dùng lại cho nội dung khác; retry cùng actor/nội dung trả kết quả cũ. Trả queued không đồng nghĩa đã cộng tiền: worker còn kiểm ERP, blacklist, giá, bằng chứng Ads và chống trùng trước publish.
- `GET /api/v1/crm/webcake/review/history/`: tối đa 200 thao tác được phép xem, hỗ trợ tìm mã đơn và cùng bộ lọc kỳ/Team.

## Tự động xử lý Cần kiểm tra — ADR-0085

- **Worker tự loại**, chuyển `excluded`, không công bố:
  - `duplicate_auto_excluded`: đơn trùng đến sau; đơn đầu theo `received_at`, hoà thì so UUID, dưới khoá nhóm.
  - `no_product_auto_excluded`: `book_selection_missing`.
  - `invalid_phone_auto_excluded`: SĐT không qua `normalize_phone`.
  - `phone_blacklisted`.
  - Mỗi lần ghi `Audit webcake_webhook.decision` (`auto=true`) và `webcake.review` (`decision=auto_exclude`, `reason_code`).
  - `suspected_duplicate` không còn được tạo cho đơn Webcake mới.
- **Hàng chờ:** `review_attention()` chỉ còn `state=pending`; `pending_count` và `orders.review_count` theo cùng phạm vi.
- **`GET webcake/review/`:** mỗi dòng trả thêm `assignable`, `employees[{uuid,name}]`, `suggested_employee_uuid` (chủ mã Ads trên form) cho các lý do `ASSIGNABLE`:
  - `ads_lookup_invalid_data`, `ads_lookup_permission`.
  - `ads_identity_unverified`, `ads_account_outside_team`, `unknown_ads`, `missing_ads_code`.
  - `radio_identity_unverified`, `invalid_ads_code`, `conflicting_ads_code`, `unknown_or_ambiguous_ads_code`.
- **`POST webcake/review/{uuid}/`** với `action=assign_employee`:
  - Body `{version, reason, employee_uuid}`.
  - Write scope Team (`writable`), đơn `pending` có lý do `ASSIGNABLE`, nhân sự thuộc `references(ctx, team)`.
  - Lưu `attribution_decision={employee_uuid, evidence_hash, manual:true}` và xếp xử lý lại ngay.
  - `policy_for` dùng quyết định này khi bằng chứng Ads còn cùng hash. Lỗi Facebook tạm thời không được chọn.
- **`manage.py auto_resolve_review [--dry-run]`:** áp luật cho đơn `pending` đã lưu, theo `received_at`, cùng thứ tự khoá với worker. Không gọi Facebook / ERP; chạy lại không đổi gì.
- **`FORM_CODE_FALLBACK`** (`ads_lookup_invalid_data`, `ads_lookup_permission`): `policy_for` dùng `evidence.radio` khi không có quyết định tay khớp hash.
- **`normalize_books`:** đặt `selection_unread=true` khi có giá trị lựa chọn mua nhưng không đọc được. Lúc đó worker và lệnh giữ `book_selection_missing` ở trạng thái `pending`.
- Endpoint review cũ giữ tương thích; `exclude_grouped=1` chỉ bỏ các nhóm mới khỏi danh sách bổ sung dữ liệu, không thay pending_count.
- Migration 0039 thêm binding attribution_key mặc định rỗng, Inbox attribution/decision, cache Ads và batch idempotency. Không backfill, không viết lại tiền/nhân sự cũ. Lịch sử mới nhập đi cùng worker đối chiếu; deferred publication chỉ cho persisted history run đã quét đủ, đúng nguồn/page/kỳ.


### Projection Tổng hợp MKT theo người xem — ADR-0075

### Lịch sử Sheet được xác nhận — 12/11/2026

Theo [ADR-0076](../decisions/0076-confirmed-sheet-history.md), service `sheet_history` công bố lịch sử Team/ngày vào SheetDay/ImportBatch, lưu doanh số trước hệ số và chi tiết sản phẩm không có PII. Bản có `history_policy=sheet-history-gross-v1` thay toàn bộ ô báo cáo trong ngày được xác nhận; không cộng Facebook/Webcake chồng ngày. Ngoài ngày đó giữ live. Metadata `historical_periods` và `sales_origin=sheet_history` chỉ rõ nguồn; tổng kỳ/sản phẩm được tính lại từ ô ngày. API MKT loại trường phụ lịch sử chứa gross và tài khoản trước khi trả response. Trace CPQC lịch sử không trả campaign live làm căn cứ cho số Sheet. Baseline, checksum, audit và bản trước giữ khả năng đối chiếu/khôi phục; không mở endpoint ghi mới.

Tỷ lệ không đủ điều kiện hiển thị —, không chuyển thành 0,00%; không thay điều kiện tính tỷ lệ backend.

### Chi tiết projection MKT

Cập nhật 14/11/2026: ERP context giữ boolean `mkt_sales_gross` để tương thích; MKT không dùng claim này để mở ngoại lệ 100%. Response `GET /api/v1/crm/reports/?report_source=facebook_sheet` (định danh legacy của API trực tiếp) trả `sales_display: {policy: mkt-all-ninety-v2, factor: "0.9"}` cho mọi tài khoản kể cả admin. `value` trong metrics và các nhóm nhân đúng một lần bằng Decimal; không đổi ad_cost/count, dữ liệu lưu hoặc endpoint nguồn khác. Client không truyền được ngoại lệ. Cache chứa phiên bản policy mới để không dùng lại response 100% cũ. Xem [ADR-0075](../decisions/0075-mkt-viewer-sales-display.md).

## Chính sách trình bày %CPQC luôn hiện — 12/11/2026

Quy tắc mới của người dùng thay việc dùng `ratio_applicable`/`sales_partial` để ẩn %CPQC trong bảng Tổng hợp MKT. Client tính từ `ad_cost` và `value` sau projection doanh số theo người xem. Tổng dùng tổng tiền đã hiển thị, không trung bình tỷ lệ ngày. Giá trị thiếu vẫn null trong API; UI dùng 0,00% quy ước với tooltip, doanh số0 cũng hiện0,00%. Các cờ coverage/eligibility giữ contract và ý nghĩa nội bộ, không mở quyền hay thay điều kiện KPI/thưởng. Không migration hoặc đổi endpoint.


## Sửa nhận diện sản phẩm và encoding được duyệt — 14/11/2026

Người dùng yêu cầu sửa bộ ghép sản phẩm, hợp nhất biến thể tên JUICE lỗi mã hóa, giữ nguyên doanh số/số đơn/CPQC và đối chiếu trên bản sao trước khi đưa VPS. Chỉ đổi lớp phân nhóm báo cáo, không sửa đơn, payload, snapshot hoặc lịch sử tiền.

- Đọc tên sách một cuốn sau `Buy 1 BOOK:` không bắt buộc ngoặc kép; nhận thêm mẫu `Buy COMBO: 1 BOOK...` và các tên sách được nêu rõ. Không chọn cuốn đầu làm sản phẩm đại diện.
- Với form sách có lựa chọn mua hàng, `radio_input_2` chứa tên thuần được đối chiếu catalog trong cùng Team như một căn cứ sản phẩm đại diện. Giá trị Buy trong trường này vẫn là lựa chọn mua, không phải tên thuần. Chỉ trường này đứng một mình không đủ. Tên sản phẩm tường minh là căn cứ chính; tên gói mua/ấn bản chỉ dùng dự phòng vì có thể khác tên đại diện. Không dùng cặp tên này để tự tạo alias toàn cục. Các trường sản phẩm tường minh mâu thuẫn nhau vẫn giữ chưa xác định. Tên chưa có catalog không tự fuzzy-match.
- Bổ sung catalog từ tên sách đầy đủ đã lưu bằng command `reconcile_products --source webcake`: mặc định dry-run, apply có actor/reason/audit và idempotency. Không đọc Meta/Webcake mới; không lấy tên page/khách hay mọi radio làm tên sản phẩm.
- Hậu tố campaign chỉ mở rộng grammar đã kiểm chứng: EDU kèm số, BÀI/P/ĐH/CAMP/NHÓM kèm số, ngày và các marker cũ; không cắt hậu tố bất kỳ.
- `product-reference-v2` phục hồi một lần encoding UTF-8 bị đọc nhầm cp1252/latin1 nếu round-trip khớp và dấu hiệu lỗi giảm, không bỏ ký tự. Khi biến thể lỗi trùng duy nhất tên chuẩn, Catalog trả chung UUID chuẩn và redirect UUID cũ khi lọc. Bản ghi nguồn và hai UUID catalog gốc vẫn giữ; không xóa lịch sử. Nhiều ứng viên chuẩn thì không tự chọn.
- Cache/freshness sản phẩm chứa phiên bản resolver, tránh trả kết quả cũ. Tổng Team/người/ngày phải giữ nguyên cả khi dịch chuyển tiền từ nhóm chưa xác định sang sản phẩm đúng. Admin vẫn 90% trong Tổng hợp MKT; không mở rộng policy sang báo cáo sản phẩm.

### Projection Quảng cáo và tên tab Ads (14/11/2026)

`GET /api/v1/crm/context/` bổ sung `report_employees`, chỉ chứa các employee đã nằm trong context được cấp. `code` dùng cùng `report_display_references` như báo cáo, không thay `employees.code`, UUID, Team hoặc authorization. Không tìm tên gần đúng hoặc tạo mã mới.

`product_costs.details` bổ sung `ads_spend` (Decimal string nguyên tệ), `account_name` (tên cấu hình nguồn) và `source_row` ổn định theo khóa nhóm. Nhóm chi tiết thêm Account ID nội bộ để hai tài khoản có cùng currency/rate không bị gộp. Không trả Account ID/campaign ID mới trong dòng chi tiết. `note` là nhãn hiển thị `AGENCY` theo yêu cầu mới, thay quy ước note null trước đây; không ghi dữ liệu nguồn. Các nhóm/tổng CPQC hiện hành giữ nguyên. Cache projection sản phẩm tăng schema version; cache MKT không đổi.

Frontend bỏ cột tỷ giá, hiển thị CP Ads kèm currency và Tài khoản chạy. Refresh lỗi tạm giữ bảng cùng phạm vi, lỗi 401/403 xóa bảng. Mã Ads trên thanh điều hướng dùng UUID và quyền server; không dùng tên tab làm quyền.


## Lịch sử ba tháng và hàng chờ theo ngày — 14/11/2026

Đã chốt theo [ADR-0079](../decisions/0079-crm-history-window-review-days.md). Context bổ sung history_window {unrestricted, min, max, current_month, timezone}. Permission kiểm kỳ ở API trước cache; kỳ ngoài quyền trả 403 history_period_forbidden, chi tiết ngoài kỳ trả 404, danh sách không chọn ngày tự giới hạn. Cache có cửa sổ động. Review groups trả thêm day_totals {ngày: {orders, groups}} sau lọc trước phân trang; sort source_day giảm dần, ngày thiếu cuối. Không đổi token/group_key và batch transaction. Màn Đơn hàng chia hàng chờ theo lý do từ 18/11 (ADR-0086, mục dưới); day_totals còn dùng cho màn nhóm độc lập.

## Quy tắc CPQC dùng tiếp sang tháng mới — 17/11/2026

Người dùng xác nhận 17/11/2026: quy tắc CPQC các tháng như nhau, mặc định chỉ tính campaign VIT, không tính TEST. Ngày không nằm trong policy đã commit nào dùng policy đã commit gần nhất trước ngày đó (cùng tài khoản, tỷ giá, chế độ). Policy mới của CEO cho kỳ đó luôn thay thế; policy sau không áp ngược về trước. Team chưa từng có policy vẫn báo thiếu quy tắc. Cache/freshness tính cả policy trước kỳ để policy mới làm mới báo cáo. Tài khoản mới gắn vào Team chưa có trong policy cũ vẫn báo thiếu nguồn cho đến khi CEO xác nhận policy mới. Tỷ giá doanh số PHP theo tháng không đổi.

## Mười ba khung lấy CPQC — 19/11/2026

Người dùng chốt 17/11/2026 chín khung, rồi 19/11/2026 thêm 08:00, 10:00, 14:00, 16:00 và đổi 13:00 thành 13:30. Lịch chọn lọc chạy 03:00, 07:30, 08:00, 09:00, 10:00, 11:00, 13:30, 14:00, 15:00, 16:00, 17:00, 20:00, 23:50 giờ Việt Nam, thay 7 khung của ADR-0061. Khung 03:00 và 20:00 lấy lại cả hôm qua; 23:50 chỉ lấy hôm nay để kịp xong trước khóa tháng lúc 00:00. Phần lớn tài khoản dùng UTC+8 nên ngày của chúng kết thúc 23:00 giờ Việt Nam. Mỗi lượt lấy lại trong một giờ sau khung vẫn giữ tên khung đó.

## Tỷ giá doanh số dùng tiếp sang tháng mới — 17/11/2026

Người dùng xác nhận 17/11/2026: tỷ giá luôn theo ô CEO/kế toán đã đặt. Tháng chưa có ô riêng dùng tỷ giá của tháng gần nhất trước đó của cùng Team; `GET reports/sales-fx/` trả thêm `carried_from` (tháng nguồn hoặc null) và `version: 0` cho tháng chưa có ô riêng. Lưu tỷ giá cho tháng đó tạo ô riêng, không đổi tháng trước. Không áp ngược về trước; Team chưa từng đặt vẫn dùng mặc định. Cache/freshness đã chứa toàn bộ ô tỷ giá của Team nên đổi tháng trước làm mới tháng đang dùng tiếp.

## Gán sản phẩm theo tên campaign giống Sheet — 17/11/2026

Người dùng chốt 17/11/2026 (theo yêu cầu "y hệt Excel"): campaign `MÃNV-VIT-SẢN PHẨM-…` lấy đoạn thứ 3 (tách bằng dấu `-`) làm sản phẩm, rồi khớp chính xác với danh mục Team. Thứ tự: tên đầy đủ khớp danh mục → đoạn thứ 3 khớp danh mục → quy tắc đuôi `[AD…]`/ngày cũ. Không khớp mờ; đoạn không có trong danh mục vẫn là "Chưa xác định sản phẩm". `product_mapping.VERSION = product-reference-v4` làm mới cache. Đơn Webcake ghi `Buy 1: <tên>` (hàng không phải sách, ví dụ USB) được hiểu như `Buy 1 Book: <tên>`; ô sản phẩm tường minh trên form vẫn ưu tiên. Đã đưa lên VPS 17/11/2026. Tổng CPQC Team không đổi; chỉ dịch chuyển giữa các dòng sản phẩm.

## Hàng chờ theo lý do và địa chỉ khách — ADR-0086

- `GET /api/v1/crm/webcake/review/`:
  - Mỗi dòng thêm `address: {line, area} | null`. `line` là số nhà, đường (`fields.address`, dự phòng `address`), tối đa 300 ký tự, gộp khoảng trắng. `area` là "Barangay, Thành phố, Tỉnh" đổi từ `commune_id`/`district_id`/`province_id`.
  - Thêm `reason_counts: {reason: số đơn}` trên cùng queryset đã lọc của trang (state, Team, nhân sự, ngày, `exclude_grouped`), trước phân trang.
- `GET /api/v1/crm/webcake/review/groups/`: mỗi đơn và mỗi đơn đối chiếu được phép xem thêm `address`. Đơn ngoài phạm vi vẫn chỉ trả `{restricted: true}`.
- Tên vùng: `crm_domain/webcake_address.py` đọc `crm_domain/geo/ph.json` (`{province, district, commune}: {mã: tên}`), tạo bằng `scripts/fetch_ph_geo.py` từ API địa giới công khai của Pancake. Không gọi mạng khi xử lý request. Mã không có trong bảng thì bỏ qua.
- Quyền: địa chỉ đi cùng điểm cuối và phạm vi đang trả số điện thoại. Không có quyền mới, không đổi audit, trạng thái hay doanh số.

## File Excel công ty: luật trùng — ADR-0085 (18/11/2026)

- `classify()`: dòng trùng `duplicate_key` (SĐT + sản phẩm + ngày) có `state=excluded` và `excluded_reason`. Trường hợp loại: đã có `CompanyOrderSource` chưa bị loại, hoặc đơn CRM cũ cùng khóa, hoặc dòng không phải dòng sớm nhất trong file (theo `placed_at`, rồi `row_number`). Dòng sớm nhất là `ready`. Không còn tạo `pending` vì trùng; commit không lưu dòng bị loại.
- `manage.py auto_resolve_company_orders [--dry-run]`: với `CompanyOrderSource state=pending`, nhóm theo khóa. Đã có đơn trong CRM thì loại hết; nếu chưa, `create_order` cho dòng sớm nhất và loại phần còn lại. Audit `company_order.keep|exclude` (`auto=true`), actor là người nhập file.
- `GET/POST company-orders/review/` giữ nguyên cho dòng còn chờ.

## Quay lại token trước — ADR-0088

- `GET /api/v1/crm/facebook/configuration/?team=` trả thêm `previous {fingerprint, saved_at}` và `can_restore`, chỉ cho người có quyền đổi token của nguồn đó. Không bao giờ trả token.
- `POST /api/v1/crm/facebook/configuration/` `{team, action: 'restore'}`: quyền giống đổi token; reader hoán đổi token đang dùng với token trước; CRM `adopt_revision` (huỷ lượt đang đọc), đồng bộ tài khoản nếu là token riêng, audit `facebook_source_restored`. Reader từ chối thì trả 409 và không đổi gì.

## Nhiều token Facebook mỗi Team — ADR-0124

- `GET facebook/configuration/?team=` trả thêm `tokens[]` (Token 2…N: `id`, `label`, `fingerprint`, `previous`, `can_restore`, `can_configure`, `can_remove`), `can_add`, `max_tokens` (10). Token 1 vẫn là các trường cũ.
- `POST facebook/configuration/`: `{team, action: 'challenge', mode: 'add'}` cấp nguồn `team-…` mới; `{team, action: 'challenge', token}` đổi token của ô đó; `rotate` với `source` nhận diện ô (Token 1, ô thêm hoặc ô mới). `remove`, `restore`, `reconcile` nhận thêm `token` (uuid). `token` sai định dạng → 400; token của Team khác hoặc người không phải CEO/Leader Team → 403. Thêm token khi Team dùng token chung → 403. Trùng token: thêm mới → 409; đổi token thành token của ô khác → gộp (`merged_into`).
- Xóa Token 1 khi còn ô khác: Token 2 lên làm Token 1 (audit `facebook_token_promoted`).
- `campaigns/source/?team=` trả thêm `tokens[]` (`id`, `label`, `fingerprint`, `accounts`, `checked_at`, `status`; CEO/Leader thấy thêm `identity`, `app`, `businesses`, `listed`) và `accounts[].token`. `POST campaigns/source/` `{team, action: 'refresh', token}` kiểm một ô.
- `DELETE google/mccs/<id>/` gỡ được cả MCC cuối.

## Báo cáo theo thị trường — ADR-0087

- Context CRM (từ ERP `crm_bridge`) thêm `employees[].market`, `performance_employees[].market`. `teams[]`, `write_teams[]`, `webcake_teams[]` thêm `market` (mã chung hoặc rỗng) và `markets` (danh sách mã). Mã: `PH`, `TH`, `MY`. Không thêm PII; phạm vi Team giữ nguyên.
- Không thêm API báo cáo. Màn Tất cả Team gọi `GET reports/?report_source=facebook_sheet&team=…&from=…&to=…` cho từng Team của thị trường rồi cộng ở giao diện. Tổng = tổng các Team; ô `null` của một Team bỏ khỏi tổng.
- URL giao diện: `market=` cùng `team=` rỗng là Tất cả Team của thị trường.

## Cấu hình kết nối — ADR-0090

- Màn `/crm/webcake` gồm cột Team bên trái, hai màn Doanh số / CPQC và hàng ô nền tảng. Webcake và Facebook dùng đúng các API hiện có; Google, TikTok, Shopee là ô "Sắp có", không gọi API.
- Quyền đọc màn: superuser, `ceo`, `leader` (Team mình), `ads` và `viewer` (chỉ xem). `accountant` và người có Team nhà code `BACKOFFICE` nhận 403 ở `GET webcake/manage/`, `manage/pages/`, `manage/check/`, `manage/history/` và `POST manage/configuration/` (đọc cấu hình).
- Context CRM thêm `can_open_connections` (cùng quy tắc) để ẩn menu. `campaigns/source/` và `facebook/configuration/` giữ quyền đọc cũ.

## Google Ads qua MCC của Team — ADR-0091 (giai đoạn 1: xem thử)

- Bộ đọc riêng `google-ads-reader` (mTLS): `GET /v1/gteam-…/status|accounts|costs?account=&from=&to=` (tối đa 31 ngày, chỉ tài khoản dưới MCC của nguồn) và `POST /configuration/status|challenge|rotate|restore|remove` ở cổng cấu hình riêng. Chỉ `googleAds:search` với GAQL cố định; khóa lưu trong bộ đọc, giữ một bản trước. Lưu khóa chỉ khi service account có vai trò `READ_ONLY` trên MCC.
- CRM: `GET/POST google/configuration/?team` (`challenge`, `rotate` với `envelope` + `source`, `restore`, `remove`); `GET google/sources/`; `POST google/accounts/refresh/`; `GET/POST google/preview/` (`team, account, from, to`). Đọc: như màn Cấu hình kết nối (ADR-0090). Ghi và đọc thử mới: CEO, Admin hoặc Leader của Team.
- Bảng `GoogleAdsConnection`, `GoogleAdsAccount`, `GoogleAdsCampaignDay` (migration 0044), tách khỏi bảng Facebook. Bản xem thử không vào CPQC, báo cáo hay xếp hạng (`counts_in_cpqc: false`). ADR-0096: bảng `GoogleAdsSync` (migration 0046) ghi mỗi lượt đọc; service `google-sync-worker` (`manage.py google_sync --loop`, image CRM, `compose.google-sync.yaml`) đọc ở 13 khung giờ của Facebook; báo cáo CPQC khối GG đọc `google_cost.converted` (gán theo mã đầu tên campaign; tỷ giá theo loại tiền của tài khoản: USD nhân ô USD/VND của khối GG (`SalesExchangeRate.usd_rate`, migration 0050, mặc định 26.250), VND không nhân, PHP nhân ô PhP/VND; ô riêng từng khối qua `SalesExchangeRate.unit` (migration 0049); thiếu lượt đọc thì để trống). `reports/sales-fx/` PUT nhận `rate` và/hoặc `usd_rate` (chỉ khối GG, 1.000–100.000); GET trả thêm `usd_rate`, `usd_default`, `usd_carried_from`. Mã Ads (20/11): bảng `AdsCodeAlias` (migration 0050, `code` duy nhất), API `google/ads-codes/` (GET danh sách, `people`, `suggested`; POST CEO/Leader) và `google/ads-codes/<id>/` (DELETE); mã thuộc người Team khác bị loại khỏi khối GG. Đọc bù: tài khoản chưa có lượt đọc phủ ngày 1 được đọc từ ngày 1; `manage.py google_sync --since`. `google/configuration/` trả thêm `sync` (lần đọc gần nhất, lỗi gần nhất). Nhiều MCC một Team (20/11): bảng `GoogleAdsMcc` (migration 0048, `mcc_id` duy nhất), `GoogleAdsAccount.mcc`; API `google/mccs/` (thêm, kiểm READ_ONLY) và `google/mccs/<id>/` (kiểm lại, gỡ); bộ đọc nhận tham số `mcc`.

## Khối Ads trong Team — ADR-0092

- **Ngữ cảnh:** mỗi Team có `units` (`['FB','GG']` hoặc rỗng); có thêm `unit_scope` `{team_uuid: 'FB'|'GG'}` cho Ads Facebook/Google của Team được chia.
- **Tham số `unit`** (hoặc `team=<uuid>:FB`, middleware `TeamUnitMiddleware` tách ra) ở: `campaigns/report`, `campaigns/cost-details`, `reports/` (CPQC), `reports/products*`, `orders`, `exports/orders`, `webcake/review*`, `company-orders/review`.
- **Phạm vi khối (ADR-0094, thay cách cũ theo chức danh):** Team → nền tảng → người.
  - Chi phí: FB = toàn bộ nguồn Facebook của Team (gồm "Chưa phân bổ", nhân sự lịch sử); GG = nguồn Google của Team (ADR-0096), chưa cộng vào tổng Team, Tổng hợp MKT và xếp hạng.
  - Đơn: cột `platform` (`WebcakeWebhookInbox.platform`, `WebcakeSourceOrder.platform`; đơn sổ qua `webcake_report__source__platform`) từ `fbclid` / `gclid|gbraid|wbraid` của link Ladipage; trống thì theo chức danh (Ads Google → GG, còn lại → FB).
  - Người thấy khối nào vẫn theo chức danh (`unit_scope`).
- **Kiểm tra:** khối không thuộc Team → 400; khác khối được giao → 403; không gửi `unit` → bị buộc vào khối được giao.

## Quy tắc CPQC theo tài khoản mới — ADR-0097

- Khi nguồn riêng của Team cập nhật danh sách tài khoản (đổi token, kiểm tra quyền, lượt đọc thấy tài khoản mới), tài khoản Facebook đang đọc được mà quy tắc của tháng chưa có được thêm vào một phiên bản quy tắc mới đã áp (`cpqc_auto.extend_policy`): cùng kỳ, cùng chế độ, tỷ giá là tỷ giá duy nhất đang có trong quy tắc cho cùng loại tiền (VND = 1). Mục Google giữ nguyên, không bỏ tài khoản nào.
- Không có hoặc có nhiều tỷ giá cho loại tiền đó thì không thêm; `campaigns/source/?team=` trả `policy_pending` (tên tài khoản) để khung nguồn báo.
- Không áp dụng cho nguồn `legacy`, Team chưa có quy tắc tháng hiện tại, hay tháng đã qua. Audit `cpqc.policy.auto_extend`.

Theo [ADR-0102](../decisions/0102-new-and-former-staff-in-reports.md) (20/11/2026): ngữ cảnh ERP→CRM có thêm `former_employees` (Nghỉ việc hoặc Tạm nghỉ, các Team được xem: `uuid, code, name, job_title, team_uuid, status, left_on`), chỉ dùng để gán chi phí. Khối GG gán camp cho người đã nghỉ, hiện "Tên · đã nghỉ dd/mm" và cảnh báo khi camp còn tiêu tiền sau ngày nghỉ. `google/ads-codes/` trả thêm `former`, `left_on`, `locked` cho mỗi mã và `former`, `left_on` cho mỗi người; gỡ mã của người đã nghỉ trả 400. ERP có `POST /api/v1/people/employees/archived/` tạo hồ sơ lưu trữ (Nghỉ việc, không tài khoản). Khóa cache báo cáo gồm `former_employees`.

## Tab thêm tay và đơn ghi nhận dưới mã Ads — ADR-0122

> **ADR-0128 (03/12/2026) thay một phần mục này:**
> - `google/ads-codes/` POST/DELETE trả 403; mã chỉ gắn ở hồ sơ ERP.
> - Mã chưa có người không còn dòng `{team}/__unassigned__:CODE`; chi phí và đơn của chúng cộng vào một dòng `{team}/__unassigned__` tên "Chưa nhận diện".
> - `employee=unassigned` lọc cả đơn của người theo mã chưa có chủ.
> - `report-tabs/` chỉ nhận `kind: employee`; `candidates.codes` luôn rỗng; tab mã cũ bị ẩn.


- **API `report-tabs/`:**
  - `GET ?team=` trả `tabs`, `can_edit`, và `candidates` (chỉ khi được sửa).
    - `candidates.codes`: `code, orders, money, last_order_at, owner_name, has_tab, product_like`.
    - `candidates.people`: `uuid, name, code, job_title, rank, has_tab`.
  - `POST {team, kind: code|employee, value}` trả 201 kèm `added`. Mã sai, người ngoài Team hoặc tab đã có thì trả 400.
  - `DELETE report-tabs/<uuid>/`.
  - Thêm/bỏ chỉ CEO và Leader của Team (403). Có Audit `report_tab_added` / `report_tab_removed`.
- **Ngữ cảnh:** có thêm `report_tabs` (`tab_uuid, kind, value, team_uuid, uuid, manual, tab_label, name, code`). `uuid` là người mà tab mở ra.
- **Tham số `employee`:** `reports/products*` và hàng Ads nhận thêm `employee` thuộc tab thêm tay của Team.
- **Binding `code:CODE`:**
  - Đơn có mã trên form mà không ai trong công ty giữ mã được ghi vào binding có `attribution_key='code:CODE'` và `employee_uuid = uuid5(NAMESPACE_URL, 'mrecrm-adscode:{team}:{CODE}')`.
  - Báo cáo cộng binding này cho người đang giữ mã trong `AdsCodeAlias` (kể cả mã gõ nhầm), nếu không có ai thì vào dòng `{team}/__unassigned__:CODE`.
  - Thêm mã ở `google/ads-codes/` hoặc từ ERP sẽ đổi `Order.employee_uuid/employee_name` sang người đó và thử lại ngay đơn đang giữ có mã đó.
- **Facebook:** đơn có mã trên form không gọi Facebook. Lỗi tra Facebook không giữ đơn có mã.
- **Bảng `ReportTab`:** migration 0062. Khóa cache báo cáo có thêm dấu vân tay `ReportTab`.

## Người hai Team — ADR-0168

- Ngữ cảnh ERP→CRM gửi một dòng cho mỗi (người, Team). Người hai Team có `own_teams` (Team chính đứng đầu) ở cả hai dòng; dòng Team thứ hai có thêm `also: true`. Người một Team không có hai trường này. Ngữ cảnh người xem có thêm `own_team_uuids`.
- CRM tra người bằng mã người cùng Team. Đơn và chi phí ở Team nào tính cho người đó ở Team ấy.
- Danh sách chọn người không theo một Team cụ thể thì hiện mỗi người một lần.
