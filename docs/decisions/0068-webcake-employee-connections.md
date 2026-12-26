# ADR-0068 — Kết nối Webcake theo nhân sự và page động

## Doanh số gồm ship — được duyệt 07/11/2026

Yêu cầu trực tiếp mới nhất thay quy tắc tiền hàng-only và tỷ giá 404,1 trước đây: doanh số đơn đã chấp nhận = tiền hàng + ship, PHP quy đổi 398 VND/PHP trên Thống kê. Chi tiết đơn giữ PHP, tiền hàng và ship riêng. Áp dụng phép tổng hợp mới cho đơn đã lưu và đơn mới, không sửa số tiền nguyên tệ, trạng thái, mã đơn hoặc lịch sử nguồn. Nguồn tổng hợp cũ không có chi tiết đơn không bị tính lại. Không đổi tỷ giá CPQC.

Ship chưa xác định không được xác nhận là 0: cộng phần tiền hàng đã biết và đánh dấu doanh số chưa đủ. Freeship có giá trị 0 hợp lệ. Pending/excluded không cộng; số đơn và chống gửi lại giữ nguyên. Phiên bản công thức/FX nằm trong freshness; phát sự kiện công bố để bảng xếp hạng đọc lại. Không migration.

## Cấu hình chung toàn EDU — duyệt local 07/11/2026

Người dùng đã cho phép cấu hình API chung cho EDU, page mới khai báo mã Ads, không thêm tab và không cấp header từng người. Cấm thao tác Apps Script/Sheet và trang chạy quảng cáo thật. Quyết định này mở rộng thử nghiệm hai page ở cuối tài liệu, chưa cho phép production dùng cơ chế xác thực local.

Chế độ `scope=team` của khóa local bỏ allowlist page thử. Mã chính xác `fields.radio.ads` đối chiếu alias đã được gắn UUID trong lịch sử nhận diện CRM và các kết nối đã có. Alias trùng chủ hoặc ngoài Team giữ chờ; không suy từ tên khách, Webcake display name hoặc chủ khóa. Worker kiểm lại Team và `webcake_eligible` trước ghi tiền. Mã hoàn toàn mới chưa có liên kết UUID vẫn cần xác lập danh tính; không tự đoán.

Nhân sự đã nhận diện được tạo bản ghi sở hữu nội bộ dưới khóa theo tổ chức/Employee UUID, không phát khóa cá nhân. Kết nối cũ và page cũ giữ định danh, policy và lịch sử. Khóa chung vẫn thuộc phạm vi tổ chức/Team của cấu hình đã xác thực; không cho payload chọn phạm vi. Mốc báo cáo của nhân sự mới bắt buộc được cấu hình ở cấp Team, không lấy ngày nhận page làm mốc ngầm.

Ngày chuyển nguồn không chứng minh rằng tổng cũ chưa chứa đơn webhook. Báo cáo giữ ô doanh số/số đơn đã tồn tại; khi có webhook cùng ô, trả `overlap_pending` thay vì ghi đè hoặc cộng chồng. Ô chưa có nền dùng ledger webhook như trước; PHP quy đổi VND theo FX đã duyệt, không cộng ship. Phần đối chiếu nền còn thiếu không được coi là đã hoàn tất. Không sửa hoặc lấy thêm Sheet để thực hiện quy tắc này.

Kiểm thử kỹ thuật thêm 8 nhân sự × 3 page, gửi hai lần/page với 8 luồng nhận và 4 worker: 24 đơn, đúng 3 đơn mỗi người. Bộ hồi quy 67 tests đạt. Tất cả là dữ liệu giả QA, chưa thay thế nghiệm thu nhiều tài khoản Webcake qua Internet.

