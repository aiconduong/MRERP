# CPQC từ campaign — local

Theo [ADR-0036](../decisions/0036-campaign-cpqc-report.md). Nguồn **CPQC Facebook + Đơn Sheet** tại Thống kê giữ nguyên bảng Ads. Chọn một Team và một tháng; CPQC dùng snapshot Facebook, số đơn/doanh số dùng Sheet đã công bố. Nguồn **Sheet đã xác nhận** vẫn giữ để đối chiếu.

## Tổng kỳ

Từng chỉ số cộng phần số liệu hiện có, kể cả chỉ một ngày trong tháng. Ngày chưa có dữ liệu giữ “—”; chỉ nguồn đã lấy đầy đủ hoặc nhập xác nhận không phát sinh mới cho 0. Thanh trên bảng ghi số ngày có dữ liệu, không đồng nghĩa đủ mọi nhân sự/tài khoản. Tổng kỳ cố định, không phụ thuộc cửa sổ ngày/phân trang. %CPQC chỉ hiện khi tập nhân sự/ngày có CPQC và doanh số trùng nhau và CPQC không thiếu nguồn.

## Xác nhận quy tắc

CEO mở **Quy tắc CPQC**, chọn các tài khoản đã cấp cho Team, nhập tỷ giá VND cho từng tiền tệ và kỳ. VND dùng 1. USD không có tỷ giá mặc định. Chọn tất cả campaign đã nhận diện hoặc danh sách `account_id/campaign_id` đối chiếu với Sheet. Danh sách phải có trong snapshot của kỳ. Ghi căn cứ trang/ô Sheet, điều kiện lọc và người xác nhận.

Phép tính hiện thực: tổng từng dòng campaign/ngày hợp lệ × tỷ giá, giữ Decimal và chỉ làm tròn hiển thị. Không tự áp thuế/phí/hệ số, không suy quy tắc sản phẩm hay VIT/TEST từ tên. Nếu Sheet dùng thêm các bước đó, chưa được xác nhận tương đương và phải bổ sung quy tắc qua quyết định tiếp theo.

Xác nhận “đủ toàn bộ nguồn Facebook” chỉ khi đã kiểm kê tài khoản thực tế. Thiếu một nguồn hoặc campaign chưa nhận diện có chi phí làm báo cáo chưa đầy đủ. Một tài khoản có tiền không chứng minh toàn Team đã đủ.

Xem trước hiện tổng Sheet, tổng nguồn hiện hành, sau áp dụng và chênh từng người. Xác nhận tạo phiên bản quy tắc bất biến. Nguồn/Sheet/quy tắc thay đổi sau preview trả conflict, phải xem trước lại. Commit lặp không tạo phiên bản khác. CEO xem danh sách chính sách đã công bố qua API; bản cũ giữ nguyên.

Bấm số CPQC ngày để xem campaign, tiền nguồn, tỷ giá, tiền quy đổi, snapshot và thời điểm lấy. CEO/Leader xem trong Team được cấp; Ads chỉ mở trace của mình; Kế toán đọc tổng hợp nhưng không thêm quyền đọc campaign raw. Các số tổng hợp giữ quyền của báo cáo Sheet hiện hành.

## Nhất quán và vận hành

Không gọi Meta khi tải Thống kê; chỉ đọc snapshot đã công bố. Reset thành công thay coverage, báo cáo tính lại từ snapshot mới; không cộng lịch sử. Lỗi reset giữ nguồn thành công cũ. Đọc báo cáo Facebook+Sheet và công bố quy tắc dùng khóa xuất bản CRM, cùng thứ tự với publish Sheet/campaign, tránh tổng pha trộn giữa các phiên bản. Dữ liệu tham chiếu ERP lấy qua bridge; không đọc DB ERP.

Migration 0009 chỉ thêm CpqcPolicy. Backup CRM trước migrate. Không có dữ liệu business/credential trong migration. Dịch vụ reader, token và chốt mạng giữ ADR-0035. Nếu phép tính chưa được xác nhận, tiếp tục dùng nguồn Sheet; không ghi lùi CPQC vào AdCost hay SheetDay.

## EDU cần chốt trước nghiệm thu số tiền

