# Facebook reader local

Source of truth của ranh giới credential theo [ADR-0035](../decisions/0035-facebook-reader-isolation.md); thay phần nhập/lưu token CRM của ADR-0032/0034. Ngày 10/11/2026, [ADR-0072](../decisions/0072-facebook-sync-vps-single-owner.md) mở triển khai reader hiện có trên VPS, giữ mTLS và chỉ một nơi chạy. Các quyết định production khác của OD-11/21 không được suy ra từ lần chuyển này.

## Ranh giới

Token Meta cũ chỉ được mount vào reader. CRM backend/worker có chứng thư mTLS client, không có token Meta. Reader không có DB, Docker socket hoặc source mount; non-root, filesystem read-only, drop ALL capabilities và no-new-privileges. CRM chỉ tham gia mạng internal; reader có mạng egress. Frontend không tham gia reader-private và không có chứng thư client. Người có quyền host/Docker vẫn nằm ngoài ranh giới bảo vệ.

## API nội bộ

HTTPS mTLS `facebook-reader:8443`, source cố định `legacy`. Chỉ GET `/v1/legacy/status`, `/accounts`, `/account`, `/campaigns`, `/insights`. Account/campaign/insights nhận `account=act_ID`; danh sách nhận cursor; Insights nhận from/to ISO tối đa 31 ngày. Có revision tùy chọn để khóa một tác vụ vào phiên bản nguồn. Mọi query khác, tham số lặp, URL tuyệt đối, đường dẫn mã hóa và method override bị từ chối. Không chấp nhận fields, method, header, URL hoặc Graph path tùy ý.

Meta request do reader tự dựng, GET và fields cố định; TLS mặc định xác minh server, không redirect, không dùng proxy môi trường. Cursor được dùng lại tại endpoint cố định, không theo URL next. Response chỉ có trường contract, cursor và revision; không URL Meta hoặc credential. Token có ads_read là bắt buộc, các quyền bổ sung không mở API ghi. Quyền được kiểm tra tại mỗi request nguồn. Tối đa ba lần thử lỗi tạm thời, theo Retry-After trong hạn request; worker giữ deadline 10 phút.

Revision là HMAC của token bằng khóa server riêng, không phải token và không dùng để truy cập Meta. Thay token hoặc chứng thư server thay revision. Mọi trang cùng tác vụ phải cùng revision; worker và bước publish kiểm lại trước công bố. Race sau lần kiểm cuối không thể thu hồi dữ liệu đã đọc; nguồn không bao giờ được ghép trang từ hai revision. Snapshot công bố giữ revision để truy vết.

## API CRM và quyền

- `/facebook/token/` trả 410 cho CEO, các vai trò khác tiếp tục bị từ chối. Không phân tích hoặc ghi token gửi vào.
- `/facebook/status/` báo trạng thái dịch vụ; nguồn CEO refresh/fetch dùng reader, giữ nguyên quyền CEO.
- POST `/campaigns/connections/` chỉ CEO, nhận team/revision/account_ids. Danh sách ID phải rõ ràng, không rỗng; xác minh với danh sách Meta được đọc qua reader. Không nhận token. Leader/Ads không cấp thêm tài khoản.
- GET connection và các API report/reset giữ quyền Team/own như [campaign contract](facebook-campaigns-contract.md). Leader lựa chọn trong danh sách CEO đã cấp. Revision kết nối và revision nguồn độc lập, cả hai phải hợp lệ khi công bố.
- Lỗi reader không fallback tới Meta. Snapshot cũ giữ nguyên; thiếu dữ liệu không thành 0.

## Local certificates và triển khai

`scripts/facebook_reader_certs.py` tạo CA local cùng leaf server/client (EKU riêng); CA private key không lưu. Chứng thư leaf 180 ngày, CA 365 ngày. Không in private key; client/server được mount riêng read-only. Theo dõi hạn chứng thư, thay cả bundle bằng maintenance riêng trước hạn; không tự tạo token Meta hoặc chỉnh quyền Meta.

QA dùng `qa_server.py` với dữ liệu giả, bị loại khỏi image bàn giao. Kiểm tra mutation chỉ trên fake transport. Reader thật không có cờ chuyển upstream sang URL khác. Kiểm chứng mạng dùng `scripts/check_reader_isolation.py` trong CRM, bao gồm hostname Meta, IP Internet và cổng host. Tách kiểm chứng quyền truy cập mạng khỏi đối chiếu số tiền trên Ads Manager.

Backup DB/token/cert trước chuyển đổi, dừng tác vụ; migration chỉ thêm source/revision. Không khởi chạy job cũ thiếu revision. Rollback giữ báo cáo cũ và dừng fetch, không mount token trở lại CRM. Không thay Sheet, AdCost, CPQC hoặc debug/pilot.

Reader yêu cầu 500 dòng mỗi trang danh sách/Insights (cố định server); vẫn kiểm tra toàn bộ cursor, fields và quyền. Kích thước trang Meta trả không phải bằng chứng đã lấy hết.

## Nhóm CPQC có giới hạn — 13/11/2026