Đã bật `scope=team` local ngày 07/11 sau backup và kiểm tra alias; mốc nhân sự mới là 07/11. Đơn thật từ page giả LINHTX đã qua webhook: 699 PHP tiền hàng, 80 PHP ship; bảng Thống kê ngày 07/11 hiển thị 1 đơn/282.465,9 VND. Phát lại kỹ thuật hai lần qua gateway giữ nguyên một đơn/699 PHP. Bấm ô doanh số mở đúng Quản lý đơn hàng theo nhân sự/ngày. Cập nhật bằng chứng 07/11: hai tài khoản Webcake LINHTX và DIEPEDU đã gửi POST thật từ page giả; tab Thống kê mở sẵn tự tăng đúng người, phát lại kỹ thuật không tăng trùng. Gateway QA nhận đủ 100 đơn/200 lần gửi với cấu hình đã được duyệt; chưa chứng minh Webcake tự giao lại, mọi page mới, nền lịch sử toàn EDU hoặc VPS. Chi tiết bằng chứng trong [báo cáo kiểm thử](../archive/testing/webcake-recovery-20261107.md).

## Bổ sung đã chốt 06/11/2026 — cấu hình Team EDU

Theo xác nhận mới nhất, EDU dùng form sách, tiền PHP. File riêng `config-private/webcake/teams/edu.json` được chọn bằng UUID Team của kết nối đã xác thực qua index.json; không lấy Team từ payload. File thay policy VND của kết nối cho lượt xử lý mới, không xử lý lại receipt accepted. Team khác chưa khai báo giữ policy riêng hiện có. File được đọc lại khi xử lý, có version/hash; file đã khai báo bị thiếu/hỏng giữ inbox chờ. Không cần migration.

Profile books_php_v1 đọc lựa chọn Buy 1 Book/Buy Combo N Books từ fields đã kiểm chứng, không khóa field ID. Giá sau dấu =, PHP, Shipping COD/Freeship; ship không rõ để null. Tiền hàng combo tính một lần. Tựa sách trong dấu ngoặc kép hoặc alias xác minh là định danh sản phẩm; generic Combo 2 Books thiếu danh tính bộ sách vẫn giữ chờ, không dùng tên Team hay page làm sản phẩm. Không gọi API danh sách hoặc đặt đơn trên link thật để bổ sung bằng chứng.

Ledger giữ PHP nguyên tệ và Order.value (VND) để null; API doanh số đơn hàng cộng riêng từng tiền tệ. Thống kê VND đếm đơn accepted nhưng không cộng PHP chưa quy đổi, đánh dấu tiền chưa đủ. Không tự chọn tỷ giá. Giá nguồn lệch combo được lưu cảnh báo. Không áp 90%/0,95. Khóa chống trùng và quyết định cũ giữ nguyên; nghiệm thu POST thật chờ link ladi giả do người dùng cung cấp.

- Trạng thái: Accepted local
- Ngày: 05/11/2026
- Căn cứ: người dùng duyệt kế hoạch “Local: page mới dùng lại kết nối API, CRM tự nhận đơn”.

## Quyết định

Khóa xác thực một kết nối do CRM sở hữu, gắn tổ chức/UUID nhân sự/Team phía server. Page mới gắn cấu hình API dùng chung trong Webcake; lần giao đầu tự tạo page trong CRM. Không suy chủ sở hữu từ payload. Secret ngoài Git; DB chỉ giữ SHA-256 của khóa ngẫu nhiên dài ít nhất 40 ký tự. Đổi secret không đổi tổ chức, page hay mã đơn.

Registry page có khóa duy nhất Page UUID. Xung đột chủ page và thiếu/mâu thuẫn định danh được lưu bền vững riêng trước ACK; không tự chuyển chủ. Cho phép UUID nguồn hoặc UUID trong URL preview Webcake đã kiểm chứng, không suy từ tên trang. Worker đọc registry động thay file additional_pages.

Giữ inbox/Order/ledger hiện có; unique tổ chức + page + display ID, khóa page khi nhận diện và khóa nhóm/đơn khi ghi nhận. Snapshot cấu hình page cũ được nhập nguyên trạng. Không sửa quyết định cũ, đơn chờ kế toán hay CPQC.

Page mới không kế thừa sản phẩm, giá cố định hoặc fallback tiền tệ của page thử. Thiếu sản phẩm/tiền tệ giữ chờ; thiếu giá ở đơn hợp lệ vẫn đếm và đánh dấu tiền thiếu. Chỉ VND trong đợt này. Không áp 90%/0,95. Phí ship theo hợp đồng nguồn đã xác minh.