Local hiện chỉ cấp MR - EDU 101, dữ liệu nguồn 07–13/10. Sheet cache 01–11/10 được ghi là chưa được Kế toán nghiệm thu độc lập. Chưa xác nhận tỷ giá áp dụng toàn kỳ, danh sách nguồn EDU đầy đủ và điều kiện loại campaign/sản phẩm. Không tự phát hành chính sách live từ tỷ giá 26.250 chỉ thấy trên một ví dụ. Cần đối chiếu một ngày chung, từng người, từng nguồn và cùng thời điểm trước khi kết luận khớp Sheet.

## Cập nhật xác nhận 14/10/2026

Người dùng đã xác nhận tháng 10 dùng 26.250 VND/USD cho EDU và tính tất cả campaign nhận diện đúng nhân sự, kể cả TEST/sai tên sản phẩm. Đã công bố policy local cho tài khoản hiện được cấp, giữ inventory_complete=false. Không tự cấp thêm tài khoản. Phần còn thiếu là kiểm kê đủ nguồn EDU và đối chiếu Sheet cùng kỳ/phạm vi; các nhận định chờ tỷ giá/điều kiện ở phần trước đã được giải quyết bằng xác nhận này.


Cập nhật giao diện 14/10/2026: bộ chọn nguồn Thống kê chỉ còn “Sheet đã xác nhận” và “CPQC Facebook + Đơn Sheet”. Mở báo cáo không chỉ định nguồn hoặc link cũ nguồn CRM chuyển sang Sheet; nguồn Facebook được giữ nếu đã chọn. Bỏ lựa chọn CRM khỏi giao diện theo yêu cầu người dùng, không xóa dữ liệu nghiệp vụ hoặc thay mặc định API CRM.


Cập nhật Reset trong Thống kê: nguồn Facebook+Sheet có nút “Reset · Lấy lại Facebook” cho CEO/Leader/Ads theo quyền nguồn hiện hành. Mở nút chọn một tài khoản được cấp, lấy từ đầu kỳ báo cáo đến ngày kết thúc hoặc hôm nay theo múi giờ nguồn (nếu kỳ có ngày tương lai). Dùng các endpoint reset/publish hiện có; publish thành công tải lại bảng. Kế toán không có quyền reset campaign. Không tự cấp tài khoản khác.

Nếu phạm vi nguồn chưa đầy đủ và tổng một người/ngày bằng 0, giữ giá trị thiếu “—”; khoản dương đã quan sát vẫn cộng vào tổng kỳ với cảnh báo thiếu phạm vi. Chỉ khẳng định 0 khi đủ nguồn được xác nhận.


Cập nhật phạm vi 14/10/2026 theo xác nhận mới: EDU quét toàn bộ 126 tài khoản token được phép đọc, không giới hạn theo tên account; nhận diện sáu mã nhân sự bằng campaign. Cấp nguồn và cấu hình tỷ giá vẫn chỉ CEO. Giới hạn cấu hình được nâng từ 100 lên 1000 tài khoản, tương ứng giới hạn kiểm kê connector; không đổi quyền Meta.

Panel “Cập nhật Facebook” mặc định đóng, có nút Đóng/Escape và nằm gọn cạnh bộ chọn nguồn. Nút “Lấy lại toàn bộ chi phí” cập nhật tất cả nguồn được cấp (tuần tự, dừng đợt nếu nguồn giới hạn tốc độ hoặc credential thay đổi), báo tiến độ và từng lỗi, giữ ngày/múi giờ nguồn. Thu gọn không dừng cập nhật; phải giữ trang mở đến khi hoàn tất. Rời trang dừng gửi nguồn tiếp theo; tác vụ đã gửi vẫn do worker xử lý, có thể mở Campaign hoặc lấy lại kỳ để tiếp tục. Tổng hiện tại cộng snapshot đã công bố, nguồn lỗi giữ số cũ; không tuyên bố hoàn tất khi còn lỗi hoặc chưa được đối chiếu.


## Bổ sung 14/10/2026 — tiếp tục nguồn thiếu, chặn tổng thiếu