Theo [ADR-0077](../decisions/0077-bounded-cpqc-group-read.md), GET `/v1/legacy/cost-group` nhận đúng accounts/from/to/revision; tối đa 3 account duy nhất, cùng kỳ. Reader kiểm ads_read đầu/cuối, metadata một lần mỗi account và đọc hết trang Insights với trường CPQC cố định. Không cache quyền lâu dài, không trả partial pages; giữ kiểm revision giữa các phép đọc và kiểm quyền công bố tại CRM. Trả accounts keyed theo account ID, mỗi phần có account/data/pages hoặc lỗi invalid_data, cùng revision/from/to/complete và telemetry tổng. Lỗi nguồn/quyền/timeout làm fail toàn response. Operation cũ giữ tương thích. Chi tiết ngân sách, retry và rollback ở ADR.

## Phiên lượt CPQC — 13/11/2026

Theo [ADR-0078](../decisions/0078-cpqc-request-budget.md), GET `/v1/legacy/cost-run` chỉ nhận revision: Reader kiểm ads_read một lần, đọc `me/adaccounts` (id/name/currency/timezone_name, đủ trang) và trả `run` 32 ký tự hex, số tài khoản, `expires_in` 1800 giây và telemetry. Phiên chỉ nằm trong bộ nhớ Reader, gắn revision, tối đa 8 phiên; không lưu dòng Insights, cursor hay token. `cost-group` nhận thêm `run` tùy chọn: khi có, Reader bỏ kiểm quyền đầu/cuối nhóm và dùng metadata của phiên; tài khoản không có trong danh sách vẫn đọc metadata riêng. Phiên không tồn tại, hết hạn hoặc khác revision trả mã `run`, không đọc dữ liệu; CRM bắt đầu đúng một phiên mới. Revision vẫn kiểm giữa các trang và CRM vẫn kiểm quyền trước/sau công bố. Khi mức chờ pacer đổi, Reader log `meta_usage` chỉ gồm phần trăm usage lớn nhất theo header app/ad_account/business. `ads-identities` nhớ 6 giờ khi Meta từ chối truy vấn Ad mở rộng nhưng chấp nhận truy vấn đơn giản của cùng Ad, để không tốn một request mỗi đợt; Ad ID sai không được ghi nhớ.


## Cấu hình chỉ định — ADR-0038 (15/10/2026)

Listener dữ liệu 8443 giữ nguyên. Listener nội bộ 8444 dùng CA/client cấu hình riêng, không mount client cấu hình vào worker. POST cố định `/configuration/status`, `/configuration/challenge`, `/configuration/rotate`. Challenge RSA-OAEP/AES-GCM dùng một lần trong 5 phút. Chỉ reader giải mã; credential được kiểm tra ads_read và các tài khoản đã cấp trước atomic replace. Secret chuyển vào thư mục riêng chỉ reader mount writable; không mở filesystem còn lại.

[ADR-0088](../decisions/0088-keep-previous-token-and-restore.md): mỗi lần thay token, reader giữ token đang dùng ở `<token>.previous` (0600, một bản). `/configuration/status` trả thêm `previous {configured, revision, saved_at}`, chỉ có fingerprint. `/configuration/restore {actor, accounts, source?}` kiểm token trước như rotate rồi hoán đổi hai file; kiểm tra không đạt thì không đổi gì. Xoá token riêng thì xoá luôn bản trước. Kiểm tra token khi lưu hoặc quay lại dùng bộ giãn nhịp riêng, không chờ sau lượt đọc chi phí đang chạy.

CRM `/api/v1/crm/facebook/configuration/?team=UUID` GET trả `can_configure`; chỉ người được chỉ định nhận trạng thái nguồn. POST nhận action `challenge`, `rotate` hoặc `reconcile` và team; rotate chỉ nhận envelope mã hóa. Các vai trò khác bị chặn tại server. Mọi POST xác minh phiên/CSRF qua ERP và xác minh lại quyền trước khi gọi reader. Mất response sau lưu: reconcile đọc revision và cập nhật kết nối, không ghi lại credential. Token cũ không trả về UI.

## Giới hạn tháng hiện tại — 04/11/2026

Thay quy tắc lấy tháng trước của ADR-0059/0061: chỉ nhận kỳ thuộc tháng hiện tại theo `Asia/Ho_Chi_Minh`, giới hạn ngày cuối theo múi giờ tài khoản. API tạo/resume/publish trả HTTP 400 với `code=period_closed`, `detail=Chỉ cập nhật tháng hiện tại`. Reader dùng cùng mã lỗi, kiểm tra trước mỗi request/retry và sau nhận kết quả. Chặn công bố khi kỳ vừa hết hạn, transaction rollback. GET lịch sử không bị chặn. Không ngoại lệ theo vai trò.

`crm_domain.current_month.stop_closed()` là thao tác idempotent: khóa cùng publication, hủy collection cũ, fail job chưa công bố và gỡ schedule reference/priority cũ; giữ payload đối soát và dữ liệu đã công bố. Lịch đang bật tiếp tục tháng mới với tần suất hiện có. Không purge queue.

