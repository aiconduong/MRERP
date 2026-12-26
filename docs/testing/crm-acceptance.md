# Nghiệm thu MRECRM local

## Chuyển đồng bộ Facebook lên VPS — 10/11/2026

Theo [ADR-0072](../decisions/0072-facebook-sync-vps-single-owner.md): có backup hai nơi; local reader/worker/beat tắt và không tự restart; VPS chỉ có một bộ đồng bộ. Source revision, account scope, CPQC policy giữ nguyên. Reader mTLS hoạt động, CRM API/worker không có token hoặc egress trực tiếp. Beat chỉ phát hai lịch Facebook. Snapshot thật có fetched_at mới, tiền nguồn bằng tiền lưu và báo cáo không lệch; ghi coverage thiếu riêng. Không restore database đè dữ liệu VPS; đơn và Sheet phải được giữ. Xem [runbook](../operations/facebook-vps.md).

## Thay màn Quảng cáo — 10/11/2026

- /crm/ads mở bảng chi phí; các URL tab cũ mở cùng màn, không hiện ba tab cũ hoặc nhập Excel.
- Cùng API snapshot và bộ lọc: tiền, dòng chi tiết, phần chưa phân bổ không thay đổi;
  tổng kỳ không đổi khi chuyển trang, chọn sản phẩm có tổng tương ứng.
- Đổi Team xóa nhân sự/tài khoản; Back, reload và đổi kỳ giữ đúng phạm vi. Không có Team
  hiển thị hướng dẫn; denied/timeout không để bảng cũ hoặc trạng thái tải vô hạn.
- Publication mới tự cập nhật; thao tác lấy mới dùng đúng Team/kỳ và quyền hiện hành.
- Reports giữ lựa chọn Sản phẩm; điều hướng qua Quảng cáo không đổi route Reports.
- Kiểm desktop/mobile; màn nhỏ cuộn bảng trong vùng chi tiết, không tràn cả trang.


Trạng thái: **Đã hiện thực và kiểm thử local / Chờ nghiệm thu nghiệp vụ**. Theo [04](../04-tieu-chi-nghiem-thu.md), [yêu cầu](../product/crm-requirements.md) và [contract](../architecture/crm-contract.md).

## Điều kiện kiểm chứng

- Account/CRM role/scope/ownership/field policy ở list/detail/export/download/mutation; khóa/nghỉ việc/chuyển Team/thu hồi quyền có hiệu lực, CSRF và lỗi context fail-closed.
- Ba XLSX: đúng/sai, formula/macro/size/row limit, nhiều dòng sản phẩm, chưa khớp mã, team cũ/mới, replay, stale version và transaction rollback.
- PostgreSQL cạnh tranh preview/commit, mã mới trùng, nhiều xác nhận COD; không cộng trùng.
- Report và bảng cùng filter/scope, Decimal và null khác 0, chi phí chung không gán Ads, trạng thái đơn khác COD đã nhận.
- COD chưa khớp/đa khớp, nhiều lần trả, thiếu phí/tiền, chỉnh dòng đã chốt có lý do, audit không mất.
- UI desktop/mobile/keyboard/focus/empty/error/retry; refresh/back/forward và link ERP; riêng Ads không rò PII.
- Tải 5–10 phiên trong QA có import đồng thời; đo p50/p95/lỗi/CPU/RAM. Worker retry/retention và backup/restore fake DB/media; CRM ngừng ERP vẫn hoạt động.

## Bằng chứng

## Hiệu suất và theo dõi bán hàng — ADR-0031

Trạng thái: **Đã chốt phạm vi / Đã hiện thực và kiểm chứng local / Chờ nghiệm thu sản phẩm**.

- Tổng hợp người khớp tổng bảng; multi-line không nhân đôi; chi phí chung riêng; missing/0/lợi nhuận âm đúng.
- Phần trăm, dense ties, thiếu chỉ số không rank và Team độc lập. Nguồn nhập/tự tính không trộn.
- Mẫu tổng kết, sai mã/Team/tháng, công thức/file lỗi, retry, rollback, replace và target-vs-import concurrency.
- Ads tổng hợp Team nhưng records/export/source vẫn own; Leader ngoài Team/Kế toán ghi/thiếu grant/khóa/nghỉ/chuyển Team bị từ chối.
- Leader đặt mục tiêu → nhập/xác nhận → Ads xem → sửa có lý do → lịch sử; past target chỉ CEO. Preview không hiện với Ads.
- Hai tab/deep link/Back/Forward/reload, desktop/mobile/keyboard/error/retry. Backend/CRM E2E/lint/build/schema/drift/docs/diff và QA 5–10 phiên đọc khi nhập.

## Bằng chứng trước mở rộng

Xem [báo cáo QA 07/10/2026](../archive/testing/mrecrm-qa-20261007.md): 31 CRM backend, 214 ERP backend (gồm 7 bridge), 5 browser nghiệp vụ và 3 browser shell. Phép đo 5–10 phiên, restore và worker đã chạy riêng. File 5.000 dòng gây chờ commit tới khoảng 30 giây; chưa kết luận đủ tải production. Không tự chuyển Accepted hoặc triển khai production.