Theo yêu cầu mới, CPQC một ngày chỉ được công bố khi có snapshot hoàn tất của tất cả tài khoản trong policy và danh sách được cấp khớp policy. Ngày thiếu dù có chi phí dương vẫn null, không cộng vào tổng kỳ. Tổng của ngày đủ nguồn vẫn hiển thị dù chỉ có một ngày; coverage tiếp tục chỉ rõ chưa đủ cả tháng. Không đánh đồng đủ tài khoản với đã đối chiếu đúng nghiệp vụ Sheet.

GET `/api/v1/crm/campaigns/reset-progress/?team=&from=&to=` trả tài khoản trong scope, tác vụ mới nhất đúng kỳ/revision và retry_at. Quyền và field redaction giống nguồn campaign; Ads chỉ thấy tác vụ của mình. Tiến độ dùng CampaignReset lưu bền; mở lại trang và bấm tiếp tục chỉ thử nguồn chưa hoàn tất. POST reset/publish từ chối trong thời gian nghỉ nguồn, trả code=rate_limit và retry_at. Thời gian nghỉ được lưu trong CRM, theo Retry-After nguồn hoặc backoff 120–1800 giây; tôn trọng thời gian nguồn yêu cầu nếu dài hơn. Không cache/bỏ kiểm tra quyền token.

Giao diện chạy tuần tự, nghỉ năm giây giữa các nguồn, tự chờ quota; có Tạm dừng, panel đóng/mở độc lập. Rời trang dừng gửi tác vụ mới; tác vụ đã gửi vẫn chạy, kết quả ready giữ tối đa 24 giờ và chỉ được công bố sau kiểm tra phiên ERP/quyền/revision mới. Thu thập vẫn giới hạn 10 phút mỗi tác vụ. Không tuyên bố chạy nền khi trình duyệt đã đóng. Migration 0010 chỉ thêm retry_at, cần backup trước cập nhật local.


## Tối ưu đọc và cập nhật bảng — 14/10/2026

Theo yêu cầu người dùng, giữ nguyên phép tính và bố cục; không biến thiếu nguồn thành 0. Reader yêu cầu tối đa 500 dòng/trang thay vì 100, fields vẫn cố định. Meta có thể trả ít hơn; luôn theo cursor đến hết, không coi kích thước trang là dấu hiệu hoàn tất. Không bỏ kiểm tra quyền/revision, không cache credential hoặc kết quả kiểm quyền. Mục đích giảm số lần phân trang, không hứa thời gian Meta hoặc miễn hạn mức.

Trang Thống kê Facebook theo dõi tiến độ đã lưu trong CRM mỗi 5 giây khi tab đang hiện, kể cả panel đóng. Đây chỉ là GET local, không tự gọi Meta/khởi tạo Reset. Khi tất cả nguồn của kỳ chuyển hoàn tất, tự tải báo cáo mới; không cần F5. Cùng bộ lọc/phiên thì giữ bảng cũ trong lúc tải lại với nhãn cập nhật, đổi bộ lọc hoặc context thì xóa bảng cũ. Lỗi quyền vẫn chặn hiển thị. Không đưa tổng thiếu lên bảng, không thay đơn/doanh số đã được Kế toán xác nhận.

Tối ưu thêm truy vấn tổng CPQC: không join toàn bộ CampaignReset cho từng dòng campaign/ngày; coverage không tải payload/resolved. Luồng tổng bỏ dòng chi phí 0 và không dựng trace; luồng xem chi tiết vẫn giữ trace. Kiểm thử so sánh hai luồng phải khớp tiền/coverage, gồm dòng chưa nhận diện có chi phí. Đo một lần cùng kỳ EDU trên local: hàm converted trước 20,218 giây, sau 0,196 giây; không phải benchmark API end-to-end hay tốc độ Meta.

## Thay luồng lấy từ Thống kê — 15/10/2026

Theo [ADR-0037](../decisions/0037-insights-only-backend-collection.md), nút Cập nhật Facebook trong panel đóng mặc định tạo đợt Insights tại backend. Có thể đóng trình duyệt: worker/Beat tiếp tục lấy nguồn; mở lại app để kiểm quyền và công bố khi đủ nguồn. Panel có tiến độ lấy/công bố, tạm dừng, tiếp tục và kết thúc đợt. Không thêm thanh tiến độ ngoài panel, không đổi bảng. Luồng cũ yêu cầu giữ trang mở ở các mục trước được thay cho Thống kê; view Campaign giữ reset riêng.