Page mới kế thừa mốc báo cáo đã duyệt của nhân sự. Kết nối chưa được duyệt cutover ghi đơn vào CRM với binding reporting_enabled=false; không thay lịch sử Thống kê/Ads. Component bảng và nguồn CPQC giữ nguyên.

## Vận hành và giới hạn

Migration bổ sung 0031/0032; import registry là thao tác triển khai có audit. Chỉ bật dynamic_webhook_connections sau QA và backup. Không bật pull. API trạng thái nội bộ không đưa ra tunnel, không trả khóa/payload khách.

Nghiệm thu kỹ thuật không thay nghiệm thu POST thật. Mapping thiếu trường hoặc source chưa xác minh phải ghi rõ; không sửa ép dữ liệu để chứng minh thành công. Gateway hiện vẫn có hạn mức local: chưa tuyên bố chịu tải production hoặc đảm bảo Webcake giao lại.

## Bổ sung mapping đã xác minh 05/11

Người dùng duyệt thêm product/currency vào form mẫu và thay hai trường thử bằng lựa chọn mặc định ẩn. Payload thật #012/#013 xác minh được hai giá trị cùng giá/ship nguồn. Cấu hình API dùng chung ánh xạ hai field ID; không suy sản phẩm từ tên trang hoặc lấy mặc định của page cũ. Khi bootstrap được làm mới, cấu hình page đã xác minh trong registry cùng chủ có ưu tiên hơn file bootstrap cũ, gồm timezone và mốc báo cáo. Không tự sửa các đơn đã ghi sổ.

## Mapping dùng chung — yêu cầu mới được duyệt 05/11

Quyết định mới thay yêu cầu thêm product/currency cho từng page: cấu hình API chung gửi `fields → fields`, giữ `variations → variations`. Cột trái trong Webcake là trường nguồn, cột phải là tên gửi tới CRM. POST thật #020/#021 chứng minh hai cấu trúc form gửi toàn bộ lựa chọn qua fields. Không suy lựa chọn từ nội dung trang hoặc API danh sách đơn.

Chuẩn hóa có phiên bản, giới hạn 8 KB/150 phần tử/độ sâu 5 cho fields. Payload gốc và kết quả chuẩn hóa riêng; bằng chứng mỗi nội dung giao khác được giữ trong DB, không ghi PII vào log. Migration 0033 bổ sung normalized và delivery evidence. Tên radio_input_2 không quyết định loại dữ liệu: #020 là combo; #021 là size.

Ưu tiên combo rõ ràng, tách ship, giữ giá cấu trúc và chênh lệch. LINHTX được duyệt fallback VND khi thiếu/placeholder; tiền tệ nguồn khác hoặc mâu thuẫn giữ chờ. Giữ hợp đồng giá cấu trúc cũ chỉ khi ship xác nhận bằng 0; ship dương chưa có hợp đồng ý nghĩa tổng thì không tự trừ. Không áp 90%/0,95, không nhân giá combo theo số sản phẩm.

Alias sản phẩm cụ thể được xác nhận dùng chung theo kết nối, không theo page. Tên chung hoặc thiếu sản phẩm giữ chờ; không coi mọi “váy” là cùng sản phẩm. CEO/Kế toán quản lý mapping bằng version/lý do; Leader chỉ xử lý đơn trong Team. Giá xác nhận thủ công cho đơn chờ cũng có version, lý do và payload hash; không bỏ qua blacklist/sản phẩm/quyền.

Accepted receipt không được xử lý lại để tự đổi tiền. Bổ sung trường trước đây thiếu chỉ cho pending chưa quyết định, lưu hash trước/sau; nội dung mâu thuẫn giữ kiểm tra. Tổng vẫn tính từ ledger hiện có. Kết quả nghiệm thu và giới hạn: [QA mapping dùng chung](../archive/testing/webcake-generic-mapping-qa-20261105.md).


## Doanh số Webcake VND — cập nhật được duyệt 06/11/2026