## Nhận diện quảng cáo cho đơn Webcake — ADR-0074

Bổ sung 12/11: đọc metadata theo nhóm tối đa20 Ad ID duy nhất qua GET nội bộ `/v1/legacy/ads-identities?ads=ID,ID`. Không nhận fields/path/URL/method tùy ý. Reader kiểm quyền một lần, gọi GET từng Ad ID với trường cố định `id,account_id,campaign_id,campaign{id,account_id,name}`. Nguồn không hỗ trợ mở rộng trường thì dùng đường phẳng `ads-identity` và dùng lại metadata Campaign trong nhóm; vẫn kiểm đầy đủ quan hệ Ad–Campaign–Account, whitelist kết quả và revision. Không mở Graph root hoặc batch POST. Thời hạn nhóm590 giây, client592 giây trong deadline600 giây; không tăng tốc độ Meta. Nếu hết ngân sách, trả riêng ID đã xác minh và lỗi cho các ID còn lại; lỗi không biến thành thiếu ID/radio fallback. Giữ ads_read, mTLS, pacing và Retry-After; không gọi Insights, không sửa quảng cáo. CRM gom Ad ID đang chờ, cache một lần và ưu tiên xử lý receipt đã có bằng chứng; mỗi receipt vẫn tự kiểm Team, radio, giá, blacklist và trùng trước công bố.

GET nội bộ `/v1/legacy/ads-identity?ad=ID&campaign=ID` (ít nhất một ID), chỉ số 1–40 chữ số, thêm revision tùy chọn. Reader gọi metadata cố định `id,account_id,campaign_id` cho Ad và `id,account_id,name` cho Campaign, kiểm quan hệ cả hai và tài khoản. Trả ad_id/campaign_id/account_id/campaign_name đã whitelist; không nhận fields, URL hay path tự do. mTLS, pacing, cache/coalescing và quyền ads_read hiện hành giữ nguyên. Đây là metadata, không lấy Insights tháng cũ. CRM kiểm tài khoản/nhân sự trong Team và lịch sử nhận diện không mâu thuẫn trước dùng UUID. Cache thành công 1 giờ, lỗi nguồn 5 phút; retry không tự hạ xuống radio.

## Thông tin nguồn — 14/11/2026

Theo [ADR-0080](../decisions/0080-leader-team-ad-accounts.md), `GET /v1/legacy/source-info` chỉ nhận revision.

Reader kiểm `ads_read`, rồi đọc `me` và `app` với đúng trường `id,name`, và đọc `me/adaccounts` với các trường `id,name,account_status,currency,business{id,name}`, đủ mọi trang. Các quyền đã cấp lấy lại từ bước kiểm `ads_read`, không gọi Meta thêm.

Response gồm `identity`, `app`, `permissions`, `accounts` (kèm Business Manager sở hữu) và `timing`. Không trả token, đoạn token, cursor hay trường nào khác. Dòng nào chứa token hoặc sai định dạng thì cả response bị từ chối. Revision được kiểm lại trước khi trả.

## Nhiều nguồn token — 14/11/2026 (ADR-0080 đợt 2a, chưa triển khai)

- **Đường dẫn:** `/v1/<source>/<operation>`, với `source` là `legacy` hoặc `team-` kèm 12 ký tự hex. Theo ADR-0124 một Team có thể dùng nhiều nguồn `team-…` (Token 1…N); reader không đổi, mỗi nguồn vẫn là một file token với token trước riêng. Reader từ chối mọi giá trị khác trước khi đọc token. Operation, tham số và allow-list Meta không đổi.
- **Token:** `legacy` vẫn ở file cũ. Nguồn của Team là file cùng thư mục secret, tên `<file cũ>.<source>`, quyền 0600, ghi bằng atomic replace. Revision tính riêng theo token của từng nguồn.
- **Listener 8444:** `status`, `challenge`, `rotate` nhận thêm `source` (không gửi thì là `legacy`, để CRM cũ vẫn chạy).
  - Challenge gắn với nguồn; rotate phải dùng đúng nguồn đó, cả trong bản mã hóa.
  - Nguồn của Team được bắt đầu với danh sách tài khoản rỗng, nhưng token phải đọc được ít nhất một tài khoản. `legacy` vẫn bắt buộc giữ các tài khoản đã cấp.
  - Rotate trả thêm `source` và `accounts` (`id`, `name`, `currency`, `timezone_name`, tối đa 1000 dòng). Dòng nào chứa token thì bị bỏ.
- **`cost-group`:** lỗi 403 của một tài khoản được cô lập thành `{error: "permission"}`, giống `invalid_data`; các tài khoản khác vẫn trả dữ liệu. Mất `ads_read` toàn token vẫn làm hỏng cả nhóm.
- **`cost-run`:** trả thêm `listing` (metadata tài khoản đã đọc ở bước đầu phiên) để CRM thêm tài khoản mới của nguồn Team mà không tốn thêm request.
- **`source-info`:** mỗi tài khoản có thêm `timezone_name`.
- Mọi nguồn dùng chung một bộ điều tốc request (ADR-0078).