Cần backend/worker/Beat/Redis/database cùng chạy. Beat chỉ phục hồi đợt đã yêu cầu, chưa lập lịch lấy hàng đêm. Sau restart, tài khoản đã ready không lấy lại; tài khoản gián đoạn chờ hết lease rồi thử từ đầu. Giới hạn 7 ngày/đợt; token lỗi không retry vô hạn. Thay revision cần kết thúc đợt cũ, xác minh lại nguồn và tạo đợt mới. Luôn giữ snapshot công bố cũ nếu lỗi. Không có SLA hoàn tất Meta.

Migration 0011 chỉ bổ sung bảng collection/item và cờ insights_only; backup CRM trước migrate, dừng worker/Beat khi chuyển. Rollback dừng dispatcher mới và giữ schema, không phục hồi quyền token vào CRM. Không reset dữ liệu debug/pilot hoặc tự chạy Meta trong QA.


### Cập nhật local 15/10/2026: tổng tạm tính và phạm vi nguồn

Theo yêu cầu người dùng, CPQC dương từ snapshot đã công bố được hiển thị ngay cả khi còn tài khoản thiếu. `cost_complete=false` vẫn giữ; không coi đây là tổng đầy đủ, không chốt tỷ lệ hoặc xếp hạng. Nếu chưa có nguồn hoặc tổng bằng 0 nhưng chưa đủ nguồn, vẫn hiển thị thiếu dữ liệu. Không đổi công thức, tỷ giá hay bản Sheet.

Panel “Kết nối & tiến độ Facebook” mặc định đóng, đóng bằng nút hoặc Escape. Số tài khoản có dữ liệu lấy từ CampaignCoverage đã công bố, độc lập với đợt collection hiện tại và phiên bản token. Xem chi tiết số ngày đã lấy/ngày cần lấy theo từng tài khoản; có dữ liệu một phần không đồng nghĩa đủ kỳ. Endpoint vẫn lọc phạm vi trước khi đếm.

## Thống kê gọn và sản phẩm — 16/10/2026

Sheet đã xác nhận vẫn là mặc định. Mở Dữ liệu để nhập Sheet, xem kết nối/tiến độ Facebook hoặc quy tắc CPQC theo quyền; đóng panel không dừng tác vụ backend. Bộ lọc → Xem theo → Sản phẩm hiển thị chi phí theo sản phẩm/ngày từ snapshot Facebook. Sheet chưa có chiều sản phẩm thì giữ bảng nhân sự. Thiếu nguồn vẫn ghi rõ, không biến thành 0.

Đợt này không migration, không đổi worker/beat/reader, không gọi Meta để mở bộ lọc. Local cập nhật riêng frontend/API bằng image overlay chỉ chứa các file báo cáo, trên image trước cập nhật; giữ tag `before-report-products-20261016` để quay lại mã cũ, giữ database. Dữ liệu Sheet đã được băm trước/sau; bản backup CRM nằm private trong tmp/report-products-build, không đưa Git.

Điều chỉnh theo ảnh Sheet 16/10: Xem theo Sản phẩm hiện bảng dòng Ngày/ITEM/Nhân sự/Ghi chú/CPQC/Tỷ giá, thay bảng ngày nằm ngang ở mô tả trước. Nguồn Sheet chưa có ITEM sẽ báo thiếu chi tiết, có nút về nhân sự hoặc chuyển tường minh sang chi tiết Facebook; không tự đổi nguồn. Không sửa dữ liệu Sheet.
# Kế hoạch mockup lấy dữ liệu chủ động — 23/10/2026

Trạng thái: **Đề xuất, chưa sửa giao diện/chưa bật lịch đêm**. Dùng panel Dữ liệu hiện có, mặc định đóng; giữ màu, kiểu chữ và bố cục MRECRM. Leader chỉ thao tác Team quản lý; token tiếp tục chỉ danh tính được chỉ định cấu hình.