Theo yêu cầu trực tiếp, Thống kê quy đổi tiền hàng PHP bằng cấu hình FX hiện có của báo cáo combo: 404,1 VND/PHP, tỷ giá tạm tham chiếu ngày 31/10/2026; không phải tỷ giá thị trường cập nhật trực tiếp. Đơn nguồn giữ nguyên PHP và ship riêng. Không áp 90%/0,95, không sửa ledger hoặc quyết định đơn cũ. Tiền tệ chưa hỗ trợ giữ doanh số chưa đủ. API trả sales_fx; phiên bản báo cáo bao gồm quy tắc quy đổi để bảng đang mở tự đọc lại. CPQC và bố cục bảng không đổi.


## Combo sách EDU không bắt tên từng cuốn — duyệt 06/11/2026

Yêu cầu trực tiếp mới cho phép một lựa chọn combo sách rõ tiền hàng PHP và ship (kể cả miễn ship) được ghi nhận mà không cần tên từng cuốn. Quy tắc `edu-priced-selection-v2` giữ nguyên nhãn lựa chọn, đánh dấu `product_unidentified`; không tạo danh tính sách giả. Nhiều lựa chọn, giá mơ hồ hoặc tiền tệ mâu thuẫn vẫn giữ chờ. Quy định này thay điều kiện bắt tên sản phẩm đối với đúng trường hợp EDU trên; không mở rộng mặc định cho Team khác.

Blacklist và quyền vẫn kiểm tra trước ghi nhận. Khi chưa biết danh tính sách, đơn khác cùng SĐT chuẩn hóa/ngày trong tổ chức được giữ nghi trùng để xét, không tự coi các nhãn combo là sản phẩm khác. Đơn có tên sách cũng kiểm tra xung đột với combo chưa định danh. Khóa customer/day bảo vệ xử lý đồng thời; gửi lại vẫn dùng định danh page/mã đơn và không tạo khoản tiền thứ hai. Không thay quyết định đơn đã accepted.

Đơn chờ xử lý lại qua Review API `retry` với version và lý do, rồi worker áp dụng đầy đủ quy tắc. Kết quả kiểm thử và triển khai: [QA combo EDU](../archive/testing/webcake-edu-combo-20261106.md).


## Cấp cấu hình trong CRM — duyệt local 06/11/2026

Theo yêu cầu trực tiếp bổ sung chỗ cấp cấu hình API riêng từng nhân sự EDU: CEO/Leader cấp trong Team của context hiện hành; Ads chỉ đọc cấu hình của chính mình. Kế toán không cấp/đọc khóa bằng quyền quản lý mapping. Team có profile books_php_v1 mới đủ điều kiện. Không cấp CRM grant ngầm. MRERP cung cấp boolean webcake_eligible (có tài khoản đang hoạt động), bên cạnh giới hạn employment hiện có; worker kiểm lại cho kết nối mới trước công bố.

Khóa ngẫu nhiên 48 byte thuộc Employee UUID, dùng lại cho mọi page, hash trong DB; bản sao để nhân sự lấy lại cấu hình nằm riêng tại config-private/webcake-connection-keys ngoài Git. Chỉ backend mount ghi/đọc; worker không mount khóa này. Ghi file atomic, quyền file riêng, không log/đưa khóa vào audit hoặc GET. POST đọc cấu hình kiểm phiên/CSRF/scope và audit, response no-store. Không tự đổi khóa LINHTX đã có; không chuyển chủ page hoặc thay số liệu cũ.

Mốc doanh số do người cấp chọn từ hôm nay; từ chối nếu đè ngày đã có doanh số/số đơn Sheet. Kết nối đã có giữ mốc cũ. Đây là bảo vệ chuyển nguồn theo nhân sự, không reset Team. Chưa có thao tác rotate/revoke mới trong giao diện này; lỗi mất file không tự cấp khóa thay thế. URL HTTPS hiện hành là cấu hình vận hành, không lấy Host từ request. Production/tunnel cố định và nghiệm thu tài khoản Webcake thứ hai giữ phạm vi riêng.


## Thử khóa chung EDU theo trường Ads — duyệt 06/11/2026