Bằng chứng mở rộng ADR-0031: [báo cáo kiểm thử CRM 08/10/2026](../archive/testing/crm-performance-qa-20261008.md).

## Bố cục báo cáo — 09/10/2026

Thay đổi UI local theo bản mẫu đã duyệt; trạng thái nghiệm thu nghiệp vụ giữ riêng. Kiểm tra bộ lọc áp dụng rõ ràng, tổng toàn kỳ qua phân trang, ba nhóm tổng hợp, điều hướng và giao diện desktop/mobile. Bằng chứng: [kiểm thử bố cục local](../archive/testing/crm-report-layout-qa-20261009.md).

Feedback 09/10 đã yêu cầu xóa bản Nhân sự × ngày cũ. Xác nhận mới ngày 10/10 thay thế yêu cầu này: Leader/Kế toán chọn mockup xem gộp bốn dòng/người, người dùng duyệt triển khai local. Bảng mới dùng khoảng 3/7 ngày hoặc toàn kỳ ngắn, giữ ba chế độ Nhân sự, Team, Ngày; không phục hồi bản ma trận cũ.

## Bảng Ads gộp — 10/10/2026

Đã hiện thực UI local; **chờ người dùng kiểm tra/nghiệm thu**. Tổng kỳ không đổi khi chuyển khoảng ngày/phân trang; ngày 31 được hiển thị khi kỳ có 31 ngày. Null chi phí khác 0, chi phí chung riêng, tỷ lệ làm tròn hai số; màu tham chiếu ảnh không phải policy đánh giá. Không có nút ô đỏ kế tiếp hoặc chú giải ngưỡng. Quyền API hiện hành giữ nguyên. Bằng chứng: [kiểm thử bảng Ads local](../archive/testing/crm-ads-local-qa-20261010.md).


### Hồi quy khôi phục mockup tháng — 10/10/2026

Bản sửa co khung theo số cột đã bị người dùng từ chối; kết quả kiểm thử/review cũ không thay yêu cầu đã duyệt. Kiểm tra mặc định trọn tháng, kỳ 30/31 ngày có đầy đủ cột dù API chỉ có ba ngày dữ liệu, API dùng đúng giới hạn, reload/Back giữ kỳ, khung rộng hết vùng nội dung, cuộn đến ngày cuối vẫn giữ cột tổng/nhân sự, toolbar dropdown và toàn màn hình/mobile. Trạng thái nghiệm thu người dùng vẫn riêng.

## Facebook source local — chờ kiểm chứng

Theo [ADR-0032](../decisions/0032-facebook-source-local.md): CEO lấy một tài khoản/kỳ qua UI/backend/worker; reload/history; empty thành công 0, lỗi không 0; đủ trang, retry/concurrency không trùng; giữ currency/timezone; token không vào log/DB/queue/response; quyền API trực tiếp CEO/role khác/invalid employment/CSRF. QA giả không gọi Meta; luồng live empty kiểm chứng riêng khi token được cấu hình local. Chưa có số liệu thật thì ghi chưa đối chiếu chi phí phát sinh. Nghiệm thu nghiệp vụ không tự đạt nhờ test xanh.

Bằng chứng hiện thực/local và gate còn thiếu: [QA Facebook 12/10/2026](../archive/testing/facebook-source-qa-20261012.md).


### Bổ sung được duyệt 12/10/2026 — nhập token trong app

Yêu cầu trực tiếp mới cho phép CEO có CRM grant dán Access Token hiển thị rõ vào tab nguồn Facebook, thay bước bắt buộc dùng launcher. Nút Hướng dẫn mở các bước và hyperlink Meta. `POST /api/v1/crm/facebook/token/` kiểm phiên/quyền/CSRF, ghi atomic secret local; không trả token, không lưu DB/log/queue/browser storage. Ô nhập được xóa sau khi lưu thành công; server không có API đọc lại token. Backend mount secret có quyền ghi, worker chỉ đọc. Công cụ local cũ vẫn dùng được. Kiểm thử role/CSRF, token sai, lỗi ghi không lộ secret, nhập/lưu/reload và mobile. Đây là thay thế giới hạn chỉ nhập token bằng công cụ local của ADR-0032, chưa áp dụng production.


### Chốt token chỉ đọc — 12/10/2026

Theo yêu cầu mới, từ chối lưu/sử dụng token chưa xác minh đầy đủ quyền. Chỉ chấp nhận ads_read (bắt buộc) và public_profile (tùy chọn); mọi quyền granted khác, dữ liệu quyền bất thường hoặc lỗi xác minh đều chặn. Xác minh trước lưu và trước khi đọc tài khoản/Insights trong mỗi client backend/worker; token cũ không được miễn kiểm tra. Không tự thu hồi quyền ở Meta. Launcher nhập file trực tiếp ngừng dùng để tránh bỏ qua kiểm tra. Dữ liệu đã lấy vẫn xem được. Đây là hàng rào trong app, không phải cách ly token khỏi agent có toàn quyền máy; chốt cách ly ngoài môi trường Codex chưa triển khai.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** ADR-0033: kiểm TSV/Decimal/ngày/mã lạ/ánh xạ/0/thiếu; cộng nhiều dòng và giữ dòng trùng có cảnh báo; thay thế kỳ chồng nhau, retry/conflict/rollback; nguồn không phát sinh; quyền aggregate khác quyền nguồn. E2E dán → preview → xác nhận → lọc/reload/thay thế; layout/mobile/keyboard. Chỉ nghiệm thu số thực sau đối chiếu kỳ ổn định; không gọi Meta trong test.


