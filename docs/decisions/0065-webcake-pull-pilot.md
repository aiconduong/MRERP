# ADR-0065 — Webcake API pull pilot

## MR QUÝ’s Group và trạng thái lịch sử — duyệt 12/11/2026

Người dùng xác định workspace cần đọc là MR QUÝ’s Group, cho phép lấy bù EDU 01–10/11 và cấm thay đổi page thật. GET theo page được kiểm chứng trả lịch sử trong khi API tổng hợp trả rỗng. Theo trả lời trực tiếp: đơn hủy, đang hoàn, đã hoàn giữ riêng, chưa cộng. Trạng thái giao hàng hợp lệ khác 0 chỉ được xét công bố khi có run lịch sử đầy đủ; giữ nguyên enum nguồn, kiểm trùng và đối chiếu Ads–radio. Không hồi tố ledger cũ. Chi tiết phạm vi, namespace receiver legacy và bằng chứng nằm trong [contract](../architecture/crm-contract.md) và [QA](../archive/testing/webcake-mr-quy-history-20261112.md).

## Nhập bù ngày trước mốc kết nối — duyệt 11/11/2026

**Accepted theo yêu cầu trực tiếp:** sửa lịch sử EDU ngày 01–10/11, nhận đúng mã từ `radio_input_3`, chống trùng, công bố vào báo cáo trên VPS. Doanh số nguyên tệ gồm tiền hàng và ship quy đổi theo cấu hình tháng 400 VND/PHP, **không nhân 90%**; CPQC giữ nguyên.

Lượt lịch sử có khoảng ngày rõ ràng, quét đủ trước khi nhập. Nhận diện mã chính xác bằng UUID/alias đã xác minh và kiểm quyền ERP; không suy tên người từ tên trang. Page chưa biết có thể được ghi nhận trong Team khi mã hợp lệ; page đã có chủ khác phải giữ kiểm tra. Bản xem trước không tạo page, nhân sự hoặc doanh số.

Cho phép công bố riêng các source thuộc lượt lịch sử đã quét đủ, trong kỳ được duyệt, trước ngày bật nhận đơn mới. Không sửa mốc của binding hoặc ghi đè ledger/Sheet. Báo cáo và fingerprint phải đọc được các đơn lịch sử đã chấp nhận, kể cả kỳ kết thúc trước mốc kết nối. Các khóa nghiệp vụ source UUID và tổ chức/page/display ID dùng chung với webhook; nghi trùng khách giữ kiểm tra. Không tự coi webhook thành công là quyền đọc lịch sử của cùng workspace; phải kiểm chứng nguồn đọc bằng page thật.

## Bổ sung lịch sử theo Team — duyệt 10/11/2026

**Accepted theo yêu cầu trực tiếp:** lấy bổ sung đơn tháng hiện tại của EDU vào Báo cáo chi phí, chống trùng đơn đã nhận và nền Sheet, giữ số cũ. Giao diện tại Kết nối Webcake → Team → Lấy đơn lịch sử, kiểm tra trước rồi nhập phần đủ điều kiện. Đây là tác vụ chủ động, không bật lại polling năm phút.

CRM giữ run/staging riêng, cố định khoảng thời gian Asia/Ho_Chi_Minh, phân trang có checkpoint và kiểm quyền ERP trước mỗi bước. Dùng credential đọc Webcake ngoài Git/image; API trình duyệt không nhận/trả credential hoặc payload khách. Chỉ CEO/Leader write scope được chạy. Quét đủ số lượng và định danh mới cho nhập; lỗi giữ staging và toàn bộ số cũ. Nguồn trả API numeric status0/is_draft=false đã xác minh; không giả mạo một lần giao webhook.

Khóa chống trùng gồm source UUID và tổ chức/page/display ID, chia sẻ khóa xử lý với webhook. Không sửa source/receipt/ledger đã có. Ô nhân sự/ngày có tổng Sheet (kể cả 0) giữ để đối chiếu, không trừ hai tổng suy ra số mới. Page chưa gắn đúng Team, nhân sự chưa hợp lệ, trước mốc báo cáo, thiếu mapping hoặc có dấu hiệu TEST/QA giữ riêng; không tự đưa dữ liệu thử vào doanh thu thật. Không suy phạm vi toàn Team từ một credential hoặc từ tên page. Dùng lại normalization, blacklist, nghi trùng, tỷ giá, ledger/publication và Order projection hiện có. Báo cáo phải nói rõ phạm vi đã đọc và phần còn thiếu.

## Bổ sung kiểm thử nhiều tài khoản — 05/11/2026

Người dùng yêu cầu thử nhiều tài khoản Webcake, mỗi nhân sự một tài khoản, cùng endpoint CRM. Cho phép bổ sung chế độ cấu hình local `webhook_connections`: mỗi khóa riêng chỉ được gửi các page binding đã khai báo, không tin owner từ payload. Khi bật chế độ này, khóa legacy không còn được chấp nhận nếu không được khai báo rõ trong danh sách. Trang/khóa gán trùng bị từ chối; giữ unique tổ chức + trang + mã đơn, blacklist và nghi trùng xuyên trang. Đây là mở rộng kiểm thử local, chưa chọn kiến trúc production hoặc quyền tự cấp kết nối. Chưa bật cấu hình nhiều kết nối trên runtime khi chưa xác minh tài khoản/trang thứ hai. Xem [QA và khoảng trống](../archive/testing/webcake-multi-account-qa-20261105.md).