- Hàng chính: Team, kỳ, một nút **Lấy dữ liệu**. Đang có đợt thì chuyển **Tiếp tục phần thiếu**, không tạo đợt trùng hoặc lấy lại checkpoint thành công.
- Tách hai dòng ngắn: **Đã lấy X/126 · Còn thiếu Y** và **Đã cập nhật vào báo cáo Z/126**. Meta giới hạn hiện giờ thử lại; không báo hoàn tất khi mới lấy xong hoặc còn thiếu.
- Lịch ban đêm: người dùng đã chốt 02:00 Asia/Ho_Chi_Minh, lấy ngày hôm trước và bù kỳ thiếu; mới duyệt kế hoạch, chưa bật lịch. Tự cập nhật lại ngày gần nhất để phản ánh attribution trễ là lựa chọn cần xác nhận riêng, không tự ghi đè kỳ cũ.
- Mockup cần các trạng thái: chưa chạy, đang lấy, chờ Meta, cần xử lý token/quyền, sẵn sàng công bố, đã cập nhật; nút đóng panel và xem chi tiết lỗi không làm dừng worker. Desktop một hàng thao tác, mobile xếp dọc.
- Chưa triển khai tự công bố không người dùng: ADR-0037 hiện bắt buộc kiểm lại phiên ERP khi công bố. Cần duyệt cơ chế tác vụ hệ thống, scope Team, thu hồi quyền và audit trước khi bật lịch đêm hoàn toàn tự động; không lưu cookie Leader. VPS/host phải chạy backend, worker và Beat qua đêm.
- Nghiệm thu mockup: một thao tác bắt đầu, thấy ngay số đã lấy/còn thiếu, phân biệt lấy và công bố; nghiệm thu backend sau đó gồm không chạy trùng manual/nightly, tiếp tục sau restart, không ghi đè snapshot khi lỗi và quyền Team tại server.


## Kiểm chứng điều tiết local 23/10/2026

- 48 tests campaign/collection và 12 tests boundary/pacer đạt. Bao gồm rotation, cooldown toàn nguồn, lỗi fatal, ba lần lỗi mạng, checkpoint, revision và công bố atomic.
- Đã cập nhật riêng image CRM backend/worker và reader; không migration, không thay UI hoặc công thức. Giữ image before-pacing-20261023 để rollback.
- 80 checkpoint ready giữ nguyên; hash danh sách coverage account/ngày/reset của 01–15/10 trước/sau giống nhau.
- Lần thật 11:47:40 đã chuyển từ EDU59 sang EDU58, nhưng Meta vẫn trả rate_limit. Chưa đạt nghiệm thu đủ 126; không công bố thiếu.
- Docs checker đạt. Diff check phạm vi thay đổi đạt; toàn repo còn blank line EOF tại docs/architecture/phase-3-authorization-matrix.md ngoài phạm vi này.

## Cập nhật xử lý mã nguồn và tiến độ — 26/10/2026

- Thống kê có **Tạm dừng / Tiếp tục** ngay cạnh tiến độ. Tạm dừng giữ checkpoint; request đang gửi có thể hoàn thành trước khi worker dừng bước tiếp theo. CEO xem/pause/resume toàn công ty; Leader trong Team mình theo bổ sung được duyệt 26/10/2026.
- Ads gặp đợt do người khác tạo có thể nhờ CEO/Leader tạm dừng. Công bố và kết thúc đợt vẫn cần người tạo. Không tạo thêm đợt, không xóa checkpoint để vượt cooldown.
- Đổi mã nhân sự ERP không buộc đổi tên các campaign cũ: hệ thống giữ liên kết mã nguồn lịch sử với cùng UUID/Team nếu không mơ hồ.
- Khi sửa attribution cũ: sao lưu CRM, lấy reference hiện tại qua boundary ERP, chạy preview `restore_missing`, kiểm tra UUID/kỳ, rồi apply. Snapshot gốc và audit được giữ. Kiểm tra lần hai phải không còn dòng cần sửa; đối chiếu tổng tiền nguồn và thời điểm lấy không đổi. Không đọc chéo database sản phẩm.
- **API trực tiếp** chỉ cập nhật chi phí Facebook. Doanh số/số đơn vẫn cần Sheet đã nhập. Thời điểm công bố không phải thời điểm Facebook được lấy; một đợt kéo dài không biến snapshot cũ thành dữ liệu mới.

# Cấu hình lịch tự động — ADR-0055