## Nhập theo nhân sự — cập nhật được duyệt 13/10/2026

**Đã chốt theo yêu cầu tiếp tục nâng cấp:** mặc định chọn Team và một nhân sự ERP trước khi nhập. Nguồn chi phí gồm Ngày/CPQC; nguồn đơn gồm Ngày/Doanh số, mỗi dòng là một đơn. Nhận TSV dán hoặc file XLSX/CSV/TSV hai cột theo mẫu, không chạy công thức. Có thể chỉ cập nhật một nguồn. Nguồn không chọn và nhân sự khác được giữ nguyên; ngày không phát sinh chỉ thành 0 trong nguồn/người/kỳ đã xác nhận. Chưa nhập giữ null, tỷ lệ chỉ có khi đủ cả doanh số và CPQC.

API sheet_metrics bổ sung employee_uuid và sources (orders/costs), orders_file/costs_file tùy chọn. Nếu có employee_uuid, server kiểm nhân sự thuộc Team hiện hành; không cần mapping/mã trong dữ liệu. Không truyền employee_uuid giữ luồng nhập Team cũ. Preview lưu phạm vi, nguồn, baseline; commit atomic merge người/nguồn, kiểm xung đột Team/ngày và lý do thay thế. Metadata nguồn/ngày giữ phiên bản riêng từng nguồn; dòng raw private 90 ngày như trước. Không thay Order/AdCost, quyền hoặc bố cục bảng.

Acceptance bổ sung: chi phí trước rồi đơn; nhập lại chi phí không đổi đơn/người khác; null khác 0; sai Team/UUID; file công thức/cột thừa/sai ngày; preview cũ conflict; lịch sử phục hồi đúng phạm vi; desktop/mobile. Local, không seed dữ liệu đang dùng.


## Bảng Team cố định — phản hồi thay thế 13/10/2026