- Status: `Accepted` (local pilot only)
- Date: `2026-11-04`
- Approval: Người dùng yêu cầu lấy cả đơn cũ, tự cập nhật đơn mới, chống trùng và giữ ba đơn test ngoài doanh số thật.

## Quyết định

CRM sở hữu bảng WebcakeSourceOrder riêng, không ghi Order, SheetDay, doanh số hoặc webhook receipt. Tất cả dữ liệu pull là staging thử, không có tự động chuyển thành nghiệp vụ. Ba UUID test đã kiểm chứng được đánh dấu riêng; bản ghi mới vẫn staging. ID nguồn + tổ chức là khóa duy nhất, cập nhật cùng ID không tạo đơn mới, không xóa khi nguồn thiếu bản ghi.

Một process CRM local dùng cùng backend image, database CRM và management command riêng, chạy mỗi 5 phút; không làm gián đoạn worker Facebook. Đọc API GET cố định api.webcake.io, không redirect, timeout và giới hạn trang/body. Quét lại toàn bộ lịch sử mỗi lượt để nhận cả thay đổi đơn cũ; mỗi lượt chỉ công bố sau đủ trang/không trùng ID. Tải lỗi giữ nguyên snapshot trước. Quy mô lớn cần incremental theo updated_at đã xác minh trước khi mở rộng.

Token phiên hiện có được người dùng cho phép dùng để đồng bộ, lưu file private ngoài Git, mount chỉ process pull; không xuất API/log/URL. Không sao chép credential vào database CRM hoặc frontend. Kiểm tra actor CEO/Leader và Team qua automation context trước đọc và trước lưu. HTTP 401/403 dừng tự gọi lại đến khi cấu hình credential thay đổi. Lỗi tạm backoff tối đa 1 giờ. Không tự đăng nhập hoặc tự tạo token. Chưa xác minh refresh tự động; hết phiên cần kết nối lại.

Endpoint đọc staging chỉ CEO với phiên ERP còn hợp lệ. Không mở PII hoặc dữ liệu tổ chức chưa mapping cho Leader; không tự gán đơn vào nhân sự. API kết quả chỉ metadata, không thông tin khách/secret. Triển khai local không chọn auth production hay chính sách doanh số mới.

## Mở doanh số thử cho #003 — xác nhận 04/11/2026

Người dùng yêu cầu triển khai trang thử LINHTX, #003 giá thử 350.000 VND, kéo lại không cộng trùng. Cho phép duy nhất binding server trong sales_pilot (organization, UUID nguồn, page, display ID, nhân sự/Team, tiền thử). Sau khi lấy đủ trang và kiểm quyền lần hai, đối chiếu status kiểu int 0 và is_draft=false của API đã kiểm chứng để ghi sổ WebcakeTestReceipt trong cùng transaction; không áp enum này cho webhook hoặc nghiệp vụ thật. Các đơn khác chỉ staging.

Khôi phục receipt cũ qua binding legacy_recovery ghim UUID receipt/payload hash/business hash nguồn sau đối chiếu page, display ID, ngày, người nhận và HMAC điện thoại cũ. Không cập nhật state bằng script DB. Mã nghiệp vụ giữ một receipt page/display ID, bổ sung source UUID + organization trong evidence; ID nguồn hoặc nội dung mâu thuẫn chuyển kiểm tra, giữ tiền đã ghi nhận. Lock inbox số 2 dùng chung webhook để không cộng hai lần; tính tổng từ receipt accepted bằng Decimal. Giá nguồn và tiền tệ nguồn giữ nguyên, giá 350.000 VND là giá thử phía server. Không ghi Order/SheetDay/bảng Ads thật.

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

## Bổ sung page LINHTX — xác nhận 04/11/2026

Người dùng yêu cầu webhook cho trang mới đã gửi, giữ giá nguồn và chống cộng trùng. Cho phép additional_pages ghim URL/page/nhân sự trên server; khóa nghiệp vụ vẫn tổ chức + page + mã đơn. Không thay binding hoặc tiền của trang cũ; không nhận owner từ client. Trang bổ sung capture-only cho đến khi xác minh payload thật. Bằng chứng và giới hạn nghiệm thu nằm trong QA webhook ngày 04/11/2026.

## Lấy lịch sử theo Team — đã duyệt 10/11/2026

Người dùng xác nhận đơn EDU cùng workspace đang kết nối và yêu cầu bổ sung tháng hiện tại, giữ số cũ. Chấp nhận truy vấn API `form_data/all` theo yêu cầu, bằng credential server riêng cho Team; không bật lại polling cũ. Dữ liệu phân trang được lưu riêng trong lượt đối chiếu; chỉ nhập sau khi quét đủ và kiểm quyền ERP. Không coi API lịch sử là webhook Form Submitted.

Chống trùng cả source UUID và tổ chức/page/display ID; bản ghi cũ không bị cập nhật. Có số Sheet cho cùng nhân sự/ngày (kể cả 0) thì giữ đối chiếu, chưa cộng lịch sử. Đơn thử xác định, tên page TEST/QA chưa xác minh, giá/tiền tệ không đủ căn cứ, nhân sự/page chưa đủ cấu hình đều không cộng tự động. Dùng luồng công bố doanh số hiện hành, không thay CPQC, tỷ giá hay định nghĩa doanh số.