Mở **Thống kê → API trực tiếp → chọn Team → Dữ liệu → Lịch lấy dữ liệu tự động**. Chọn Bật lịch, giờ Việt Nam và Lưu lịch. Mặc định 02:00; CEO mọi Team, Leader Team mình. Lịch chưa tồn tại mặc định tắt. Thời gian kế tiếp được lưu trong CRM, không cấu hình bằng RRULE hay sửa code cho từng Team.

CRM Beat kiểm lịch mỗi phút; backend, worker, beat, database, reader và ERP phải hoạt động. Docker tắt thì không chạy; khi lên lại chỉ lấy bù một đợt gần nhất. Đợt đang mở được giữ; paused/blocked cần Tiếp tục. Tắt lịch tạm dừng đợt theo lịch đang lấy và không tự công bố. Đơn/doanh số Sheet vẫn theo import.

Kênh quyền chạy nền local: `config-private/crm-automation/client` mount read-only tại CRM backend/worker (config.json, private.pem); `server/public.json` mount read-only ở ERP. Không đưa vào Git, không tái dùng khóa ranking. Worker có mạng crm-bridge để gọi endpoint cố định ở ERP. Lỗi key/quyền/kết nối giữ báo cáo cũ; bật lịch thất bại trả lỗi rõ. Khi cần rollback, tắt lịch và dùng image trước schedule, giữ bảng/migration để bảo toàn lịch sử.


## Interval local — ADR-0059
Thống kê → API trực tiếp → Team → Dữ liệu → Chu kỳ Mỗi 30 phút → Bật lịch → Lưu. Khi bật chạy ngay; giữ Hằng ngày cho lịch cũ. Máy và Docker phải hoạt động. Các container dependency dùng unless-stopped; container bị người dùng stop không tự bật lại. Thiếu token/quyền hoặc paused cần xử lý, không tự resume. Đổi tháng cần CPQC policy/tỷ giá đã xác nhận cho kỳ mới; lấy được raw Facebook không đồng nghĩa đã đủ căn cứ tính CPQC. Backup 02/11 nằm backups/interval-schedule-20261102/crm.dump; rollback dùng tag before-interval-20261102, giữ migration 0019.

## Bỏ chờ cố định sau tài khoản thành công — 02/11/2026
Worker chuyển sang tài khoản kế tiếp sau khi nhả lease và commit checkpoint, không còn nghỉ cố định 20 giây hoặc chờ nhịp Beat sau mỗi lần thành công. Beat vẫn khôi phục khi queue/restart bị gián đoạn. Mỗi delivery kiểm tra lại pause, lease, revision và cooldown; không chạy song song cùng collection. Reader giữ nguyên bộ điều tiết toàn nguồn, usage headers và retry-after của Meta, cùng kiểm tra quyền trước/sau. Đây không phải cam kết hoàn tất 126 tài khoản trong 30 phút.
Reader có ngân sách tối đa 128 giây/request, transport 130 giây (không vượt deadline job), để hai bước kiểm quyền/đọc có thể chờ pacing 60 giây. Publication kiểm quyền trước/sau với deadline 150 giây mỗi bước. Hạn mức và cooldown thực tế vẫn được tôn trọng; không dùng restart để xóa cooldown đã lưu.


### Chi tiết CPQC: nguồn và thời điểm (13/11/2026)

`cpqc/trace/` bổ sung `source_status` (`scope=known_employee_accounts`, `published`, `expected`, `last_fetched_at`) và `refresh_unavailable_reason`. Đếm tài khoản đã biết của nhân sự trong phạm vi được xem, đúng ngày và bộ lọc tài khoản; snapshot chung hoặc overlay mới hơn của đúng người. Snapshot complete có số 0 vẫn được tính; lượt chưa công bố/lỗi không cập nhật số nguồn hay giờ lấy. Thời điểm là lần lấy nguồn gần nhất trong các snapshot đang dùng, không phải thời điểm hoàn tất toàn bộ nguồn. Không khẳng định bao phủ toàn Team.

Reload luôn có vị trí trong dialog; chưa được phép thì khóa nút và nêu lý do, không mở rộng quyền. Chi tiết tự đọc lại mỗi 30 giây/khi quay lại cửa sổ, giữ bảng đang có. Thay nhãn Đủ/Chưa đủ nguồn bằng thời điểm và số nguồn nhân sự. Không sửa tiền, công thức, lịch lấy hoặc dữ liệu lịch sử.