Người dùng yêu cầu thêm mã Ads vào ladi giả và thử một cấu hình chung cho LINHTX/DIEPEDU; đã xác nhận bật khóa thử chung tại bước cấp quyền. Phạm vi là local và đúng hai page giả được chỉ định, không phải triển khai toàn Team/production. Khóa thử mới không mở rộng quyền khóa cá nhân cũ.

Thử nghiệm đọc chính xác fields.radio.ads, trim/uppercase rồi đối chiếu danh sách mã → connection/Employee UUID đã xác minh cùng tổ chức/Team. Không quét tên khách, không suy từ Webcake group/display name, không mặc định cho chủ khóa. Key xác thực producer scope; Ads là khai báo attribution, không chứng minh danh tính tài khoản Webcake.

Giữ registry page thuộc kết nối nhân sự hiện có, khóa nghiệp vụ org/page/order và worker kiểm eligibility. Page khác chủ, mã thiếu/không rõ, người bị tắt/ngoài Team hoặc ngoài hai page thử giữ delivery unresolved trước ACK. Không chuyển chủ hoặc sửa lịch sử. Chế độ shared_ads_pilots chỉ bật với CRM_ENV development/test. Quyết định dùng chung rộng hơn, enrollment và quản trị khóa Team giữ cho đợt sau.

### Cập nhật phạm vi nghiệm thu — 07/11/2026

Người dùng xác nhận có thể bắt đầu doanh số từ 0, ưu tiên chứng minh luồng mới. Không cần nhập nền lịch sử để nghiệm thu đợt này; giữ nguyên dữ liệu đã có, không reset và không tác động Sheet/Apps Script. Bảo vệ overlap vẫn giữ nguyên. Page giả mới đã tự đăng ký qua webhook và lên Thống kê đúng DIEPEDU; xem báo cáo kiểm thử liên kết ở trên.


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
# Mở Team EDU trên VPS — xác nhận trực tiếp 10/11/2026

Người dùng xác nhận “Mở cho Team EDU” khi triển khai màn hình quản lý Webcake lên VPS. Thêm chế độ `mode=team` vào file page-access; mặc định thiếu mode vẫn giữ allowlist page. Team UUID lấy từ cấu hình hiện có, không hard-code trong authorization. Chế độ Team vẫn cần API key hợp lệ, Page UUID, mã Ads nhận diện duy nhất trong Team và kiểm employment ERP trước công bố. Team khác, mã thiếu/không rõ, đổi chủ page và khóa sai bị từ chối/giữ chờ như trước.

Chỉ bật các kết nối EDU có nhân sự hợp lệ; giữ lịch sử, ledger, mốc chuyển nguồn của kết nối cũ và backlog đã được giữ riêng. Nhân sự mới dùng ngày bắt đầu được cấu hình khi mở rộng. Không tự gửi form/đơn thử thật, không chuyển các page đang gửi local bằng cách sửa Webcake hàng loạt. Người dùng gắn API VPS trên từng page mới. Endpoint quản lý vẫn dùng phiên ERP và write scope riêng cho secret.

## Đổi tên và xóa cấu hình API — duyệt 10/11/2026

Người dùng yêu cầu nút bút để đổi tên hoặc xóa cấu hình. CEO/Leader trong write scope được sửa; quyền đọc rộng không cấp quyền sửa. Tên là nhãn tại CRM, không đổi tên bên Webcake, khóa, URL hoặc chủ page. Xóa dùng tombstone riêng cho credential personal/team trên policy của connection: ẩn lựa chọn và chặn lần nhận mới bằng credential đó; không xóa khóa vật lý, connection/page, inbox, ledger hoặc doanh số. API cá nhân và API Team trên cùng anchor được thu hồi độc lập. Delivery đã nhận trước đó tiếp tục xử lý theo policy hiện hành; request đang xác thực được kiểm lại dưới khóa trước lưu receipt. UI yêu cầu xác nhận việc ngừng nhận đơn mới. Không tự xóa cấu hình nào khi triển khai tính năng.