**Đã chốt:** bỏ dropdown đổi người tại dòng. Chọn Team tự hiện đầy đủ danh sách nhân sự ERP trong quyền, kể cả chưa có bản nhập; từng người có bốn dòng theo ngày, dữ liệu ghép bằng Team UUID/Employee UUID/ngày. Thiếu dữ liệu giữ null/—, không tạo số 0. Giữ dữ liệu lịch sử đúng Team nghiệp vụ, không chuyển số theo tên hoặc cơ cấu hiện hành. Nguồn Sheet mặc định hiện tất cả dòng; sau nhập trở về bảng Team. Giữ bộ lọc nhân sự tùy chọn trên toolbar, bố cục/cuộn ngang/toàn màn hình. Yêu cầu này thay thao tác chọn người tại dòng vừa thêm.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](../architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](../architecture/facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## ADR-0036 CPQC và tổng kỳ

Kiểm tra một ngày trong tháng vẫn có tổng; mỗi chỉ số độc lập; missing khác 0; ratio lệch coverage bị chặn. Đối chiếu Decimal, nhiều tài khoản/currency, selected campaign, thiếu policy/rate/source, rename/unassigned, reset không cộng trùng. Preview conflict và commit lặp, nguyên tử, scope Team/own và trace redaction. QA riêng; không tạo policy thật khi chưa đủ bằng chứng công thức/tài khoản. Giữ layout/ngày/scroll/fullscreen; regression nguồn CRM/Sheet.

## CPQC Insights backend — ADR-0037

Kiểm thử không gọi endpoint campaigns trong luồng nhẹ; sparse/empty/Decimal/duplicate và lỗi giữa trang không công bố thiếu. Đóng trang vẫn thu thập; restart/queue outage tiếp tục đúng checkpoint, bấm lặp không tạo đợt thứ hai. Quota chờ, token lỗi dừng, ba lỗi tạm thời dừng, revision thay đổi từ chối. Công bố kiểm lại ERP và atomic toàn đợt; nhấn lặp không cộng tiền. Các vai trò thiếu grant/khóa/nghỉ việc/ngoài Team/biết UUID actor khác đều bị chặn. QA fake không chứng minh đã đối chiếu tiền Meta thật.

## Cấu hình Facebook — ADR-0038

Kiểm designated Leader allowed; CEO/Leader khác/Ads/ngoài Team/session không hợp lệ denied; CSRF ERP. Token chỉ ở browser tạm thời và reader, envelope không lưu/log/queue. Kiểm nonce hết hạn/replay/tamper/revision; token lỗi/thiếu account giữ file cũ, lỗi atomic replace không làm mất nguồn. mTLS cấu hình khác CA; worker/read cert bị từ chối. Giữ snapshot, vô hiệu tác vụ revision cũ; reconcile phục hồi response bị mất. Desktop/mobile mặc định đóng, Escape/Thu gọn xóa input, số có dữ liệu không đồng nghĩa đủ kỳ.

## Thống kê gọn và sản phẩm — 16/10/2026

Giữ số Sheet trước/sau; Sheet mặc định, không fallback nguồn. Panel đóng sau tải lại, một nút mở và một hành động lấy mới. Product tổng bằng CPQC cùng phạm vi/policy, gồm nhóm chưa xác định; nhiều tài khoản/campaign, TEST, số thập phân, thiếu nguồn khác 0 và kỳ một ngày. Ads không đọc sản phẩm đồng nghiệp; Leader không đọc Team khác; account/grant/employment không hợp lệ bị chặn. Bộ lọc không gọi Meta, không ghi snapshot. Sheet view sản phẩm báo thiếu chiều và giữ bảng nhân sự. Kiểm tra desktop/mobile/bàn phím/fullscreen, lint/build, API regression, OpenAPI và docs checker.

Bổ sung theo ảnh Sheet 16/10: bảng chi phí chi tiết có Ngày/ITEM/Nhân sự/Ghi chú/CPQC/Tỷ giá; cùng sản phẩm khác người hoặc tỷ giá không gộp sai. Tổng các dòng bằng CPQC cùng phạm vi. Sheet không có chi tiết phải hiện thiếu nguồn và nút quay lại, không còn fallback ngầm về bảng nhân sự. Trở về nhân sự giữ nguyên số liệu. Không điền AGENCY nếu nguồn chưa có.

### Sắp xếp nhân sự hai nguồn — 16/10/2026

Kiểm tra Sheet và API trực tiếp: mặc định doanh số trừ CPQC Tổng kỳ giảm dần; chọn %CPQC trong Bộ lọc phải đổi thứ tự tăng dần theo tỷ lệ tổng tiền. Kiểm tra tổng một ngày, bằng điểm, Decimal lớn, thiếu dữ liệu, cost_complete=false, ratio_applicable=false và 0% đã xác nhận. Sắp xếp không đổi tổng hoặc tạo request Meta; API nhận report mới tự xếp lại. Bằng chứng tự động: `crm-e2e/sales-ranking.test.mjs` và `crm-e2e/report-api-ranking.spec.ts`.

## Campaign cost-details (16/10/2026)

Nghiệm thu: chi phí đã công bố hiện ngay; chuyển nhân sự/tài khoản, lọc và phân trang không thay tổng cùng phạm vi. Nhóm nhiều campaign đúng Decimal; drawer truy nguyên được; unknown product không mất tiền; thiếu tỷ giá giữ tiền nguồn/CPQC null; thiếu coverage không che tiền. Tổng CPQC bằng report facebook_sheet cùng snapshot. Kiểm thử Leader/Ads/CEO, shared account, đoán row/account UUID, thiếu grant/employment; endpoint không gọi Meta. UI panel đóng sau tải lại, một cập nhật Team, giữ dữ liệu khi lỗi, desktop/mobile/bàn phím. Sheet ngày 14–15 chưa có chi tiết không được tuyên bố khớp.

Bộ lọc account nguồn API (16/10/2026): kiểm tra tổng/người/ngày/sản phẩm/trace chỉ tài khoản chọn, sum các tài khoản bằng tổng không lọc, không đổi doanh số/đơn/rate. Kiểm quyền account ngoài Team và Ads đoán account đồng nghiệp; reload/đổi view giữ account, đổi Team/nguồn xóa account. Không Meta khi lọc.

### Kiểm chứng hiệu năng xem sản phẩm API — 16/10/2026

- Báo cáo sản phẩm chỉ đọc trace campaign có phát sinh chi phí; không dựng chi tiết từ danh mục chi phí bằng 0. Coverage vẫn quyết định số 0 đã xác nhận và dữ liệu thiếu.
- Đối chiếu local EDU 01–15/10: request giảm từ 5,783 giây xuống 0,401 giây; metrics, nhóm nhân sự/ngày, chi tiết phát sinh và coverage không đổi. Đây là phép đo local, không phải cam kết độ trễ.
- Regression CPQC/campaign costs: 25 test đạt, 1 test bỏ qua trên SQLite. Không đổi công thức, tỷ giá, snapshot hay tác vụ Meta.

### Team mặc định cho nguồn API trực tiếp — 16/10/2026

Khi nguồn API trực tiếp chưa có bộ lọc Team và context chỉ có một Team được phép xem, tự chọn Team đó và ghi vào URL trước khi tải báo cáo. Áp dụng khi đổi nguồn, mở link trực tiếp và tải lại. Không hard-code EDU; không tự chọn khi có nhiều Team; không thay Team đã chọn hoặc phép tính CPQC.

Chi tiết CPQC chỉ liệt kê campaign có chi phí nguồn lớn hơn 0; lọc trước khi đếm/phân trang. Tổng tiền và trạng thái bao phủ giữ nguyên. Kiểm thử có hơn 50 dòng bằng 0 để tránh trang rỗng giả; đối chiếu TRUNGHM 01/10 trên dữ liệu local.

Chi tiết CPQC sắp xếp toàn bộ campaign có chi phí > 0 theo CPQC VND giảm dần trước phân trang; đồng tiền dùng Decimal, đồng giá cố định theo tài khoản rồi ID campaign. Đối chiếu 54 campaign TRUNGHM ngày 01/10 qua hai trang: thứ tự giảm dần và tổng 15.636.337,5 VND không đổi.

### Nghiệm thu kỹ thuật Lead website thử nghiệm — 16/10/2026

- Migration 0013 bổ sung nullable Lead và provenance; đã backup CRM trước áp dụng local, không sửa dữ liệu lịch sử chưa lấy.
- Backend regression CPQC/campaign/collection/Facebook/cost details: 94 tests, 90 đạt, 4 bỏ qua do SQLite. Reader boundary: 9 đạt. E2E chi tiết mới desktop/mobile và bộ lọc tài khoản: 4 đạt; build, OpenAPI validate và migration drift đạt.
- EDU 01/10: batch 03e32301-7bdc-4e0c-8144-98f35cfc1635 lấy và công bố 15/15 tài khoản có campaign phát sinh của 6 mã. 348 campaign chi phí dương có website_leads=0; tổng CPQC từng người trước/sau giống hệt, đơn/doanh số không đổi. Các ngày khác chưa lấy Lead vẫn null.
- Kiểm tra mẫu tài khoản act_1799561188043476 cùng ngày: Meta trả offsite_conversion.fb_pixel_complete_registration tổng 176, không trả offsite_conversion.fb_pixel_lead. Đây là bằng chứng loại sự kiện khác, chưa phải đối chiếu Ladipage/Sheet và chưa đổi chỉ số thử nghiệm sang CompleteRegistration.

### Thử CompleteRegistration EDU 01/10 — 16/10/2026

Batch cb59430d-f160-4f8f-b99c-16578c5e538e công bố 15/15 tài khoản. So sánh staged với snapshot hiện hành: chi phí từng campaign/ngày của cả 15 tài khoản không đổi. Sau công bố CPQC, doanh số, số đơn của 6 người không đổi.

Trong 348 campaign chi phí dương: DATNT 59, DIEPEDU 80, LINHTX 157, LUYENEDU 164, TRUNGHM 232, TRUONGEDU 57 CompleteRegistration (tổng 749). CPA tính cùng snapshot; chưa xác nhận khớp Sheet. Metadata action_type ghi offsite_conversion.fb_pixel_complete_registration. Mã [AD…] chỉ bỏ ở tên hiển thị, API vẫn giữ nguyên tên nguồn.

Kiểm thử: backend 65 tests (62 đạt, 3 SQLite skip), reader boundary 10 đạt, E2E desktop/mobile 2 đạt; frontend build, lint có warning sẵn có, docs/diff check đạt.

## Company order intake — 31/10/2026

Theo [ADR-0056](../decisions/0056-company-order-file-intake.md): kiểm headerless không mất dòng đầu, Draft form không phân biệt khoảng trắng/hoa thường, alias→UUID và mapping tường minh, múi giờ, field thiếu và công thức. Kiểm nhập lại, file chồng dữ liệu, đồng thời, conflict preview/version, giữ/loại nghi trùng, tiền null và tổng chưa đầy đủ. CEO/Kế toán/Leader theo scope, Ads không nguồn/PII/hàng chờ; identity hết hạn/khóa phải bị bridge từ chối. Kiểm tổng trước phân trang và không sửa nguồn Sheet/ranking. Bằng chứng tại [QA file công ty](../archive/testing/company-order-intake-qa-20261031.md).

### CPQC integrity
Theo [ADR-0060](../decisions/0060-cpqc-report-integrity.md), kiểm bảo toàn tổng gồm khoản chưa phân bổ; Ads/employee filter không nhận bucket này; tài khoản unavailable và nhân sự lịch sử không mất chi phí; ngoài Team bị từ chối. Công bố Sheet thay fingerprint. UI và Ads giữ null tỷ lệ/hạng khi phạm vi không khớp; doanh số 0 không xếp tốt nhất theo tỷ lệ. QA trong crm_domain.test_report_integrity; dữ liệu tổng hợp giả, không dùng khách hàng thật.

## Facebook chỉ cập nhật tháng hiện tại — 04/11/2026

- Kỳ theo Asia/Ho_Chi_Minh; kiểm tra cuối/đầu tháng, tháng 2 nhuận và 12 → 1 bằng đồng hồ giả. Tài khoản còn ngày cuối tháng cũ không gọi Insights kỳ cũ.
- Lịch thường, lịch chọn lọc, lấy bù, API create/resume, worker, phân trang/retry và publication đều chặn tháng cũ với `period_closed`; lịch sử GET vẫn xem được. Không có ngoại lệ CEO.
- Dừng lặp lại an toàn cả standalone/collection, cross-month, priority/deferred; giữ snapshot thành công. Kiểm thử rollback nếu chuyển tháng trước commit. Không purge queue.
- Local 04/11: 114 kiểm thử backend trên PostgreSQL đạt, 23 kiểm thử reader đạt; frontend build đạt, lint 0 lỗi (còn warning nền). Docs checker và diff check được chạy. OpenAPI validate có 36 thông báo serializer/2 warning như bản trước thay đổi, không phát sinh thêm; chưa tuyên bố contract toàn repo sạch lỗi.
- Khi bảo trì: 0 lượt tháng cũ đang mở cần dừng; chạy cleanup hai lần đều 0. Hash trước/sau 291.195 CampaignDay và 3.906 CampaignCoverage trước tháng 11 giống nhau. Lịch chọn lọc vẫn bật, tiếp tục kỳ tháng 11. Backup DB nằm ngoài Git ở tmp/current-month-deploy/before-current-month.dump.

## Webcake API pull pilot

Theo [ADR-0065](../decisions/0065-webcake-pull-pilot.md): kiểm thử lịch sử/phân trang, cùng ID cập nhật không trùng, lỗi trang sau không lưu dở, duplicate trang fail, hết auth dừng, mất quyền dừng, retry/backoff, metadata redaction và cả ba test không vào Order/SheetDay. Đối chiếu hai lượt thật vẫn cùng số ID.

## Page Webcake động — ADR-0068

[Biên bản 05/11](../archive/testing/webcake-dynamic-pages-qa-20261105.md): backend/worker đã triển khai local, 74 test PostgreSQL đạt, page mới được đăng ký bằng POST Webcake thật. Chưa đạt nghiệm thu toàn luồng doanh số vì payload form chưa có sản phẩm và tiền tệ hợp lệ; không thay kiểm chứng thật bằng QA hoặc ép accepted. Giữ các điều kiện thiếu dữ liệu, blacklist, quyền, replay, cutover và lịch sử theo ADR.

## Reload nhân sự/ngày — 09/11/2026

Đã chốt theo yêu cầu trực tiếp: Reload chỉ lấy tài khoản đã từng có campaign của Employee UUID trong snapshot đã công bố, giao với tài khoản hiện được cấp/khả dụng của Team. Đúng một ngày trong tháng hiện tại. Không tự quét toàn Team kể cả mode legacy missing; chưa biết nguồn trả trạng thái rõ ràng, không gọi Meta. Lịch nền hiện có tiếp tục phát hiện tài khoản mới; không mở lại tháng cũ.

Mỗi tài khoản chỉ công bố khi lấy đủ trang, qua đối chiếu; áp overlay nhân sự/ngày, lỗi giữ snapshot cũ. Không thay số đồng nghiệp, không cộng chồng, không cho snapshot cũ ghi đè mới. Lượt Reload mới không tái sử dụng snapshot cũ hơn thời điểm bấm. Tiến độ ghi nguồn đã biết, không đánh đồng hoàn tất Reload với coverage toàn Team. Lượt employee_day shared_scope cũ đang mở được dừng an toàn, giữ dữ liệu đã công bố và lịch sử. Không đổi lịch/rate limit/token/CPQC/doanh số/đơn.

Nghiệm thu: scope known-only/không nguồn/nguồn bị thu hồi; legacy missing không mở rộng; hai người chung tài khoản; nhiều trang/lỗi và số0 hợp lệ; thứ tự publication nền/Reload; retry/dedup/queued promotion; nguồn mới được nền tìm thấy và có ở Reload sau; quyền và tháng hiện tại. Đối chiếu tiền trước/sau bằng snapshot cùng phạm vi, tách kiểm thử giả lập khỏi kết quả Meta thật.


## Hồi quy publication và tải đa Team — 09/11/2026

- Sau Reload một người/ngày: chi phí nguồn, CPQC và provenance ở cost-details bằng snapshot Thống kê; người/ngày khác giữ nguyên. Signature cũ trả 409 kể cả cache đang bật.
- Common snapshot mới hơn thay overlay; zero và thiếu nguồn vẫn khác nhau; thiếu tỷ giá không thành zero.
- Khóa publication bận không làm mất lượt thử lại; Team bị tắt hoặc collection bị thay thế không được hồi sinh. Dispatcher phục hồi collection ready, không phát thêm lượt Meta.
- 100 phiên native trên bản sao: 50 Ads lấy theo lịch, 80 Reload, webhook tổng hợp; đối chiếu từng người với Decimal và hash lịch sử trước/sau. Không thay dữ liệu thật hoặc phép tính để vượt bài tải.
- p95 báo cáo mục tiêu không quá 5 giây, lỗi dưới 1%; báo riêng giới hạn máy local, tải nguồn giả lập và thời gian cập nhật thực tế. Không suy kết quả local thành nghiệm thu VPS thật.

## Cache theo ngày — 10/11/2026

- Đổi snapshot/policy của một ngày không đọc lại campaign của các ngày còn lại; tổng kỳ, chi tiết, provenance, thứ tự/phân trang và missing khác zero giữ nguyên.
- So sánh toàn bộ kết quả cache bật/tắt, cache lỗi, thay scope/nhân sự/bộ lọc; không dùng cache để bỏ kiểm quyền ERP.
- Ngày chưa đổi được tái sử dụng dù publication của ngày khác hoặc Team khác thay đổi. Cache ngày có giới hạn dung lượng, không lưu model reset/payload hoặc credential.
- Chỉ ghi đạt khi đủ 30 phút với 100 phiên, pha 80 Reload dưới ngưỡng, đối chiếu HTTP/ledger/hash lịch sử xong; lượt bị dừng hoặc bộ phát tải lỗi không được ghép để đủ thời lượng.
# Quản lý kết nối Webcake — 10/11/2026

- Đổi tên tồn tại sau tải lại, không đổi secret/policy tiền; version cũ bị từ chối. Xóa có bước xác nhận, API bị thu hồi thật chứ không chỉ ẩn UI. Không tự xóa cấu hình thật khi nghiệm thu giao diện.
- Cá nhân/Team trên cùng anchor độc lập; request đã xác thực phải kiểm lại trước nhận, enrollment không sao chép tombstone. Khóa đã xóa không đọc/cấp lại qua endpoint cũ. Đơn, page và doanh số giữ nguyên; audit không secret. Staff/Backoffice chỉ đọc, Leader ngoài Team, người không đủ điều kiện và thiếu CSRF không sửa được.

- Nhóm nhân sự, tìm page, phân trang trên 100 page không mất dòng; lần nhận dữ liệu khác lần nhận đơn accepted. Page chưa có đơn không tự bị báo hỏng.
- Gắn page dùng lại API; cấu hình Team yêu cầu mã Ads, API cá nhân không tự tạo mã/chủ mới. Không chuyển chủ khi có xung đột.
- Check chỉ đọc, không request URL nhập, không tạo test order/receipt; kiểm hash và tổng đơn/doanh số trước/sau. Chưa có bằng chứng không báo thành công.
- Staff/Leader/Backoffice/CEO đúng read scope; đoán UUID ngoài Team bị từ chối. Quyền đọc không mở secret; Ads không đọc khóa Team/người khác; Leader Backoffice chỉ đọc secret Team mình quản lý. Config lỗi không lộ secret qua lỗi/GET/audit; no-store.
- UI desktop/mobile, drawer đóng/Escape, lỗi tải và thử lại, dữ liệu thật, mapping thu gọn; lint/build, backend Webcake regression, OpenAPI/docs/diff check.



## Webcake thêm cấu hình và dấu vết API

Kiểm tra tạo cá nhân/Team, replay request, thất bại ghi file rollback; đúng vai trò/Team, credential revoked và giả credential trong payload. Page cũ là Chưa xác minh, page gửi qua cá nhân rồi Team hiển thị Team và giữ lịch sử hai API; cùng đơn không cộng trùng. Filter/pagination giữ đúng người và API; desktop/mobile không tràn viewport. Migration chỉ thêm bảng, không sửa tiền hoặc mapping cũ.


## Team Webcake

Catalog hiện Team chưa có page/nhân sự, loại Backoffice dù đổi tên; không cho ngoài read/write scope. Tạo Team API không cần Employee; hai lần tạo dùng lại cùng key. Page mới thiếu mã Ads được lưu Team/chưa phân bổ. Phân bổ đúng người rồi worker nhận đúng một đơn/doanh số, gửi lặp không tăng, CPQC không đổi. Không đổi chủ page đã có số. Role viewer không cấp/đọc secret/phân bổ. ERP unavailable/revoked không công bố đơn. Mobile/desktop và check theo Team không tạo đơn thật.

## Lịch sử Webcake theo Team (10/11/2026)

- Quét đủ trang trước nhập; lỗi giữa trang và retry không cộng sớm hoặc lặp đơn.
- Source UUID và tổ chức/page/display ID trùng đều được giữ nguyên; khóa chung webhook và Sheet.
- Ô Sheet có số 0 vẫn là nguồn đã có, không cộng bù mù.
- Đơn thử, TEST/QA chưa xác minh, thiếu giá/tiền tệ, chưa phân bổ, ngoài phạm vi không được cộng.
- Tạo Order và công bố doanh số bằng nghiệp vụ hiện hành; không đổi CPQC.
- Đọc/ghi kiểm quyền, ERP lỗi từ chối; không trả credential, PII hoặc page ngoài Team.
- Desktop/mobile: mở, kiểm tra, nhập, nhóm cần kiểm tra, đóng/mở và tiếp tục lượt lỗi.

## Lịch sử trước mốc kết nối — 11/11/2026

- Scan ngày cũ không tạo page/owner/đơn; import mới tạo theo radio_input_3 đã xác minh. Cùng source hoặc page/display ID không cộng lại qua cả history và webhook.
- Page đã có chủ khác, mã mâu thuẫn/ngoài Team/nhân sự không hợp lệ và TEST/QA giữ riêng; không rò tên page ngoài Team. Đổi quyền sau preview phải chặn import.
- Đơn trước cutover hiển thị đúng nhân sự/ngày, freshness thay đổi, giữ binding/cutover và ledger cũ. Tiền PHP gồm ship nhân 400, không nhân 90%, CPQC trước/sau bằng nhau.
- Ô có nền Sheet kể cả 0 vẫn giữ đối chiếu, không cộng chồng; lỗi giữa trang giữ checkpoint và không ghi đơn trước khi quét đủ.
- Kỳ ngày và ranh giới múi giờ được kiểm tra tại API. Chỉ source thuộc lượt lịch sử đủ trang/đang nhập được vượt cutover; cờ payload giả không có hiệu lực.
## Bằng chứng nhập bù lịch sử Webcake

[Kiểm thử và triển khai 11/11/2026](../archive/testing/webcake-history-backfill-qa-20261111.md): backend đã triển khai, bảo toàn dữ liệu cũ; quyền đọc hiện tại chỉ trả QA, nên nhập đủ lịch sử EDU thật vẫn chưa nghiệm thu.


## Duyệt nhóm Ads–radio (ADR-0074)

- Cùng người, thiếu ID nhưng radio đúng, Ads lookup lỗi, ID giả/sai quan hệ, tài khoản/nhân sự ngoài Team, campaign đổi người.
- Một page nhiều người; đơn cũ và CPQC/tỷ giá không đổi; webhook gửi lại/lịch sử cùng source không thêm tiền.
- 100 đơn một nguyên nhân; bỏ ngoại lệ, giữ draft đổi nhóm; hai nhãn đồng thời, loại không chọn người; một lần xác nhận.
- Batch stale/ngoài scope/khác nhóm/replay với nội dung khác phải rollback toàn bộ; hai reviewer cùng lúc chỉ một lần ghi nhận.
- Lịch sử mới nhập được queue đối chiếu trước publication; run đã done vẫn giữ bằng chứng phạm vi cho deferred publication, không tự mở cutover.
- API mới không lộ secret/đơn ngoài scope. Mobile không tràn trang, xem chi tiết bảng bằng vùng cuộn riêng. Lịch sử tìm được đơn đã loại.


### Tổng hợp MKT — ADR-0075

Cập nhật 16/11/2026: Tổng hợp sản phẩm (tổng Team và từng nhân sự) cùng 90% doanh số với Tổng hợp MKT cho cùng phạm vi; số đơn/CPQC không đổi; không nhân hai lần; cache cũ không được dùng. Bằng chứng: `crm_domain.test_product_report`.

### Lịch sử xác nhận — ADR-0076

Đối chiếu từng người/ngày/CPQC/doanh số/số đơn với nguồn; tổng sản phẩm bằng MKT trước hệ số. Lưu tiền gốc, 90% đúng một lần và không lộ gross qua trường phụ. Công bố lại idempotent; baseline cũ bị từ chối. Snapshot Facebook mới trong ngày lịch sử không cộng chồng, ngày live sau tăng thì tổng kỳ tăng tương ứng. Bảo toàn Order, Webcake và CampaignDay; quyền ngoài Team/own bị từ chối. Cache tự đổi theo SheetDay batch. Tỷ lệ thiếu dữ liệu hiện — và tỷ lệ hợp lệ vẫn tính từ số hiển thị. [Quyết định](../decisions/0076-confirmed-sheet-history.md).

### Projection MKT theo tài khoản

Admin gốc; CEO không admin/Leader/Backoffice/Ads/viewer 90%, cùng ô/tổng, null và0 bảo toàn. Cùng cache không lẫn response hai nhóm; query/header không giả mạo cờ; account khóa/employment hết hiệu lực bị từ chối. Product/report nguồn khác, giá đơn, tỷ giá/CPQC/count và DB không đổi. %CPQC/thứ hạng dùng value hiển thị. Xem [ADR-0075](../decisions/0075-mkt-viewer-sales-display.md).

## Nghiệm thu %CPQC luôn hiển thị — 12/11/2026

- Ô ngày, tổng ngày, tổng nhân sự và tổng kỳ đều hiện tỷ lệ dù cờ coverage/ratio_applicable báo chưa đủ.
- Kiểm tra missing/null/zero không có NaN/Infinity/dấu gạch; hiện0,00% quy ước mà dữ liệu nguồn không đổi.
- CPQC / doanh số hiển thị, 100% và90% theo danh tính hiện hành; làm tròn, màu, tỷ lệ trên100% và số thập phân nhỏ giữ đúng.
- Tooltip phân biệt giá trị quy ước với phép chia; không tuyên bố dữ liệu đã đầy đủ.
- Không đổi tiền, số đơn, lịch đồng bộ, xếp hạng hoặc công thức KPI/thưởng.


## Tổng hợp MKT: mọi tài khoản 90% — 14/11/2026

Theo cập nhật ADR-0075: admin, CEO, Leader, Ads cùng nhận 90% doanh số nguồn cho từng ô ngày/người/Team/tổng kỳ. Claim admin cũ không mở ngoại lệ. Kiểm tra API, cache đổi phiên bản, Decimal và projection idempotent; CPQC, số đơn, tỷ giá, lịch sử nguồn và báo cáo sản phẩm giữ nguyên. %CPQC chia theo doanh số đang hiển thị.


## Lịch sử ba tháng và hàng chờ theo ngày — 14/11/2026

Đã chốt theo [ADR-0079](../decisions/0079-crm-history-window-review-days.md). Kiểm cửa sổ tháng hiện tại + hai tháng trước, chuyển năm/tháng 2/biên giờ Việt Nam; query URL/export/detail không vượt kỳ; CEO/Backoffice/accountant không đổi Team scope. Kiểm review ngày mới nhất trước phân trang, tổng ngày theo lọc, ngày thiếu cuối, không sửa đơn/tiền khi chỉ xem, desktop/mobile và duyệt nhóm.

Bằng chứng: [kiểm thử và triển khai cửa sổ lịch sử](../archive/testing/crm-history-window-20261114.md).