Metadata `api_configurations` không chứa secret, có version chống ghi đè và audit. Enrollment nhân sự mới không kế thừa metadata quản trị từ anchor. Không migration hoặc tự khôi phục credential đã xóa qua endpoint cấp/lấy cấu hình cũ. Khôi phục bằng thao tác vận hành có audit nếu cần; không rollback bằng DB cũ đè đơn mới.

## Thêm cấu hình và bằng chứng API theo page — duyệt 10/11/2026

Người dùng yêu cầu thêm cấu hình cá nhân/Team và hiển thị API mỗi page gửi qua để chuyển khỏi khóa cũ, giữ đơn/doanh số. Tách credential mới khỏi ownership connection bằng bảng riêng: UUID, scope, anchor, tên, hash khóa, version, tombstone và khóa idempotency; secret nằm file private ngoài Git/image. Giữ nguyên credential cũ và ID legacy. Tạo khóa mới không xoay khóa, chuyển page hoặc thay mốc báo cáo cũ. Chỉ CEO/Leader trong write scope; Team phải đã có cấu hình nhận nguồn trên server. Nhân sự chưa có ownership được khởi tạo theo guard chuyển nguồn hiện hành, không ghi đè nền Sheet.

Bảng bằng chứng chỉ ghi ID cấu hình đã xác thực và thời điểm receipt được lưu thành công, không lấy từ payload và không chứa secret. Ghi theo page/cấu hình, kể cả gửi lại trùng đơn; không cộng lại tiền. “API lần gửi gần nhất” chỉ là quan sát tại thời điểm ghi, không khẳng định cấu hình Webcake đang mở còn giống. Lịch sử không có ID credential rõ ràng giữ Chưa xác minh; không backfill suy đoán theo người sở hữu. UI có lọc page theo API lần gần nhất và hiển thị thời điểm; trang cấu hình đếm page lần gần nhất dùng API đó trong scope, cảnh báo trước xóa kèm số page chưa xác minh. Chưa xác minh không có nghĩa không dùng API. Không phát đơn thật để điền bằng chứng.



## Team là đơn vị kết nối — duyệt 10/11/2026

**Accepted theo yêu cầu trực tiếp:** một API chung mỗi Team; danh sách lấy từ ERP, loại Team Backoffice bằng UUID cấu hình. API cá nhân cũ tiếp tục nhận, không xóa/rotate hay sửa ledger. Page mới tự ghi nhận theo Team từ credential, không lấy Team từ payload. Nhân sự chỉ dùng phân bổ doanh số. Page chưa có mã Ads/nhân sự được giữ ở Team với trạng thái Chưa phân bổ; receipt chờ, không gán cho chủ khóa. Leader/CEO có thể phân bổ page chưa có ledger, sau đó worker xử lý receipt cũ chống trùng. Page đã có số liệu không đổi chủ trong luồng này. Ghi nhận đơn dùng ledger/publication hiện có, không tạo bộ cộng tiền thứ hai hoặc thay nguồn lịch sử Sheet. UI cấu hình chọn Team thay Nhân sự; một nút dùng lại/cấp cấu hình Team, khóa cũ vẫn hiển thị để chuyển dần.

## Nhận diện Ads form thật — duyệt 11/11/2026

Đọc trường `fields.radio.radio_input_3`, giữ tương thích `fields.radio.ads`. Trim/uppercase; nếu cả hai khác nhau, giữ kiểm tra. Không suy người từ tên page/khách. Tự gắn page chưa phân bổ chỉ khi mã được xác định duy nhất trong Team, nhân sự còn hợp lệ, các đơn chờ không mâu thuẫn và page chưa có ledger. Khôi phục đơn pending hiện có, không tạo lần giao giả, không đổi payload hay đơn đã công bố. Worker dùng cùng chống trùng, chuẩn hóa giá và publication hiện hành.

Người dùng duyệt dọn dữ liệu TEST/QA ở cả local và VPS sau backup, dựa trên manifest ID và bằng chứng đợt thử. Giữ mọi đơn thật, Sheet, CPQC, Employee UUID và credential Team đang dùng. Không xóa theo tên gần giống hoặc xóa dữ liệu nguồn bên Webcake.
