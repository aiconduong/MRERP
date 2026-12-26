# MRECRM local: yêu cầu và phân quyền

## Phạm vi CPQC gọn theo Apps Script — 12/11/2026

Người dùng yêu cầu phần dữ liệu nghiệp vụ lấy cho CPQC gồm ngày, tên tài khoản, tên campaign và chi phí; không thu thập thêm thông tin chuyển đổi trong lượt CPQC. Giữ khóa kỹ thuật và kiểm tra tiền tệ để không đổi phép quy đổi hoặc chống trùng. Dữ liệu chuyển đổi không thu thập được thể hiện là chưa có dữ liệu, không phải 0. Thay đổi không tự đổi danh sách tài khoản, lịch, khoảng ngày hoặc doanh số. Contract: [Facebook campaign](../architecture/facebook-campaigns-contract.md), [ADR-0037](../decisions/0037-insights-only-backend-collection.md).

## Tổng kỳ — cập nhật tiếp 11/11/2026

**Đã chốt:** Tổng kỳ cũng hiện %CPQC cho tổng Team và từng nhân sự: tổng CPQC chia tổng doanh thu hiện ghi nhận × 100. Cùng màu và điều kiện dữ liệu với tổng ngày; không lấy trung bình phần trăm ngày. Xác nhận này thay giới hạn tổng kỳ trong các mục trước; giữ nguyên dữ liệu EDU và điều kiện bảng xếp hạng.

## Tỷ lệ từng ngày — 11/11/2026

**Đã chốt:** từng ngày đủ nguồn CPQC cấu hình và doanh thu dương đã biết đủ giá/ship thì hiển thị CPQC chia doanh thu VND nhân 100. Thiếu dữ liệu, doanh thu 0 hoặc khác phạm vi giữ dấu `—`. Giữ màu hiện có: ≤30% xanh dương, >30–33% cam, >33% đỏ. Không đợi cả tháng đầy đủ mới hiện ô ngày; không đổi điều kiện tổng kỳ/xếp hạng, tiền hoặc dữ liệu EDU. Chi tiết tại [ADR-0060](../decisions/0060-cpqc-report-integrity.md).

## Quảng cáo thay bằng bảng chi phí sản phẩm — 10/11/2026

**Đã chốt theo xác nhận trực tiếp:** mục Quảng cáo trên menu trái (`/crm/ads`)
hiển thị bảng chi phí sản phẩm hiện hành: ngày, ITEM, nhân sự, ghi chú, CPQC và tỷ giá.
Giữ lọc Team/kỳ/nhân sự/tài khoản, ngày/sản phẩm, tổng kỳ và phân trang. Bỏ ba tab con
Chi phí nghiệp vụ, Campaign Facebook, Dữ liệu nguồn Facebook khỏi màn này; không xóa
AdCost, snapshot, lịch hoặc dữ liệu nhập cũ. Đọc bảng không khởi tạo thu thập nguồn.
Nút và cấu hình đồng bộ kế thừa quyền hiện hành; bản công bố mới tự cập nhật bảng.

Lựa chọn Sản phẩm trong Báo cáo chi phí vẫn được giữ cho luồng tổng hợp mới theo Sheet.
Luồng đó triển khai riêng, không thêm lựa chọn Quảng cáo vào ô Xem theo. Sheet và Apps
Script không bị thay đổi. Bản thay màn Quảng cáo không sửa các cách xem Reports.


## Quản lý đơn hàng theo Team — 09/11/2026

Hàng chọn Team luôn hiện trên Quản lý đơn hàng, dùng danh sách Team trong context được server cấp. Mặc định Team hiện tại nếu được phép, nếu không thì Team đầu tiên; người được xem nhiều Team có lựa chọn Tất cả. Query từ Thống kê được giữ nguyên, kể cả lựa chọn Tất cả và nhân sự cụ thể. Đổi Team xóa bộ lọc nhân sự, về trang đầu và đóng chi tiết đơn cũ; ngày và bộ lọc khác được giữ. Xóa lọc không bỏ Team đang chọn. Team áp dụng đồng thời cho Đã ghi nhận, Cần kiểm tra Webcake/Excel và xuất Excel. Không sửa quyền, Team lịch sử của đơn, dữ liệu hoặc công thức doanh số.

## Webcake EDU — cập nhật đã chốt 06/11/2026

EDU dùng cấu hình Team riêng cho form sách PHP, tái sử dụng cấu hình API theo nhân sự trên page mới. Giá combo khách chọn, ship riêng; Freeship là 0, chưa rõ ship để trống. Tựa sách hoặc alias xác minh nhận diện sản phẩm; combo chung thiếu danh tính giữ chờ. Không cấu hình từng page, không đổi lịch sử đã ghi nhận. Doanh số nguyên tệ PHP hiển thị riêng; không trộn vào VND khi chưa chốt quy đổi. Gửi lại không tăng đơn/tiền. Nghiệm thu thật chỉ trên ladi giả, tuyệt đối không đặt đơn trên link chạy ads thật.

**Đã chốt** theo [ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md), implementation/chờ nghiệm thu. CRM tổng hợp và đối soát; dữ liệu vào bằng mẫu XLSX chung, chưa kết nối nguồn thật.

## Nghiệp vụ

- Đơn: mã đơn công ty duy nhất, dòng sản phẩm có mã riêng; Team, người phụ trách tùy chọn, ngày tạo, nguồn, liên hệ khách, trạng thái xử lý/giao/thanh toán riêng, COD phải thu tùy chọn, một vận đơn/đơn. Một file phải chứa đầy đủ các dòng của từng đơn cần thay thế; preview nói rõ thêm/sửa/không đổi.
- Chi phí: mã khoản chi ổn định, ngày, Team, nhân sự tùy chọn, nền tảng/tài khoản, số tiền và ghi chú. Chi phí chung không chia đều hoặc phân bổ cho đơn.
- Đối soát: mã dòng ổn định, kỳ, kho vận, vận đơn, COD báo thu, phí giao/lưu kho/hoàn/khấu trừ khác, thực chuyển và ngày nhận. Có nhiều lần chuyển tiền/vận đơn; chưa khớp hoặc nhiều ứng viên giữ cần kiểm tra. Chỉ CEO/Kế toán xác nhận gắn đơn; sửa đã xác nhận cần lý do và audit.
- Nhập: tải mẫu → xem trước lỗi/khác biệt → xác nhận toàn bộ. Có lỗi thì không ghi một phần; retry không tạo trùng, version cũ trả conflict. Không tự ghép nhân sự bằng tên hoặc gộp đơn bằng điện thoại.
- Báo cáo: cùng bộ lọc server; số/giá trị đơn, giao/hoàn/hủy, trung bình, chi phí Ads, chi phí/đơn và hai tỷ lệ giá trị đơn hoặc đã giao/Ads. Không gọi ROAS chiến dịch/lợi nhuận; thiếu dữ liệu khác 0. Ngày đơn là ngày tạo; trạng thái mới nhất, chi phí theo ngày phát sinh.

## Quyền

| Vai trò CRM | Đọc | Ghi | Liên hệ khách |
| --- | --- | --- | --- |
| CEO | Company | Đơn, chi phí, COD, cấp/thu hồi quyền | Có |
| Leader | Các Team đang lãnh đạo | Đơn và chi phí trong scope | Có |
| Kế toán | Company | Đơn, chi phí, COD | Có |
| Ads | Own và Team hiện tại | Không | Không xuất ba field tên/điện thoại/địa chỉ |

HR/Staff khác không tự có CRM. Leader không xác nhận COD. Ads không đọc nguồn nhập, audit có payload liên hệ hoặc COD chi tiết; có trạng thái thanh toán của đơn. Export áp dụng cùng field policy. Team nghiệp vụ giữ lịch sử khi người phụ trách chuyển Team; quyền dùng scope hiện hành. CEO cấp role CRM riêng, không thay access bundle ERP; thu hồi không xóa dữ liệu nghiệp vụ.

## Giới hạn

VND/Asia/Ho_Chi_Minh; XLSX 10 MB/5.000 dòng, không công thức/macro. Giữ file nguồn 90 ngày, data/audit giữ nguyên. Dữ liệu mẫu ở QA riêng. Không thu tiền, tự ghi bút toán hoặc gán chi phí/đơn. Tách đơn thành nhiều vận đơn phải báo chưa hỗ trợ.

Chi tiết [contract](../architecture/crm-contract.md) và [acceptance](../testing/crm-acceptance.md).

## Theo dõi bán hàng và hiệu suất — 08/10/2026

**Đã chốt** theo [ADR-0031](../decisions/0031-crm-sales-performance.md); triển khai local, chờ nghiệm thu riêng.

- Hai tab trong Thống kê: Theo dõi bán hàng (Team/ngày/nhân sự) và Xếp hạng & hiệu suất (tháng + một Team). Chi phí chung và đơn chưa phân công là nhóm riêng, không phân bổ cho người.
- Tổng kết gồm doanh số cá nhân, doanh số xả tồn tối thiểu, doanh số xả tồn, lợi nhuận gộp xả tồn và giá vốn xả tồn. Khớp mã ERP; preview → xác nhận toàn bộ; xác nhận là phát hành. Ô trống là thiếu, lợi nhuận có thể âm. Không auto 5% hoặc tính lợi nhuận.
- Mục tiêu xả tồn bằng VND, Leader đặt cho người thuộc Team mình; sửa có lý do. Tháng hiện tại/tương lai Leader/CEO được sửa; tháng kết thúc chỉ CEO. Import đổi mục tiêu áp dụng cùng quy tắc.
- Xếp hạng trong Team theo chỉ số chọn, mặc định doanh số cá nhân giảm dần, đồng hạng 1/1/2. Có thể chọn doanh số xả tồn, lợi nhuận hoặc phần trăm hoàn thành xả tồn (thực tế/mục tiêu × 100, hai số thập phân, không giới hạn 100%). Thiếu chỉ số không rank; mục tiêu thiếu/0 không áp dụng phần trăm.
- Ads xem tổng hợp Team hiện tại, không mở quyền dữ liệu chi tiết đồng nghiệp. Kế toán đọc company, không chỉnh mục tiêu/xác nhận hiệu suất. CEO/Leader nhập/xác nhận theo scope.
- Số CRM tự tính đặt riêng, giữ định nghĩa ADR-0029; không trộn hoặc tính chênh với tổng kết khi chưa có cùng định nghĩa. Không điểm chung, nhãn nhân sự, payroll/thưởng hoặc liên kết tự động với KPI ERP.

## Bố cục báo cáo local — 09/10/2026

**Feedback mới nhất 09/10/2026:** chủ sản phẩm yêu cầu xóa chế độ Nhân sự × ngày. Bỏ lựa chọn, bảng bốn dòng/người và CSS/component liên quan; giữ ba chế độ Nhân sự, Team, Ngày cùng bộ lọc nhân sự, khoảng ngày, toàn màn hình và dữ liệu mẫu. Yêu cầu bảng ngang trước đó đã bị thay thế; không tự thiết kế chế độ thay thế trong đợt xóa này.

Theo xác nhận trực tiếp của chủ sản phẩm sau bản mẫu tương tác, tab Theo dõi bán hàng dùng bộ lọc bên trái và bảng tổng hợp bên phải. Bảng ưu tiên CPQC, giá trị đơn, số đơn và tỷ lệ CPQC/giá trị đơn; tổng cộng đặt ở đầu và giữ tổng toàn bộ kết quả đã lọc khi phân trang. Có thể xem theo nhân sự, Team hoặc ngày, chọn nhanh thời gian và áp dụng bộ lọc rõ ràng. Theo feedback tiếp theo ngày 09/10, bỏ hai mục mở rộng Cách tính & nguồn số liệu và Giao hàng & các chỉ số bổ sung khỏi giao diện; các định nghĩa và dữ liệu API vẫn giữ nguyên.

Bản phát triển local có nút Xem số liệu mẫu để thử cuộn, phân trang, nhóm tổng hợp và toàn màn hình. Giữ tên/mã/UUID nhân sự được phép từ context MRERP và bổ sung nhân sự giả nếu cần đủ 60 hàng. Mỗi người có số liệu giả dương, thay đổi mỗi ngày trong 31 ngày tháng 10/2026; lọc một ngày và cả tháng cộng đúng theo kỳ. Nhãn Số liệu giả, không lưu vào CRM luôn hiện; tên trong chế độ mẫu không mở đơn thật. Chế độ mẫu và bộ lọc lưu qua query sample=1 chỉ ở frontend development, hỗ trợ tải lại và Back/Forward; không gửi API báo cáo, không ghi database. Trở về dữ liệu thật bỏ sample=1 và tải báo cáo thật cùng bộ lọc. Nút mẫu không xuất hiện và query mẫu không có hiệu lực trong frontend production build.

Đây là thay đổi trình bày, không thay định nghĩa ADR-0029/0031 hoặc quyền CRM. Giá trị đơn không đổi tên thành doanh thu đã thu. Báo cáo hiện gộp nhân sự theo UUID trên phạm vi được lọc; chọn Team hoặc chuyển nhóm Team để xem riêng. Không suy ra Team nghiệp vụ cũ hoặc Leader từ cơ cấu hiện hành khi response chưa cung cấp các trường đó. Ads chỉ có lối mở đơn của chính mình; dữ liệu tổng hợp đồng nghiệp giữ ở mức báo cáo.

Sau feedback cùng ngày, tab bán hàng thu gọn phần đầu để bảng lên cao/rộng/dài hơn và có chế độ Toàn màn hình trong ứng dụng, hỗ trợ Escape/nút đóng và giữ nguyên bộ lọc, nhóm tổng hợp, trang hiện tại. Chế độ này chỉ đổi vùng hiển thị, không thêm quyền truy cập.

Theo feedback mới nhất, bộ lọc Nhân sự chỉ là dropdown chọn từ danh sách được phép, hiển thị tên và mã ERP theo Team đã chọn. Bỏ ô Tìm nhân sự nhập tự do; đổi Team xóa nhân sự cũ, Áp dụng giữ thao tác lọc hiện hành.

## Bảng Ads gộp theo ngày — duyệt giao diện 10/10/2026

Người dùng duyệt đưa mockup xem gộp vào CRM local: bốn dòng/nhân sự, đủ ngày trong kỳ hoặc khoảng 3/7 ngày, tổng kỳ cố định, mật độ và toàn màn hình. Bỏ nút đi tới ô đỏ và chú giải ngưỡng. Dùng `groups.employee_date` hiện có; không đổi API/quyền hoặc nhập dữ liệu mẫu vào DB. Các kiểu tổng hợp cũ vẫn chọn được.

Màu %CPQC theo ảnh Sheet: đến 30% xanh, trên 30–33% cam, trên 33% đỏ (suy từ ảnh, chưa xác minh công thức gốc; chỉ là trình bày, không dùng chấm điểm/thưởng). Giá trị bán hàng vẫn là giá trị đơn đã nhập, không phải tiền thực nhận. Chi phí chung tách riêng; thiếu chi phí giữ null, chi phí 0 giữ 0. Dữ liệu mẫu chỉ hiển thị trong development.


### Khôi phục đúng mockup đã chốt — phản hồi 10/10/2026

Xác nhận mới nhất yêu cầu giữ layout `prototype/crm-ads-week-demo`: khung rộng toàn vùng nội dung, toolbar kỳ/Team/nhân sự/mật độ/toàn màn hình ở phía trên, hàng chọn khoảng ngày và bảng cuộn ngang bên trong; cố định nhân sự, chỉ số và tổng kỳ trên desktop. Không co khung theo số cột hoặc số ngày có dữ liệu. Mặc định mở đủ ngày của kỳ, 3/7 ngày là lựa chọn phụ. Khi chưa chọn ngày, dùng trọn tháng hiện tại theo giờ Việt Nam; cả truy vấn API và bảng dùng cùng giới hạn. Kỳ 01–30 có đủ 30 cột, tháng 10 đầy đủ có 31 cột. Ngày không có record vẫn có cột, giữ quy tắc null/0 hiện hữu. Bộ lọc thêm giữ khoảng ngày tùy chọn và các kiểu tổng hợp cũ. Chưa thay backend, quyền hoặc dữ liệu.

## Facebook source local — ADR-0032

Đã chốt theo [ADR-0032](../decisions/0032-facebook-source-local.md): tab Dữ liệu nguồn Facebook trong Quảng cáo, chỉ CEO có CRM grant. Chọn một tài khoản và kỳ tối đa 31 ngày, lấy theo yêu cầu. Snapshot nguồn riêng, không đổi AdCost hoặc báo cáo; không mapping nhân sự, tỷ giá, công thức Sheet. Empty thành công hiển thị 0 kèm nhãn; lỗi không có tổng. Tiền tệ/múi giờ giữ nguyên nguồn.


### Bổ sung được duyệt 12/10/2026 — nhập token trong app

Yêu cầu trực tiếp mới cho phép CEO có CRM grant dán Access Token hiển thị rõ vào tab nguồn Facebook, thay bước bắt buộc dùng launcher. Nút Hướng dẫn mở các bước và hyperlink Meta. `POST /api/v1/crm/facebook/token/` kiểm phiên/quyền/CSRF, ghi atomic secret local; không trả token, không lưu DB/log/queue/browser storage. Ô nhập được xóa sau khi lưu thành công; server không có API đọc lại token. Backend mount secret có quyền ghi, worker chỉ đọc. Công cụ local cũ vẫn dùng được. Kiểm thử role/CSRF, token sai, lỗi ghi không lộ secret, nhập/lưu/reload và mobile. Đây là thay thế giới hạn chỉ nhập token bằng công cụ local của ADR-0032, chưa áp dụng production.


### Chốt token chỉ đọc — 12/10/2026

Theo yêu cầu mới, từ chối lưu/sử dụng token chưa xác minh đầy đủ quyền. Chỉ chấp nhận ads_read (bắt buộc) và public_profile (tùy chọn); mọi quyền granted khác, dữ liệu quyền bất thường hoặc lỗi xác minh đều chặn. Xác minh trước lưu và trước khi đọc tài khoản/Insights trong mỗi client backend/worker; token cũ không được miễn kiểm tra. Không tự thu hồi quyền ở Meta. Launcher nhập file trực tiếp ngừng dùng để tránh bỏ qua kiểm tra. Dữ liệu đã lấy vẫn xem được. Đây là hàng rào trong app, không phải cách ly token khỏi agent có toàn quyền máy; chốt cách ly ngoài môi trường Codex chưa triển khai.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** Nguồn Sheet đã xử lý được nhập TSV qua preview/xác nhận theo ADR-0033. Ba chỉ số CPQC, số dòng đơn, doanh số được cộng theo Team/Employee/ngày; không sửa dữ liệu Order/AdCost. Không cộng trùng lần nhập, phân biệt thiếu với 0.


## Nhập theo nhân sự — cập nhật được duyệt 13/10/2026

**Đã chốt theo yêu cầu tiếp tục nâng cấp:** mặc định chọn Team và một nhân sự ERP trước khi nhập. Nguồn chi phí gồm Ngày/CPQC; nguồn đơn gồm Ngày/Doanh số, mỗi dòng là một đơn. Nhận TSV dán hoặc file XLSX/CSV/TSV hai cột theo mẫu, không chạy công thức. Có thể chỉ cập nhật một nguồn. Nguồn không chọn và nhân sự khác được giữ nguyên; ngày không phát sinh chỉ thành 0 trong nguồn/người/kỳ đã xác nhận. Chưa nhập giữ null, tỷ lệ chỉ có khi đủ cả doanh số và CPQC.

API sheet_metrics bổ sung employee_uuid và sources (orders/costs), orders_file/costs_file tùy chọn. Nếu có employee_uuid, server kiểm nhân sự thuộc Team hiện hành; không cần mapping/mã trong dữ liệu. Không truyền employee_uuid giữ luồng nhập Team cũ. Preview lưu phạm vi, nguồn, baseline; commit atomic merge người/nguồn, kiểm xung đột Team/ngày và lý do thay thế. Metadata nguồn/ngày giữ phiên bản riêng từng nguồn; dòng raw private 90 ngày như trước. Không thay Order/AdCost, quyền hoặc bố cục bảng.

Acceptance bổ sung: chi phí trước rồi đơn; nhập lại chi phí không đổi đơn/người khác; null khác 0; sai Team/UUID; file công thức/cột thừa/sai ngày; preview cũ conflict; lịch sử phục hồi đúng phạm vi; desktop/mobile. Local, không seed dữ liệu đang dùng.


## Chọn người ngay trên bảng — 13/10/2026

**Đã chốt theo phản hồi trực tiếp:** bấm tên trong bảng Ads mở dropdown nhân sự ERP trong phạm vi bộ lọc Team/quyền. Chọn người tải lại các chỉ số của người đó, giữ kỳ/nguồn báo cáo và lưu bộ lọc trong URL. Đây là thao tác đọc/lọc, không đổi liên kết UUID hoặc chuyển số liệu đã công bố giữa người. Bố cục cột ngày giữ nguyên.


## Bảng Team cố định — phản hồi thay thế 13/10/2026

**Đã chốt:** bỏ dropdown đổi người tại dòng. Chọn Team tự hiện đầy đủ danh sách nhân sự ERP trong quyền, kể cả chưa có bản nhập; từng người có bốn dòng theo ngày, dữ liệu ghép bằng Team UUID/Employee UUID/ngày. Thiếu dữ liệu giữ null/—, không tạo số 0. Giữ dữ liệu lịch sử đúng Team nghiệp vụ, không chuyển số theo tên hoặc cơ cấu hiện hành. Nguồn Sheet mặc định hiện tất cả dòng; sau nhập trở về bảng Team. Giữ bộ lọc nhân sự tùy chọn trên toolbar, bố cục/cuộn ngang/toàn màn hình. Yêu cầu này thay thao tác chọn người tại dòng vừa thêm.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](../architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](../architecture/facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## ADR-0036

[CPQC Facebook và tổng hiện có](../decisions/0036-campaign-cpqc-report.md): giữ roster/bảng/ngày; tổng từ phần đã có, coverage riêng và null khác 0. Nguồn kết hợp không sửa Sheet, AdCost hay đơn. CEO xác nhận policy có bằng chứng; chưa tự áp dụng quy tắc EDU chưa xác minh.

## CPQC Insights tại backend — 15/10/2026

Đã chốt theo yêu cầu người dùng và [ADR-0037](../decisions/0037-insights-only-backend-collection.md): Thống kê chỉ lấy tên/ID campaign và chi phí ngày với metadata xác minh, chưa cần danh mục campaign không phát sinh. Thu thập tiếp tục ở backend khi đóng trang hoặc worker gián đoạn. Công bố giữ bước kiểm quyền ERP khi người dùng mở lại; không lưu phiên/credential trong tác vụ. Không thay công thức, bảng hoặc nguồn Sheet.

## Cấu hình Facebook bởi Leader chỉ định

Theo [ADR-0038](../decisions/0038-designated-leader-facebook-configuration.md), panel mặc định đóng; hiện số tài khoản có dữ liệu, chưa lấy và đủ kỳ riêng. Chỉ Leader được chỉ định có ô token. Lưu không tự reset, không cấp thêm tài khoản; lỗi giữ nguồn và snapshot cũ. Không đổi bảng nhân sự hoặc công thức.

## Thu gọn Thống kê và sản phẩm — 16/10/2026

Cập nhật được duyệt 23/10/2026: Thống kê hiển thị nút **Lấy dữ liệu mới** ngay thanh công cụ khi dùng nguồn API trực tiếp, theo Team/kỳ và quyền hiện hành. Đang thu thập/công bố thì khóa nút để tránh chạy trùng; tiến độ và lỗi hiển thị ngắn ngay ngoài panel. **Làm mới** tải lại báo cáo đã lưu, giữ bộ lọc và không gọi Meta. CRM công bố thành công tự cập nhật cả bảng Ads và Test theo [ADR-0049](../decisions/0049-ranking-publication-sync.md); chưa công bố hoặc lấy thất bại không tạo kết quả mới.

Đợt đang mở của chính người dùng trong Team luôn được hiển thị cùng kỳ thực tế, kể cả khi xem cả tháng. Không hiểu kết quả tải lại là đã lấy đủ đến hôm nay. Mở báo cáo theo tháng vẫn công bố đợt ready sau kiểm quyền hiện hành; không xóa checkpoint để lấy lại từ đầu. CPQC Facebook và doanh số/số đơn Sheet giữ ngày nguồn độc lập.

**Đã chốt:** giữ Sheet đã xác nhận làm mặc định, Facebook + Đơn Sheet độc lập. Panel Dữ liệu gom thao tác theo quyền và mặc định đóng. Bộ lọc có Nhân sự/Sản phẩm; sản phẩm là hàng, tổng kỳ/ngày chỉ có CPQC. Sheet thiếu chiều sản phẩm phải giữ bảng nhân sự và báo rõ, không suy diễn. Facebook dùng snapshot/công thức hiện hành, nhóm không nhận diện vẫn giữ tiền; tên sai không tự gộp. Tổng kỳ hiện cả khi chỉ một ngày có dữ liệu. Xem [contract](../architecture/crm-contract.md).

**Điều chỉnh theo ảnh Sheet ngày 16/10/2026:** view sản phẩm phải là từng dòng ngày + ITEM + nhân sự + ghi chú + CPQC + tỷ giá, không trải ngày thành cột. Nguồn Sheet thiếu chi tiết phải hiện trạng thái thiếu, không giả thành bảng nhân sự. Người xem có thể chủ động chuyển sang chi tiết Facebook hoặc quay lại nhân sự. Ghi chú AGENCY không được suy từ ảnh cho dữ liệu API. Xem contract hiện hành.

### Sắp xếp bảng nhân sự — 16/10/2026

Theo yêu cầu người dùng, cả nguồn Sheet đã xác nhận và API trực tiếp có lựa chọn **Sắp xếp** trong Bộ lọc, không đổi bố cục bảng. Mặc định xếp doanh số trừ CPQC của Tổng kỳ giảm dần; tùy chọn %CPQC xếp tỷ lệ tổng CPQC/tổng doanh số của kỳ tăng dần, không lấy trung bình tỷ lệ ngày. Giữ trường hợp mẫu số 0 đã xác nhận theo quy tắc hiển thị Sheet (0%). Thiếu tiền, chi phí chưa xác minh hoặc tỷ lệ không áp dụng xếp cuối; bằng điểm giữ thứ tự ổn định. Đổi lựa chọn áp dụng ngay trên dữ liệu đã tải, không lấy Meta hoặc thay dữ liệu; nhận report mới thì tính lại thứ tự. Lựa chọn được giữ khi chuyển nguồn trong phiên màn hình, tải lại trang trở về mặc định.

### Tỷ lệ và thứ hạng tạm tính theo số hiện có — 16/10/2026

**Điều chỉnh UI theo ảnh người dùng ngày 16/10/2026:** bỏ toàn bộ khối ghi chú phía trên bảng gồm “Tạm tính”, số ngày coverage, “Chi tiết phạm vi” và các dòng issues. Yêu cầu này thay phần hiển thị cảnh báo tại vị trí đó; coverage/issues trong API, snapshot, phép tính và thứ hạng giữ nguyên. Không suy việc bỏ ghi chú thành xác nhận dữ liệu đã đầy đủ.

Theo xác nhận mới nhất của người dùng, bảng nhân sự của cả Sheet và API trực tiếp hiển thị %CPQC = CPQC/doanh số hiện có và xếp theo doanh số trừ CPQC Tổng kỳ kể cả khi coverage chưa đầy đủ. Đây là chỉ số tạm tính, không xác nhận nguồn đã đủ hoặc đã khớp Sheet. Giữ coverage và cảnh báo rõ khi phạm vi khác nhau. Ô thiếu một trong hai số tiền vẫn là —; tiền 0 đã biết giữ quy tắc 0% của Sheet. Lựa chọn %CPQC cũng dùng tỷ lệ tạm tính này để sắp xếp. Không thay snapshot, công thức tiền hay dữ liệu backend. Quy tắc này thay yêu cầu chặn toàn bộ tỷ lệ/thứ hạng khi coverage chưa xác minh ở mô tả trước.

## Campaign Facebook — bảng chi phí đã công bố (16/10/2026)

Theo yêu cầu đã duyệt, Campaign Facebook hiển thị Ngày, ITEM, Nhân sự, Tên TK chạy, Chi phí Ads, Tiền tệ, Tỷ giá, CPQC VND; không hiển thị đơn/doanh số/%CPQC. Theo nhân sự và theo tài khoản dùng cùng bộ lọc và tổng toàn kết quả. Bấm dòng tải campaign nguồn. Giữ các tab khác. Panel Dữ liệu đóng mặc định, cập nhật toàn Team bằng collection Insights tiếp tục được; không gọi Meta khi đọc/lọc. Poll CRM 30 giây khi đang mở. Giữ tiền đã lưu khi thiếu nguồn, ghi Tạm tính; thiếu quy tắc hợp lệ để CPQC trống. Cùng snapshot/phạm vi phải bằng CPQC Thống kê. Không migration hoặc ghi dữ liệu nghiệp vụ.

Bổ sung được duyệt 16/10/2026: Thống kê API trực tiếp có Tên TK chạy trong cả bảng nhân sự và sản phẩm. Chọn tài khoản chỉ giới hạn chi phí Facebook; doanh số/số đơn Sheet không đổi. Tổng và trace cùng scope, không đổi công thức CPQC hoặc bố cục bảng.

### Lead website thử nghiệm EDU — 16/10/2026

Được duyệt: chi tiết CPQC có Campaign, Chi phí Ads (tiền tệ nguồn), Lượt đăng ký web, CPA (tiền tệ nguồn), CPQC VND. Ẩn metadata kỹ thuật và tỷ giá trên UI; giữ chúng trong API/audit. Chi phí bỏ số 0 thừa, CPA tối đa hai số lẻ; giữ đóng ghim, lọc chi phí > 0 và sort CPQC giảm dần.

Luồng reader lấy actions nhưng chỉ trả website_leads chuẩn hóa từ offsite_conversion.fb_pixel_lead. attribution: action_report_time=impression, use_unified_attribution_setting=true. Không cộng lead tổng/form Facebook. Số liệu và spend cùng snapshot; bản cũ null, bản lấy thành công không có action tương ứng là 0. CPA=spend/website_leads khi Lead > 0, còn lại null. Đây là thử nghiệm, không khẳng định số đăng ký Ladipage. Thử EDU ngày 01/10 trước, không tự backfill cả tháng.

### Điều chỉnh được duyệt: CompleteRegistration thay Lead

Lượt đăng ký web thử nghiệm chuyển sang offsite_conversion.fb_pixel_complete_registration, CPA vẫn bằng chi phí Ads chia số sự kiện cùng campaign/ngày/snapshot. Chỉ lấy lại EDU 01/10 trước. Ẩn mã [AD…] trong tên campaign ở bảng chi tiết, giữ nguyên tên gốc để đối chiếu và không sửa tên trên Meta. Phải xác nhận chi phí từng campaign/ngày không đổi trước công bố để giữ CPQC hiện tại.
# Lịch lấy dữ liệu tự động — bổ sung 26/10/2026

Theo [ADR-0055](../decisions/0055-configurable-crm-daily-collection.md), Thống kê → Dữ liệu → Lịch lấy dữ liệu tự động cho phép CEO cấu hình mọi Team và Leader cấu hình Team mình. Có bật/tắt, giờ Việt Nam (mặc định 02:00), trạng thái, lần bắt đầu gần nhất và lần tới. Lấy chi phí Facebook từ đầu tháng đến hết hôm qua, ngày đầu tháng lấy tháng vừa kết thúc; tự công bố sau kiểm quyền mới và cập nhật Ads/Test qua outbox hiện hành. Sheet doanh số/số đơn không tự lấy trong thay đổi này. Không trùng đợt; chạy bù một lần sau downtime; tắt lịch giữ checkpoint. Lịch ban đầu tắt để người quản lý bật/lưu đúng Team.


## Nhập file đơn hàng công ty — 31/10/2026

**Đã chốt theo [ADR-0056](../decisions/0056-company-order-file-intake.md).** Quản lý đơn hàng → Nhập Excel → File đơn hàng công ty, không tiêu đề. Preview chia Sẵn sàng nhập/Cần kiểm tra/Đã có/Bị loại/Lỗi. Loại Draft form; nghi trùng cùng SĐT + sản phẩm + ngày nguồn chờ xử lý giữ/loại có lý do. Không cộng pending hoặc excluded vào số đơn. Mã nguồn như LINHTX ghép UUID qua lịch sử nhận diện, không dùng mã chấm công; mapping không rõ cần chọn và kiểm lại ở server.

Order nhập chưa có tiền/số lượng giữ null, không suy từ gói mua. Tổng số và các nhóm lấy toàn bộ kết quả lọc, không chỉ trang hiện tại. Không thay nguồn số đơn Sheet/Thống kê/ranking trong đợt này. Không nối API Webcake.


Cập nhật 31/10/2026: File đơn hàng công ty không cung cấp trạng thái giao hàng; đơn nhập và đơn được giữ từ hàng chờ dùng “Chưa có dữ liệu giao hàng”. Migration 0017 sửa mặc định “Chưa giao” chỉ cho đơn có nguồn nhập công ty, phiên bản 1 và chưa có audit chỉnh sửa; ghi audit và tăng phiên bản. Không suy ra đã/chưa giao từ UTM. Quản lý đơn hàng giữ tìm kiếm ở ngoài, các bộ lọc chi tiết mở bằng nút Bộ lọc có số điều kiện đang áp dụng.


Cập nhật giao diện đơn hàng 31/10/2026 (mockup đã duyệt): hai danh sách Đã ghi nhận / Cần kiểm tra dùng chung khu vực nội dung; chi tiết đơn, thống kê và lịch sử mở bên phải; nhập Excel trong hộp thoại riêng, mặc định định dạng công ty và giữ mẫu CRM. Hàng chờ gom các dòng cùng khóa nghi trùng trong trang, đối chiếu đơn liên quan theo phạm vi quyền, xử lý từng dòng với lý do. Tìm kiếm tên khách/SĐT chỉ dành cho người có quyền đọc khách; Ads chỉ tìm mã đơn/sản phẩm/vận đơn. Tổng và thống kê tiếp tục do server tính, dữ liệu thiếu và trạng thái giao hàng không bị suy diễn.


Điều chỉnh được duyệt: danh sách đơn ưu tiên Campaign / Landing page; tên khách chỉ hiện khi mở chi tiết. `marketing.campaign_name` lấy duy nhất từ `utm_campaign` của URL nguồn, không đoán từ tên sản phẩm hay mã nhân sự; thiếu/không rõ ghi Chưa có tên campaign. `marketing.landing_url` chỉ giữ HTTP(S) host/path, bỏ query/fragment và từ chối URL có credential. API không trả raw nguồn cho Ads; quyền xem đơn vẫn theo scope hiện có.


Theo [ADR-0057](../decisions/0057-combo-order-sales.md), Quản lý đơn hàng tính doanh số khách đặt từ tiền hàng combo, không gồm phí ship. Nhận diện rõ thì tự bổ sung; thiếu/mơ hồ để Cần xác nhận giá. Có sửa giá trước nhập, trong đơn và hàng chờ; bắt buộc lý do và lịch sử. Thống kê tách tiền tệ, có X/Y đơn đủ giá. Chưa đổi doanh số Sheet/Ads hoặc tính lợi nhuận.


Thống kê đơn hàng mặc định nhóm Ngày · Nhân sự: API sales.employee_day nhóm theo ngày nguồn của đơn và UUID nhân sự, trả date, employee_uuid, count, priced_count, currencies. Cộng toàn bộ đơn trong bộ lọc, không chỉ trang hiện tại; tiền hàng không gồm ship, không gồm dòng chờ nghi trùng. Một người ở nhiều Team trong ngày chỉ có một dòng tổng trong phạm vi đang lọc. Ngày mới nhất hiển thị trước.

### Thống kê combo — 31/10/2026
Theo [ADR-0058](../decisions/0058-combo-statistics-provisional-fx.md), nguồn API trực tiếp hiển thị doanh số combo và số đơn accepted theo ngày/nhân sự/Team lịch sử. Không fallback Sheet; ngày thiếu để trống. Tỷ giá PHP tạm 404,1 VND; tổng tạm tính từ đơn đã nhập, không gồm ship, chưa áp dụng tỷ lệ CPQC khi chưa xác nhận đủ ngày. Bảng xếp hạng và nguồn Sheet riêng giữ nguyên.

### Tự cập nhật 30 phút — 02/11/2026
Theo [ADR-0059](../decisions/0059-interval-facebook-collection.md), Team có lịch interval lấy Facebook hôm nay/hôm qua và bù coverage thiếu tháng trước/tháng hiện tại. Tự công bố rồi cập nhật Ads/Test, không cần trình duyệt. Lịch daily giữ tương thích. Chưa đủ nguồn giữ báo cáo cũ; lịch 30 phút không phải cam kết thời gian Meta trả đủ. Đơn hàng vẫn theo import.


### Sửa nguồn Thống kê — 03/11/2026

Theo xác nhận mới của người dùng, nguồn facebook_sheet tại Thống kê dùng chung report_cpqc với bảng Ads: CPQC Facebook và doanh số/số đơn từ Sheet đã xác nhận. Không dùng file đơn mẫu để thay tổng tháng. Doanh số combo tiếp tục ở Quản lý đơn hàng; chuyển nguồn báo cáo cần dữ liệu thay thế đầy đủ. Hiện số ngày có dữ liệu riêng từng chỉ số; ngày thiếu giữ null. Kiểm thử hồi quy bảo đảm nhập đơn không ghi đè báo cáo, và đối chiếu cùng phạm vi với bảng hạng.

### Phạm vi nhân sự Ads — 03/11/2026

Theo xác nhận người dùng: Ngô Thế Anh là Leader EDU, không tham gia đăng ký KPI hay danh sách/xếp hạng Ads. Dùng danh sách UUID cấu hình ADS_EXCLUDED_EMPLOYEE_UUIDS, không suy ra mọi Leader đều bị loại. Chỉ lọc dòng cá nhân; CPQC/doanh số lịch sử vẫn thuộc tổng Team. Không thay quyền Leader, mapping campaign hoặc dữ liệu gốc. Thứ hạng còn lại tính lại, giữ đồng hạng.

### Bảo toàn CPQC — 03/11/2026
Theo [ADR-0060](../decisions/0060-cpqc-report-integrity.md): tổng Team giữ chi phí chưa nhận diện dưới dòng Chưa phân bổ; không gán người hoặc cấp hạng. Dữ liệu đã công bố không mất do tài khoản unavailable hoặc nhân sự đổi danh mục. Tỷ lệ/hạng chỉ tính khi cùng phạm vi dữ liệu và đủ căn cứ; doanh số 0 không có tỷ lệ. Freshness theo nguồn SheetDay đang dùng.

Theo [ADR-0061](../decisions/0061-selective-cpqc-five-slots.md), CPQC Facebook có lịch chọn lọc 03:00/07:30/08:00/09:00/10:00/11:00/13:30/14:00/15:00/16:00/17:00/20:00/23:50 giờ Việt Nam (cập nhật 19/11/2026); công bố phần đủ trang và đối chiếu, giữ số cũ của nguồn chưa xong. Chi tiết đồng bộ mở ngăn gọn gồm nguồn/đối chiếu/thời gian/lịch. Không đổi bảng Thống kê, doanh số hoặc quyền CRM. Mỗi lượt lưu bằng chứng, nghiệm thu hiệu năng sau ba ngày/15 mốc thật.

**Đã chốt 03/11/2026:** Thống kê mặc định xếp nhân sự theo doanh số giảm dần, thiếu doanh số ở cuối; không phụ thuộc CPQC có đủ hay không. Phương, Dung, Đức thuộc Test nên loại khỏi các dòng Ads theo cấu hình UUID, giữ CPQC trong tổng Team và giữ nguồn/mapping Test. Công thức xếp hạng Ads hiện hành không đổi trong thay đổi thứ tự bảng Thống kê này.

**Cập nhật tiếp 03/11/2026:** Ẩn Phan Anh Thái, Phan Thị Thảo và dòng Chưa phân bổ khỏi bảng Thống kê theo yêu cầu người dùng. Đây là lọc trình bày: giữ tổng kỳ, tổng ngày, CPQC Team và dữ liệu nguồn; không xóa hồ sơ hoặc chi phí. Hai nhân sự dùng cấu hình CRM_REPORT_HIDDEN_EMPLOYEE_UUIDS riêng cho báo cáo, không thay quyền hay bảng Test/Ads. Yêu cầu ẩn dòng Chưa phân bổ này thay phần hiển thị dòng tại mục bảo toàn CPQC ở trên; nghĩa vụ giữ tiền trong tổng không đổi.

**Xác nhận tiếp theo 03/11/2026:** Phan Anh Thái và Phan Thị Thảo cũng được loại khỏi bảng xếp hạng Ads ở cả hai cách sắp xếp. ADS_RANKING_EXCLUDED_EMPLOYEE_UUIDS áp dụng cho projection CRM và snapshot ERP khi đọc; giữ CPQC trong tổng Team. Cấu hình này không đổi quyền, điều kiện KPI hay bảng Test. Thay phạm vi chỉ ẩn bảng Thống kê của xác nhận ngay trên.

### Tên hiển thị Thống kê Ads — cập nhật 04/11/2026

- Dùng mã nguồn quảng cáo đã được xác nhận gắn UUID (ví dụ LINHTX), thống nhất giữa mọi tháng; không chọn tên tùy tháng có dữ liệu Sheet hay chưa.
- Dùng chung nhãn ở dòng tổng nhân sự và từng ngày. Mã HR/chấm công không thay mã quảng cáo. Nếu chưa có mã nguồn duy nhất, giữ tên ERP; không tự chọn giữa nhiều alias.
- Chỉ thay nhãn trình bày; giữ UUID, Team lịch sử, dữ liệu nguồn, doanh số và CPQC. Không sửa hồ sơ nhân sự.

### Lấy dữ liệu theo kỳ đang chọn — 04/11/2026

- Nút **Lấy dữ liệu mới** luôn gửi `team/from/to` của bảng tới API collection, kể cả khi lịch chọn lọc đang bật; không gọi `schedule/run/` thay thế kỳ người dùng chọn.
- Chỉ lấy tháng hiện tại theo Asia/Ho_Chi_Minh, mỗi tài khoản giới hạn đến ngày hiện tại theo múi giờ nguồn. Tháng cũ chỉ đọc dữ liệu đã công bố; không có ngoại lệ cho CEO/Leader.
- Lịch 5 mốc vẫn chạy độc lập. Khóa collection theo Team ngăn lượt thủ công và lượt theo lịch chạy chồng; giao diện hiển thị kỳ đang chạy nếu khác kỳ đang xem.

### Webcake pilot — 04/11/2026

[ADR-0064](../decisions/0064-webcake-form-pilot.md) và [hướng dẫn thử](../operations/webcake-test.md): đầu nhận form test gắn một landing page với LINHTX, giá 350.000 VND, receipt riêng và chống retry/trùng. Không đổi nguồn doanh số thật hoặc ghi thêm Order thật. POST HTTPS đã kiểm thử bằng dữ liệu giả; còn chờ cấu hình form Webcake và xác minh payload thực tế. Hoàn tất API không đồng nghĩa hoàn tất luồng khách đặt → Thống kê thật.

### Giới hạn tháng lấy Facebook — xác nhận 04/11/2026

Áp dụng mọi Team/tài khoản cho lịch thường, chọn lọc, lấy bù và thao tác thủ công. Đầu tháng, tài khoản chưa sang tháng mới phải chờ; không truy vấn tháng cũ. Kiểm tra tại API, scheduler, worker, từng trang/retry reader và trước công bố. Chuyển tháng dừng cả lượt trải qua hai tháng; lịch hiện có tạo lượt mới trong tháng hiện tại.

Dừng collection cũ và job độc lập queued/running/ready/held; xóa liên kết ưu tiên/hoãn cũ để không khôi phục. Ghi lý do `period_closed`. Request đã gửi không thu hồi được, nhưng kết quả muộn bị bỏ qua. Giữ nguyên snapshot đã công bố, coverage, lịch sử báo cáo, CPQC và đơn hàng. Không xóa hàng đợi chung. Nút lấy kỳ cũ bị khóa: **Chỉ cập nhật tháng hiện tại**.

### Sửa cơ chế ghi nhận Webcake pilot — 04/11/2026

Theo ADR-0064 đã duyệt: đơn thử được tiếp nhận bền vững, có trạng thái nguồn/lý do/trace và xử lý lại. Form hoàn tất được kiểm chứng mới tính doanh số khách đặt; không chờ giao hàng/thanh toán. Giá thử 350.000 VND và UUID LINHTX cố định phía server; retry một mã nguồn không cộng lại. Lỗi ERP tạm thời retry nền có giới hạn, thiếu bằng chứng hoặc mâu thuẫn chờ xử lý. CEO/Leader đúng scope yêu cầu xét lại, không duyệt bỏ qua bằng chứng. Dữ liệu thử không ghi vào Order/SheetDay/Ads thật.

## Webcake pull staging — 04/11/2026

Theo [ADR-0065](../decisions/0065-webcake-pull-pilot.md), đồng bộ lịch sử và đơn mới mỗi 5 phút vào sổ thử riêng. Giữ nguồn tiền/null/tiền tệ, không cộng doanh số thật; ba test có cờ riêng. Không đoán nhân sự hoặc tiền tệ. Toàn bộ snapshot phải tải đủ trang trước cập nhật; retry không tạo trùng.

### Thứ tự bảng Thống kê CRM — 04/11/2026

Theo xác nhận người dùng: bảng nhân sự theo ngày và bảng tổng hợp Thống kê luôn sắp doanh số toàn kỳ giảm dần trước phân trang; số 0 đứng trước chưa có dữ liệu, đồng doanh số giữ thứ tự ổn định. Không dùng CPQC hoặc alphabet làm tiêu chí chính. Bỏ lựa chọn đổi sang doanh số trừ CPQC/%CPQC tại bảng này. Bảng nhóm ngày giữ thứ tự thời gian. Không đổi nguồn số liệu, tổng Team hoặc bảng Sao & Đổi thưởng.

### Xếp hạng Ads ERP theo doanh số — 04/11/2026

Xác nhận mới nhất thay tiêu chí mặc định doanh số trừ CPQC: Ads toàn công ty xếp tổng doanh số tháng giảm dần, bằng doanh số đồng hạng, mã nhân sự là thứ tự phụ. Không có doanh số thì không có hạng, đứng sau số 0. Thiếu CPQC không ngăn xếp hạng doanh số; giữ nhãn tạm tính. API trực tiếp và snapshot ERP cùng quy tắc, kể cả snapshot tháng cũ. Giữ loại trừ nhân sự hiện có, tổng Team, nguồn và cách gộp UUID; không đổi bảng Test. API vẫn nhận profit/ratio để tương thích client cũ, giao diện ERP chỉ dùng revenue.

### Doanh số thử Webcake pull — 04/11/2026

Theo xác nhận mới, chỉ #003 trên trang thử đã ghim source UUID được ghi 350.000 VND vào sổ thử LINHTX, dựa trên API pull đầy đủ và trạng thái không Draft đã kiểm chứng. Giữ nguyên giá nguồn; receipt cũ được phục hồi có đối chiếu và audit, không tạo đơn thứ hai. Kéo lại không tăng doanh số. Các đơn khác chưa được nhận doanh số, không ảnh hưởng dữ liệu thật.

### Số đơn trong sổ thử Webcake — 04/11/2026

Kết quả thử bổ sung order_count tổng kỳ và từng ngày, bằng COUNT receipt accepted, mỗi mã đơn duy nhất tính một lần; không đếm số sách/combo hoặc số lượt pull/webhook. Draft và pending không được cộng. Trường count cũ vẫn là số receipt phục vụ phân trang. Phạm vi binding thử #003 hiện có giữ nguyên; không tự mở tất cả đơn nguồn thành doanh số thật.

### Webcake LINHTX trong Thống kê (04/11/2026)
Theo [ADR-0065](../decisions/0065-webcake-pull-pilot.md), trang thử LINHTX tự cập nhật số đơn/doanh số vào bảng Thống kê thường, giá thử 350.000 VND/đơn đã được xác nhận. Khóa đơn nguồn chống cộng trùng; từ ngày chuyển nguồn không cộng chồng Sheet cho cùng nhân sự/ngày. Chỉ bao phủ trang kết nối, có nhãn giá thử.

Cập nhật cùng ngày 04/11: theo xác nhận mới nhất, bỏ giá thử 350.000, dùng giá nguồn Webcake; #002 và #003 mỗi đơn 10.000 VND. VND được xác minh theo trang vì payload currency trống. Chỉ ghép trang đã cấu hình, chống cộng trùng theo UUID nguồn.


### Đơn Webcake gửi trực tiếp — xác nhận 04/11/2026

Trang LINHTX gửi form hoàn tất tới CRM bằng credential tích hợp, không phụ thuộc phiên đăng nhập Webcake. Một lần đặt có mã nguồn riêng tính một đơn; gửi lại cùng trang/mã không tăng số đơn hoặc doanh số. Bảng Thống kê hiện hành phải tự cập nhật khi ledger có phiên bản mới. Giá nguồn, phí ship và tiền tệ phải được xác minh; không dùng giá thử 350.000 VND. Local đã bổ sung receiver/worker/version polling nhưng chưa nghiệm thu gửi thật, chưa bật công bố webhook thay pull.

## Webcake local — blacklist file và đơn chuẩn

Đã chốt theo [ADR-0066](../decisions/0066-webcake-file-blacklist.md): form LINHTX dùng giá nguồn thật, tiền hàng tách ship, không nhân hệ số 90%/0,95. Đơn gửi lại cùng mã không cộng trùng; khác mã cùng SĐT/sản phẩm/ngày cần kiểm tra xuyên trang/nhân sự. Blacklist cấu hình file, CEO/Kế toán quản lý, không hồi tố đơn đã ghi nhận. Receipt accepted dùng chung kết quả với Quản lý đơn hàng, Thống kê và Ads. Đơn thiếu giá vẫn tính số đơn, báo tổng doanh số chưa đủ. Tài liệu vận hành tại [runbook](../operations/webcake-blacklist.md); phạm vi nghiệm thu thực tế tại [QA 04/11](../archive/testing/webcake-blacklist-qa-20261104.md).

## Lấy lại CPQC người/ngày

Đã chốt 04/11/2026: chi tiết CPQC có Lấy lại CPQC ngày này và Kiểm tra nguồn còn thiếu. CEO/Leader theo scope; giữ nguyên bảng, tỷ giá, lịch và nguồn doanh số. Chỉ thay phần của người/ngày được chọn; lỗi giữ dữ liệu tốt, bấm lặp không tạo lượt mới. Contract: [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md).



### Chi tiết nguồn doanh số theo nhân sự/ngày — 05/11/2026

Bấm doanh số trong bảng Thống kê mở khung nguồn đã được duyệt. `GET /api/v1/crm/reports/revenue-trace/?team=<uuid>&employee=<uuid>&date=YYYY-MM-DD&page=1&review_page=1` chỉ đọc DB đã công bố, không gọi nguồn hoặc thay trạng thái đơn. Mỗi trang tối đa 50 đơn; tổng/count/priced tính toàn bộ phạm vi trong cùng snapshot đọc nhất quán.

Sau ngày chuyển nguồn, dùng chính WebcakeReportOrder accepted và binding của bảng Thống kê; ship không cộng doanh số. Đơn chưa có giá vẫn được đếm, tổng hiển thị tạm tính. Đơn webhook pending/excluded hiển thị riêng với lý do, không có nút duyệt trong khung. Nhận lại không tạo bộ đếm mới. Trước chuyển nguồn, hiển thị tổng Sheet và mốc công bố; không dựng danh sách đơn từ số tổng.

CEO/Kế toán/Leader xem trong phạm vi ERP cấp; Ads chỉ xem chính mình và không nhận tên/liên hệ khách. Staff và ngoài Team bị từ chối tại server. Trường nguồn được chọn rõ, không trả payload, khóa hoặc số điện thoại. Modal giữ bảng hiện tại, có phân trang, trạng thái tải/lỗi/thử lại và cuộn ngang trên mobile. Không thay công thức, lịch, webhook hoặc dữ liệu lịch sử.


### Reload đủ phạm vi nguồn — 05/11/2026

Theo [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md), Reload một người/ngày ưu tiên nguồn đã biết rồi kiểm tra các tài khoản còn lại đã cấp. Chỉ tái sử dụng snapshot chung complete cùng revision trong 30 phút. Lượt mới công bố coverage chung, thay thế không cộng dồn; giữ lịch sử overlay để tương thích. API tiến độ phân biệt checked/remaining/failed, scope_changed và reconciled; waiting là yêu cầu bền vững đang chờ lượt hiện tại, có thể tạm dừng. Chỉ tuyên bố đủ nguồn được cấp khi đối chiếu tiền và coverage đạt. Không tự thêm tài khoản hoặc gán Team.

### Bảng đơn hàng và thống kê trực tiếp — 05/11/2026

Người dùng duyệt giao diện mockup CRM: bảng đơn giữ campaign/link landing, bổ sung các cột theo MR_DATA SP WIN (ngày/giờ nguồn, khách/liên hệ, gói mua, sản phẩm, nhân sự/Team, tiền hàng, ship). Nhập/xuất Excel, lịch sử, blacklist, hàng chờ và phân quyền giữ nguyên; Ads không được thấy thông tin liên hệ khách.

Đính chính theo yêu cầu 05/11/2026: Thống kê giữ nguyên bảng, nguồn báo cáo và tổng hợp lịch sử hiện hành; không thay bằng bảng doanh số đơn hàng. Bảng theo nhân sự/ngày, tổng kỳ, giữ tiền tệ riêng, thiếu giá ghi tạm tính. Bấm số đơn/doanh số chuyển Quản lý đơn hàng với employee UUID, Team, ngày và các bộ lọc nguồn; backend vẫn giới hạn scope. Doanh số không gồm ship. CPQC, nguồn lịch sử và Xếp hạng giữ nguyên màn hình hiện hành. Bấm doanh số/số đơn chỉ điều hướng sang đơn đang lưu trong CRM theo UUID và ngày; không chuyển nguồn, không giả định đơn CRM đã bao phủ đủ tổng lịch sử Sheet.

## Kết nối nhân sự/page động — 05/11/2026

[ADR-0068](../decisions/0068-webcake-employee-connections.md) cho phép nhân sự chỉ chọn lại cấu hình API trên Webcake cho page mới. CRM tự nhận page và chủ kết nối; không thêm bước đăng ký/duyệt page. Giữ blacklist, nghi trùng, doanh số tiền hàng và bảng Thống kê hiện tại. Page chưa đủ sản phẩm/tiền tệ giữ chờ; không dùng giá/sản phẩm page thử làm mặc định.


## Doanh số Webcake VND — cập nhật được duyệt 06/11/2026

Theo yêu cầu trực tiếp, Thống kê quy đổi tiền hàng PHP bằng cấu hình FX hiện có của báo cáo combo: 404,1 VND/PHP, tỷ giá tạm tham chiếu ngày 31/10/2026; không phải tỷ giá thị trường cập nhật trực tiếp. Đơn nguồn giữ nguyên PHP và ship riêng. Không áp 90%/0,95, không sửa ledger hoặc quyết định đơn cũ. Tiền tệ chưa hỗ trợ giữ doanh số chưa đủ. API trả sales_fx; phiên bản báo cáo bao gồm quy tắc quy đổi để bảng đang mở tự đọc lại. CPQC và bố cục bảng không đổi.


## Combo sách EDU không bắt tên từng cuốn — duyệt 06/11/2026

Yêu cầu trực tiếp mới cho phép một lựa chọn combo sách rõ tiền hàng PHP và ship (kể cả miễn ship) được ghi nhận mà không cần tên từng cuốn. Quy tắc `edu-priced-selection-v2` giữ nguyên nhãn lựa chọn, đánh dấu `product_unidentified`; không tạo danh tính sách giả. Nhiều lựa chọn, giá mơ hồ hoặc tiền tệ mâu thuẫn vẫn giữ chờ. Quy định này thay điều kiện bắt tên sản phẩm đối với đúng trường hợp EDU trên; không mở rộng mặc định cho Team khác.

Blacklist và quyền vẫn kiểm tra trước ghi nhận. Khi chưa biết danh tính sách, đơn khác cùng SĐT chuẩn hóa/ngày trong tổ chức được giữ nghi trùng để xét, không tự coi các nhãn combo là sản phẩm khác. Đơn có tên sách cũng kiểm tra xung đột với combo chưa định danh. Khóa customer/day bảo vệ xử lý đồng thời; gửi lại vẫn dùng định danh page/mã đơn và không tạo khoản tiền thứ hai. Không thay quyết định đơn đã accepted.

Đơn chờ xử lý lại qua Review API `retry` với version và lý do, rồi worker áp dụng đầy đủ quy tắc. Kết quả kiểm thử và triển khai: [QA combo EDU](../archive/testing/webcake-edu-combo-20261106.md).


## Quản lý kết nối Webcake — duyệt 10/11/2026

Bổ sung theo yêu cầu trực tiếp: bảng Cấu hình API có nút bút cho CEO/Leader quản lý Team. Sửa nhãn hoặc xóa sau xác nhận ngừng nhận đơn mới; giữ đơn/doanh số, page và lịch sử. Thu hồi API cá nhân độc lập API Team, không tự đổi cấu hình bên Webcake. Không tự thực hiện xóa khi triển khai.

CRM có màn hình Kết nối Webcake theo mockup đã duyệt: gom page theo nhân sự, tìm tên/URL, xem lần nhận dữ liệu và lần nhận đơn được ghi nhận riêng. Danh sách dùng dữ liệu thật, phân trang; không coi page ít đơn là mất kết nối. Gắn page mới hướng dẫn chọn lại API hiện có trên Webcake; kiểm tra chỉ đọc bằng chứng CRM, không gửi form, gọi URL người dùng nhập, đổi chủ page hoặc tạo đơn thử. Chưa nhận webhook phải hiển thị chưa xác nhận.

API cá nhân và API Team hiện hành được phân biệt; API Team yêu cầu đúng mã Ads. CEO/Leader trong phạm vi quản lý được đọc cấu hình Team đã có; Ads chỉ đọc khóa cá nhân của mình theo quyền cũ. Quyền xem Team/Backoffice không mở quyền đọc secret. Không tạo khóa Team mới trong đợt này; cấp API cá nhân vẫn qua quy trình hiện có, giữ mốc chuyển nguồn và bảo vệ số Sheet. Không đổi đơn, doanh số, blacklist, lịch nhận đơn hoặc công thức báo cáo.

## Cấp cấu hình Webcake — 06/11/2026

CRM → Kết nối Webcake: tìm nhân sự → Cấp cấu hình → chọn ngày bắt đầu doanh số. CEO/Leader thực hiện trong phạm vi Team, Ads lấy cấu hình own đã cấp. Copy URL/header một lần và ánh xạ bảng trường vào cấu hình Webcake. Mỗi page mới chỉ chọn lại cấu hình với Hoàn thành form → Tất cả form. Không đăng ký page tại CRM; page tự nhận khi có webhook hợp lệ. Profile sách EDU và tiền PHP dùng chung theo Team, mỗi người có khóa riêng. Giữ nguyên UI Thống kê, dữ liệu trước cutover, blacklist và chống trùng. Không tự bật kết nối cho toàn bộ nhân sự chỉ vì mở màn hình.


## Doanh số gồm ship — 07/11/2026

**Đã chốt theo yêu cầu trực tiếp mới nhất:** doanh số đơn đã chấp nhận = tiền hàng + ship. Thống kê hiển thị VND với 398 VND/PHP do người dùng chỉ định; chi tiết giữ PHP và tách hai khoản. Thay quy tắc không gồm ship và tỷ giá 404,1 tại các mục lịch sử phía trên. Áp dụng khi đọc cả đơn đã lưu và đơn mới, không sửa số tiền nguồn hoặc quyết định đơn cũ; không hồi tố tổng lịch sử không có đơn nguồn. CPQC không đổi. Thiếu ship: tổng tiền đã biết là tạm tính, không xác nhận ship=0; miễn ship=0 là dữ liệu đầy đủ. Pending/excluded không cộng; gửi lại không tăng đơn hoặc tiền.

Bằng chứng kỳ vọng: 699 + 80 PHP = 779 PHP = 310.042 VND; 1.199 PHP miễn ship = 477.202 VND. Chi tiết xem tiền hàng và ship nguyên tệ. Freshness chứa phiên bản công thức và FX; phát công bố lại cho các kỳ Webcake đã có dữ liệu. Không migration, không tác động Sheet/Apps Script.

## Nhân sự Ads trên Thống kê — 09/11/2026

**Đã chốt:** Thống kê và xếp hạng Ads chỉ hiện vị trí Nhân sự chạy Ads; Nhân sự Test có bảng riêng trong ERP. HR/CEO chọn vị trí trong hồ sơ; trống không tự coi là Ads. Tổng Team vẫn giữ tiền của người không hiện dòng. Xem [ADR-0070](../decisions/0070-job-titles-and-ads-participation.md).

## Reload nhân sự/ngày — 09/11/2026

Đã chốt theo yêu cầu trực tiếp: Reload chỉ lấy tài khoản đã từng có campaign của Employee UUID trong snapshot đã công bố, giao với tài khoản hiện được cấp/khả dụng của Team. Đúng một ngày trong tháng hiện tại. Không tự quét toàn Team kể cả mode legacy missing; chưa biết nguồn trả trạng thái rõ ràng, không gọi Meta. Lịch nền hiện có tiếp tục phát hiện tài khoản mới; không mở lại tháng cũ.

Mỗi tài khoản chỉ công bố khi lấy đủ trang, qua đối chiếu; áp overlay nhân sự/ngày, lỗi giữ snapshot cũ (dòng của bản không còn được công bố được dọn theo ADR-0082). Không thay số đồng nghiệp, không cộng chồng, không cho snapshot cũ ghi đè mới. Lượt Reload mới không tái sử dụng snapshot cũ hơn thời điểm bấm. Tiến độ ghi nguồn đã biết, không đánh đồng hoàn tất Reload với coverage toàn Team. Lượt employee_day shared_scope cũ đang mở được dừng an toàn, giữ dữ liệu đã công bố và lịch sử. Không đổi lịch/rate limit/token/CPQC/doanh số/đơn.

Nghiệm thu: scope known-only/không nguồn/nguồn bị thu hồi; legacy missing không mở rộng; hai người chung tài khoản; nhiều trang/lỗi và số0 hợp lệ; thứ tự publication nền/Reload; retry/dedup/queued promotion; nguồn mới được nền tìm thấy và có ở Reload sau; quyền và tháng hiện tại. Đối chiếu tiền trước/sau bằng snapshot cùng phạm vi, tách kiểm thử giả lập khỏi kết quả Meta thật.


## Sửa đồng nhất báo cáo và công bố nhiều Team — 09/11/2026

Người dùng yêu cầu xử lý ba điểm chưa đạt của bài tải đa Team: Quảng cáo phải đọc cùng snapshot nhân sự/ngày với Thống kê; công bố bị khóa bận phải được thử lại và phục hồi; giảm CPU tính báo cáo tháng. Giữ nguyên CPQC, tỷ giá, số liệu đã công bố, quyền và giao diện. Chỉ kiểm thử trên bản sao, không triển khai app thật trong đợt này.

Cache chỉ tối ưu kết quả từ snapshot đã công bố, không thay việc xác minh quyền mỗi request. Theo ADR-0081, người đọc cả Team có cùng phạm vi dùng chung kết quả đã kiểm quyền Team; Ads bị giới hạn giữ khóa riêng. Coverage hoặc overlay mới phải tạo khóa cache mới; key và kết quả nhìn cùng snapshot database. Cache lỗi vẫn tính bằng đường đọc gốc. Doanh số/đơn Webcake không được giữ trong cache phép quy đổi Facebook.

Ngày 10/11/2026, người dùng yêu cầu tiếp tục đưa pha 80 Reload xuống dưới 5 giây và chạy đủ 30 phút trên bản sao. Cache trung gian CPQC và bảng chi phí được chia theo ngày: snapshot hoặc policy đổi ngày nào thì tính lại ngày đó, ghép kỳ theo thứ tự cũ. Không đổi nguồn, phép tính Decimal, tỷ giá, dấu vết snapshot, dữ liệu gốc hoặc phân quyền. Kết quả phải bằng đường tính không cache, kể cả thiếu ngày/tỷ giá và policy chọn campaign. Không triển khai app thật trong đợt kiểm thử.

## Đồng bộ Facebook trên VPS — 10/11/2026

Yêu cầu triển khai tiếp theo được duyệt riêng: chuyển bộ đồng bộ Facebook sang VPS đang chạy CRM, chỉ một nơi đọc nguồn; tắt bộ đồng bộ local và chống tự khởi động lại. Giữ dữ liệu hai nơi, không restore local đè VPS; kiểm tra chi phí mới bằng snapshot thật và đối chiếu tab Quảng cáo. Không đổi công thức, quyền, mapping hay lịch selective. Xem [ADR-0072](../decisions/0072-facebook-sync-vps-single-owner.md) và [vận hành](../operations/facebook-vps.md).

## Mapping sản phẩm — duyệt 10/11/2026

Webcake và campaign tham chiếu cùng sản phẩm báo cáo theo Team; không suy tên sách đầu tiên thành sản phẩm đại diện combo. Combo chưa rõ để chưa xác định, giữ nguyên tiền/đơn. Danh mục/alias không thay doanh số EDU và Tổng hợp MKT. Xem [ADR-0073](../decisions/0073-product-reporting-references.md) và [mapping còn thiếu](../operations/product-mapping.md).

Tổng hợp sản phẩm được triển khai thành tab chính riêng cạnh Tổng hợp MKT và Xếp hạng & hiệu suất. Bảng giữ tổng kỳ, đủ ngày và bốn chỉ số VND. Tab mã Ads lấy động từ vị trí/quyền ERP; Tất cả là Team trong phạm vi, chọn người giữ tổng Team riêng. Chưa xác định sản phẩm ở cuối và vẫn giữ tiền/đơn. Bấm doanh số/số đơn đến Quản lý đơn hàng đúng ngày/người/ProductReference; lịch sử không có đơn chỉ hiện số tổng đã lưu. Bấm CPQC mở campaign nguồn. Không thêm quyền sửa mapping trong giao diện.


## Webcake: thêm API và nhận diện page — 10/11/2026

CEO/Leader thêm cấu hình cá nhân hoặc Team trong phạm vi đang được phép; không xoay hoặc thay khóa cũ. Mỗi page hiện API lần gửi gần nhất và thời điểm, có lọc theo API hoặc Chưa xác minh. Không suy API từ nhân sự; số page bằng 0 không chứng minh cấu hình không được dùng. Giữ nguyên đơn, doanh số và CPQC.


## Kết nối theo Team — duyệt10/11/2026

Thay nhóm nhân sự bằng Team ERP đang hoạt động trong read scope, loại Backoffice bằng UUID cấu hình tại ERP. Một API dùng chung mỗi Team; đã có thì dùng lại. API cá nhân cũ vẫn hoạt động để chuyển dần. Nhận page theo credential Team; mã Ads chỉ để phân bổ. Page chưa có người được ghi vào Team, receipt chờ phân bổ; không gán Leader hoặc bịa doanh số. Phân bổ chưa có ledger chỉ bởi CEO/Leader; worker tiếp tục xử lý và báo cáo dùng nguồn Webcake hiện có, chống trùng, giữ số Sheet khi chưa đối chiếu overlap.

## Bổ sung lịch sử Webcake theo Team (10/11/2026)

Trong Kết nối Webcake, người có quyền cấu hình Team mở “Lấy đơn lịch sử”, kiểm tra tháng hiện tại rồi nhập đơn còn thiếu. Panel báo số nguồn đã đọc, đã có, có thể bổ sung và từng nhóm cần kiểm tra. Đọc đủ workspace không đồng nghĩa đủ doanh số Team. Không tự ghép nhân sự hoặc tiền tệ; không thay các ô Sheet và số cũ. Xem ADR-0065 và hợp đồng CRM.

## Nhận diện Ads form thật — duyệt 11/11/2026

Đọc trường `fields.radio.radio_input_3`, giữ tương thích `fields.radio.ads`. Trim/uppercase; nếu cả hai khác nhau, giữ kiểm tra. Không suy người từ tên page/khách. Tự gắn page chưa phân bổ chỉ khi mã được xác định duy nhất trong Team, nhân sự còn hợp lệ, các đơn chờ không mâu thuẫn và page chưa có ledger. Khôi phục đơn pending hiện có, không tạo lần giao giả, không đổi payload hay đơn đã công bố. Worker dùng cùng chống trùng, chuẩn hóa giá và publication hiện hành.

Người dùng duyệt dọn dữ liệu TEST/QA ở cả local và VPS sau backup, dựa trên manifest ID và bằng chứng đợt thử. Giữ mọi đơn thật, Sheet, CPQC, Employee UUID và credential Team đang dùng. Không xóa theo tên gần giống hoặc xóa dữ liệu nguồn bên Webcake.

## Nhập bù Webcake 01–10/11/2026

**Đã chốt:** người dùng yêu cầu lịch sử đơn thật EDU, tự nhận mã Ads từ radio_input_3, chống trùng, giữ CPQC và tỷ giá tháng 400, chưa nhân 90%. Lịch sử được nhập qua lượt kiểm tra riêng và vẫn hiện trong Báo cáo chi phí khi ngày đơn trước mốc bật kết nối. Page mới thuộc đúng Team/mã nhân sự có thể được nhận khi nhập; không thay chủ page đã có số liệu, không ghi đè đơn cũ hoặc tổng Sheet. Quyền nhận webhook không được coi là quyền đọc lịch sử Webcake. Phạm vi, thiếu nguồn và số còn giữ kiểm tra phải báo rõ.

## Giao diện báo cáo gọn — duyệt 11/11/2026

**Đã chốt về giao diện:** Báo cáo chi phí ưu tiên bảng, dùng header đen 40 px và menu trái ẩn/mở bằng nút. Ba tab chính là Tổng hợp MKT, Tổng hợp sản phẩm và Xếp hạng & hiệu suất. Hai tab đầu chọn Team/tháng để xem ngay, bỏ Xem theo, chọn tài khoản và panel Bộ lọc; MKT giữ chọn nhân sự, sản phẩm dùng dải mã Ads gọn với Tất cả và nút cuộn. Bảng chiếm chiều cao còn lại, giữ cột định danh/chỉ số/tổng kỳ và hàng tiêu đề/tổng khi cuộn; thanh kéo ngang luôn ở dưới bảng khi có tràn ngang.

Bảng gọn luôn hiển thị toàn bộ kỳ đã chọn; bỏ Hiển thị bảng và các lựa chọn cửa sổ 3/7 ngày. Coverage và phân trang chung một hàng mỏng phía dưới thanh kéo ngang; giữ cuộn dọc tự nhiên và bỏ thanh cuộn ngang tự nhiên trùng trong giao diện Chromium đã kiểm chứng. Tổng hợp MKT giữ Đồng bộ & tỷ giá để mở các thao tác đồng bộ, thu thập, tỷ giá và nhập dữ liệu theo quyền hiện có. Lịch sử nhập Excel mở từ menu trái có thể thu gọn, không chiếm hàng chân trang. Xếp hạng & hiệu suất giữ chức năng, nguồn tổng kết, mục tiêu và luồng nhập hiện hành. Đây là thay đổi trình bày; không sửa API, công thức, nguồn dữ liệu, tỷ giá nghiệp vụ hoặc phân quyền.

**Trạng thái:** đã triển khai frontend VPS ngày 11/11/2026, bản mới nhất `report-max-table-v2-20261111`; bảy kiểm thử cho phần UI sửa tiếp đạt và review kết luận ship. Lượt gọn ban đầu có 19 kiểm thử bundle production với API giả lập đạt. Kiểm tra chỉ đọc trong phiên đăng nhập EDU thật sau tải lại xác nhận bố cục mới và các giá trị tổng hiển thị được giữ nguyên trước/sau; không coi đây là xác nhận độ chính xác tài chính tổng thể. API, worker và database giữ nguyên. Xem [QA và triển khai](../archive/testing/crm-report-compact-qa-20261111.md), surface brief local trong `.impeccable/` (không đưa vào Git).


### Đính chính tỷ lệ ngày 11/11/2026

Yêu cầu mới nhất cùng ngày thay thế việc chặn toàn bộ tỷ lệ ngày theo `sales_scope_partial`: ngày có CPQC đủ nguồn cấu hình và doanh thu đang ghi nhận đủ giá/ship vẫn hiển thị %CPQC và màu. Đây là tỷ lệ trên số liệu hiện có, không chứng minh doanh thu đã về đủ. Tổng ngày gồm toàn bộ CPQC Team, kể cả khoản chưa phân bổ/người bị ẩn. Không ép tỷ lệ dưới 100%, không thay tiền/số đơn; không đổi điều kiện tổng kỳ và bảng hạng.

## Nhận diện Ads và duyệt nhóm Webcake — 11/11/2026

Theo [ADR-0074](../decisions/0074-webcake-order-ads-attribution.md), chỉ receipt mới sau khi bật cấu hình được đối chiếu Ad/Campaign với radio_input_3. Page chung Team không quyết định nhân sự của từng đơn. Cùng UUID tự ghi nhận; không có ID dùng radio hợp lệ trong Team. ID lỗi, sai quan hệ hoặc không xác minh được giữ chờ kỹ thuật, không suy thiếu ID. Không đổi nhân sự của đơn đã ghi nhận.

Cần kiểm tra giữ hai nhãn nghiệp vụ: **Lệch nhân sự Ads**, **Nghi trùng đơn**. Đơn có thể có cả hai. Nhóm cùng Team/page/ngày/campaign/cặp nhân sự và nhóm trùng, không gộp chỉ vì cùng tên sản phẩm. Duyệt một lần cho các đơn đã chọn, cho bỏ ngoại lệ; không áp quyết định cho đơn đến sau. Loại trùng không yêu cầu nhân sự; giữ đơn lệch phải chọn một trong hai căn cứ đã xác minh. Lỗi giá/khách/blacklist tiếp tục luồng bổ sung dữ liệu, không mở nhãn thứ ba cho đối chiếu Ads.


### Tổng hợp MKT: doanh số theo tài khoản xem — 11/11/2026

**Đã chốt bổ sung 12/11:** [ADR-0076](../decisions/0076-confirmed-sheet-history.md) cho phép lịch sử EDU 01–10/11 lấy đúng từ Sheet, giữ admin 100%/người dùng khác 90%. Nguồn Sheet đã nhân 90% phải đối chiếu tiền trước hệ số, không nhân hai lần. Ngày lịch sử thay ô báo cáo, không tạo đơn giả hoặc cộng trùng với live; ngày sau tiếp tục đồng bộ và tổng kỳ cộng linh hoạt. Thiếu căn cứ tỷ lệ hiện — thay cho 0,00%.

**Đã chốt (cập nhật 16/11/2026):** Tổng hợp sản phẩm, gồm tổng Team và tab từng nhân sự, cũng hiện 90% doanh số cho mọi người xem; số đơn và CPQC giữ nguyên. Xem [ADR-0075](../decisions/0075-mkt-viewer-sales-display.md).

**Đã chốt:** theo [ADR-0075](../decisions/0075-mkt-viewer-sales-display.md), theo cập nhật ngày 14/11/2026 mọi tài khoản, gồm admin và CEO, xem 90% tại Tổng hợp MKT/API trực tiếp. Màn hình hiện tại không có lựa chọn Sheet đã xác nhận. Không nhân vào dữ liệu lưu, không đổi số đơn/CPQC, không mở rộng sang sản phẩm, giá đơn hoặc KPI/thưởng. %CPQC và thứ hạng trong bảng dùng doanh số đang hiển thị.

## %CPQC luôn hiển thị — 12/11/2026

Theo xác nhận mới nhất của người dùng, thay các điều kiện ẩn tỷ lệ trong bảng Tổng hợp MKT: mọi ô nhân sự/ngày, tổng ngày, Team và tổng kỳ luôn hiển thị %CPQC. Khi có hai số tiền, dùng CPQC / doanh số đang hiển thị × 100, làm tròn hai số thập phân; không chặn bởi coverage, đối chiếu, giá chưa đủ hoặc bộ lọc tài khoản. Thiếu số tiền hoặc doanh số bằng 0 hiển thị quy ước 0,00%, có căn cứ qua tooltip; không ghi 0 vào nguồn. Giữ cảnh báo chất lượng dữ liệu, hệ số doanh số 90% cho mọi tài khoản (kể cả admin, cập nhật 14/11), màu và số tiền. Không thay quyết định nhận đơn, quyền, đồng bộ, xếp hạng hoặc KPI/thưởng.


## Sửa nhận diện sản phẩm và encoding được duyệt — 14/11/2026

Người dùng yêu cầu sửa bộ ghép sản phẩm, hợp nhất biến thể tên JUICE lỗi mã hóa, giữ nguyên doanh số/số đơn/CPQC và đối chiếu trên bản sao trước khi đưa VPS. Chỉ đổi lớp phân nhóm báo cáo, không sửa đơn, payload, snapshot hoặc lịch sử tiền.

- Đọc tên sách một cuốn sau `Buy 1 BOOK:` không bắt buộc ngoặc kép; nhận thêm mẫu `Buy COMBO: 1 BOOK...` và các tên sách được nêu rõ. Không chọn cuốn đầu làm sản phẩm đại diện.
- Với form sách có lựa chọn mua hàng, `radio_input_2` chứa tên thuần được đối chiếu catalog trong cùng Team như một căn cứ sản phẩm đại diện. Giá trị Buy trong trường này vẫn là lựa chọn mua, không phải tên thuần. Chỉ trường này đứng một mình không đủ. Tên sản phẩm tường minh là căn cứ chính; tên gói mua/ấn bản chỉ dùng dự phòng vì có thể khác tên đại diện. Không dùng cặp tên này để tự tạo alias toàn cục. Các trường sản phẩm tường minh mâu thuẫn nhau vẫn giữ chưa xác định. Tên chưa có catalog không tự fuzzy-match.
- Bổ sung catalog từ tên sách đầy đủ đã lưu bằng command `reconcile_products --source webcake`: mặc định dry-run, apply có actor/reason/audit và idempotency. Không đọc Meta/Webcake mới; không lấy tên page/khách hay mọi radio làm tên sản phẩm.
- Hậu tố campaign chỉ mở rộng grammar đã kiểm chứng: EDU kèm số, BÀI/P/ĐH/CAMP/NHÓM kèm số, ngày và các marker cũ; không cắt hậu tố bất kỳ.
- `product-reference-v2` phục hồi một lần encoding UTF-8 bị đọc nhầm cp1252/latin1 nếu round-trip khớp và dấu hiệu lỗi giảm, không bỏ ký tự. Khi biến thể lỗi trùng duy nhất tên chuẩn, Catalog trả chung UUID chuẩn và redirect UUID cũ khi lọc. Bản ghi nguồn và hai UUID catalog gốc vẫn giữ; không xóa lịch sử. Nhiều ứng viên chuẩn thì không tự chọn.
- Cache/freshness sản phẩm chứa phiên bản resolver, tránh trả kết quả cũ. Tổng Team/người/ngày phải giữ nguyên cả khi dịch chuyển tiền từ nhóm chưa xác định sang sản phẩm đúng. Admin vẫn 90% trong Tổng hợp MKT; không mở rộng policy sang báo cáo sản phẩm.

### Quảng cáo và điều hướng mã Ads — cập nhật 14/11/2026

- Quảng cáo dùng toàn bộ chiều rộng/chiều cao làm việc của shell thu gọn; menu CRM vẫn mở được. Bảng có Ngày, Sản phẩm, Nhân sự, Ghi chú, CPQC (VND), CP Ads và Tài khoản chạy.
- Ghi chú hiển thị `AGENCY` theo yêu cầu; không cập nhật ngược dữ liệu nguồn. CP Ads là tổng spend nguyên tệ (kèm currency), không phải tỷ giá; tỷ giá vẫn dùng trong tính CPQC. Tên tài khoản lấy từ cấu hình nguồn, không tạo tên từ số thứ tự.
- Chi tiết tách theo tài khoản/ngày/sản phẩm/nhân sự/tiền tệ/tỷ giá. Tổng báo cáo, quyền, dữ liệu EDU và nguồn đồng bộ không đổi.
- Nhánh lịch sử đã lưu trong CRM trả CP Ads và tên tài khoản từ dòng nguồn đã có. Nếu lịch sử không lưu tiền tệ thì không tự suy đoán USD; không truy cập lại Sheet để hiển thị.
- Các mã Ads là tab cùng hàng với Tổng hợp MKT, Tổng hợp sản phẩm, Xếp hạng & hiệu suất. Mã Ads mở Tổng hợp sản phẩm theo UUID nhân sự; chọn Tổng hợp sản phẩm trở lại tổng Team. Thanh cuộn ngang khi thiếu chỗ; không tải lại document khi chuyển tab.
- **Cập nhật 01/12/2026 (người dùng chốt):** mọi Team có hàng tab như EDU. Mỗi nhân sự Ads của Team theo sơ đồ ERP (không gồm Leader/quản lý/CEO; Team chia GG/FB thì theo khối) có một tab, xếp từ trái sang phải theo mã ERP tăng dần (MRE2 trước MRE10). Tên tab: mã Ads từ lịch sử chiến dịch, rồi mã duy nhất trong bảng Mã Ads của Team, chưa có thì tên ngắn (trùng tên ngắn trong Team thì tên đầy đủ). Danh sách dựng một lần từ context ERP khi mở trang, không hẹn giờ hay hỏi lại để đối chiếu; số liệu báo cáo giữ cách cập nhật cũ. Quyền xem không đổi.
- **Cập nhật 02/12/2026 ([ADR-0123](../decisions/0123-report-new-view-and-clean-theme.md)):** tab tên nhân sự không còn nằm trên hàng tab. Hàng tab còn Tổng hợp MKT và Tổng hợp sản phẩm; bấm tên nhân sự trong bảng để mở màn của người đó (cùng địa chỉ cũ), danh sách người nằm trong menu "Nhân sự" kèm nút ‹ ›. Báo cáo có nút Cũ / Mới, mặc định Mới: Tổng hợp MKT hiện mỗi người một dòng kèm Tình trạng (Tốt, Cần xem, Vượt ngưỡng theo ngưỡng %CPQC hiện hành; Ngừng 2 ngày); Tổng hợp sản phẩm và màn nhân sự hiện biểu đồ theo ngày và bảng sản phẩm theo tuần. Kiểu Cũ giữ nguyên bảng theo ngày. Không đổi cách tính số.

### Thông báo Cần kiểm tra — cập nhật 14/11/2026

- Không hiện mã lỗi nội bộ làm nhãn hoặc lựa chọn bộ lọc. Đơn chưa đọc được thông tin quảng cáo phải phân biệt với đơn đã đọc chiến dịch nhưng chưa xác định duy nhất nhân sự. Chi tiết nêu căn cứ cần đối chiếu và bước kiểm tra lại; không khẳng định nhân sự đã điền sai khi chưa có bằng chứng.
- `book_selection_missing` hiển thị “Chưa đọc được gói sách khách chọn”, không hứa hệ thống đang tự đọc lại. Hướng dẫn kiểm tra lựa chọn và cách Webcake gửi trường đó.
- Mã lý do API, trạng thái đơn, quyền xử lý và doanh số giữ nguyên. Việc đọc thông báo không tự duyệt hoặc xử lý lại đơn. Nhãn dài xuống dòng trong cột lý do.


## Tự động xử lý Cần kiểm tra — 18/11/2026 (ADR-0085)

Người dùng chốt ngày 18/11/2026. Cập nhật này thay thế phần duyệt tay đơn nghi trùng và việc đưa đơn blacklist vào hàng chờ ở các mục trên.

**Tự loại** (không ghi nhận, không cộng doanh số, ghi lịch sử "Tự loại"):
- Trùng khách hoặc trùng SĐT (cùng SĐT + sản phẩm + ngày): giữ đơn đến trước, loại các đơn sau.
- Không chọn sản phẩm nào.
- SĐT thiếu, sai định dạng hoặc ngoài 6–20 chữ số.
- SĐT trong blacklist.

**Còn chờ người xử lý:**
- Chưa nhận diện được Ads, tài khoản quảng cáo chưa cấp quyền, mã Ads trên form chưa khớp nhân sự. Các đơn này có thêm ô **Ghi nhận cho** để chọn thẳng nhân sự; sau khi chọn, hệ thống tự ghi nhận và cộng doanh số.
- Lệch nhân sự Ads vẫn duyệt theo nhóm.
- Có sản phẩm nhưng chưa mapping, thiếu họ tên, lỗi tiền tệ / giá / ERP giữ như cũ.

Đơn đang chờ từ trước được xử lý một lần bằng `auto_resolve_review` (xem trước bằng `--dry-run`). Giữ nguyên thiết kế giao diện. Đơn file Excel công ty dùng cùng luật trùng từ 18/11/2026 (mục dưới).

Bổ sung cùng ngày:
- Tài khoản quảng cáo chưa cấp quyền mà mã Ads trên form khớp đúng một nhân sự thì tự ghi nhận cho người đó (như Sheet).
- Đơn có lựa chọn mua mà CRM chưa đọc được thì giữ chờ, không coi là "không chọn sản phẩm".

## Lịch sử ba tháng và hàng chờ theo ngày — 14/11/2026

Đã chốt theo [ADR-0079](../decisions/0079-crm-history-window-review-days.md). Phạm vi xem CRM: Staff và Leader Team chỉ xem tháng hiện tại và hai tháng trước, theo giờ Việt Nam. CEO, Backoffice theo UUID cấu hình ERP và vai trò Kế toán không giới hạn lịch sử trong phạm vi Team đã được cấp. Không xóa dữ liệu hoặc đổi đồng bộ. Phần Cần kiểm tra chia theo ngày đã được thay bằng chia theo lý do (ADR-0086, mục dưới).

## Cần kiểm tra theo lý do và thanh làm việc Đơn hàng — 18/11/2026 (ADR-0086)

Đã chốt theo [ADR-0086](../decisions/0086-review-by-reason-and-address.md); người dùng duyệt mockup ngày 18/11/2026. Thay phần chia ngày của mục Lịch sử ba tháng và phần "giữ nguyên thiết kế giao diện" của ADR-0085.

**Thanh làm việc.** Quản lý đơn hàng chỉ còn một hàng:
- Tab bên trái: Đã ghi nhận · Cần kiểm tra · Đã kiểm tra.
- Bên phải: Team, ô tìm (mã đơn, khách, SĐT, địa chỉ, sản phẩm), nhân sự, Bộ lọc, Tải lại.
- Nút ••• chứa Nhập Excel, Blacklist, Xuất Excel, Lịch sử nhập, Thống kê số đơn.
- Team thành ô chọn thay cho hàng nút; quy tắc Team của mục 09/11 giữ nguyên (mặc định, Tất cả, đổi Team xóa nhân sự, Xóa lọc giữ Team).
- Bộ lọc mở ngày cho mọi tab. Giao hàng, sản phẩm, nguồn, sắp xếp chỉ ở Đã ghi nhận.

**Cần kiểm tra chia theo lý do.**
- Mỗi lý do một khối đóng/mở được; khối nhiều đơn hơn nằm trên.
- Trong khối, đơn mới nhất ở trên, ô thời gian ghi Hôm nay / Hôm qua / dd/mm và giờ.
- Đầu khối có số đơn trên toàn hàng chờ đã lọc, tổng tiền và câu hướng dẫn; mới tải một phần thì ghi "đã tải x".
- Dòng ghi kết luận riêng khi khác tên khối.
- "Kiểm tra lại cả nhóm" chỉ chọn sẵn các đơn; vẫn chọn lý do và xác nhận như kiểm tra lại nhiều đơn.
- Mọi thao tác cũ giữ nguyên: Ghi nhận cho, Kiểm tra lại, Sửa giá, Mapping sản phẩm, duyệt nhóm Lệch nhân sự Ads.

**Địa chỉ khách.**
- Hiện số nhà, đường và barangay / thành phố / tỉnh ở dòng đơn, chi tiết và nhóm lệch nhân sự.
- Tên vùng lấy từ bảng lưu sẵn, không hiện mã thô; khách không ghi số nhà, đường thì ghi rõ.
- Quyền xem như số điện thoại; đơn đối chiếu ngoài phạm vi vẫn bị che.

## File Excel công ty: chỉ nhận đơn đầu tiên — 18/11/2026 (ADR-0085)

Người dùng chốt: trùng SĐT + sản phẩm + ngày thì chỉ nhận đơn đầu tiên, cả với file Excel công ty.
- CRM đã có đơn cùng khóa thì dòng mới bị loại.
- Nếu chưa có, dòng đặt sớm nhất trong file được nhận, các dòng sau bị loại.
- Xem trước ghi "Bị loại" kèm lý do. Không còn đưa vào Cần kiểm tra.
- Dòng đã chờ từ trước được xử lý một lần bằng `auto_resolve_company_orders` (xem trước bằng `--dry-run`).

## Báo cáo chi phí theo thị trường — 18/11/2026 (ADR-0087)

Đã chốt theo [ADR-0087](../decisions/0087-cost-report-by-market.md); người dùng duyệt mockup ngày 18/11/2026.
- Tổng hợp MKT có nút **Philippines · Thái Lan · Malaysia** trước ô Team. Mỗi nút ghi số Team và tiền tệ. Chỉ hiện khi người xem đọc được từ hai thị trường trở lên; Leader một Team không thấy.
- Thị trường của Team suy từ thị trường của nhân sự trong Team (ERP). Team có nhân sự nhiều thị trường bị cảnh báo và chưa xếp vào thị trường nào.
- **Tất cả Team:**
  - Khối Tổng thị trường cùng mỗi Team một khối 4 chỉ số theo ngày, xếp theo doanh số.
  - Doanh số mỗi Team đã quy VND theo tỷ giá tháng của Team.
  - Bấm tên Team để xem từng nhân sự.
- Thị trường chỉ có một Team thì mở thẳng Team đó. Chưa có lựa chọn "Tất cả thị trường".

## Khối Ads trong Team — 18/11/2026 (ADR-0092)

**Sơ đồ khối:**
- Philippines: EDU, Trend GG, Trend FB.
- Thái Lan: Thái Lan GG, Thái Lan FB.
- Malaysia: Malaysia GG, Malaysia FB (người dùng sửa ngày 19/11/2026; trước đó để chung).

**Cách chia:**
- Sơ đồ Team trên ERP giữ nguyên; Trend Ads, Thái Lan và Malaysia chia khối, theo chức danh Ads Facebook / Ads Google.
- Ô chọn chỉ liệt kê khối, không có lựa chọn "Cả Team"; xem cả Team bằng "Tất cả Team" của thị trường.
- Từ 19/11/2026 (ADR-0094) số xếp theo Team → nền tảng → người: chi phí Facebook của Team vào khối FB, chi phí Google vào khối GG; đơn theo dấu click Facebook/Google trên link Ladipage, không rõ thì theo chức danh. Khối GG hiện "Chưa có nguồn Google" tới khi đồng bộ chi phí Google.
- Khối hiện ở Quảng cáo, Quản lý đơn hàng (cả Cần kiểm tra), Báo cáo chi phí, Tổng hợp MKT / sản phẩm.

**Quyền xem:**
- Leader xem và sửa cả hai khối.
- Người Test chỉ xem.
- Ads Facebook / Google chỉ xem khối của mình.

Trend Test và Sàn ẩn khỏi CRM, vẫn giữ trên ERP.

## Quy tắc CPQC theo tài khoản mới — 19/11/2026 (ADR-0097)

- Đổi token hoặc token được cấp thêm tài khoản thì tài khoản Facebook mới tự vào quy tắc CPQC của tháng, dùng đúng tỷ giá Leader/CEO đã điền trên CRM cho loại tiền đó. Không đoán tỷ giá: thiếu hoặc nhiều tỷ giá thì khung nguồn báo "N tài khoản chưa vào quy tắc CPQC".
- Google có bảng riêng cho CPQC và doanh số, không cộng lẫn với Facebook.

## Đơn Webcake theo mã Ads trong form và đọc combo ghi tự do — 19/11/2026 (ADR-0098)

- Đơn ghi cho nhân sự có mã Ads trong form, không xét quảng cáo thuộc ai (chiến dịch mang tên Leader cũng vậy). Form trống mã thì tự loại "form thiếu mã Ads": nhân sự Ads tự chịu mất đơn, giống Sheet. Mã không khớp ai thì đơn tự thử lại mỗi giờ cho tới khi ERP gắn mã.
- Combo không theo mẫu "Buy …" vẫn được nhận khi form có đúng một lựa chọn với giá PHP và ship rõ ràng. Tên sản phẩm lấy từ các tựa trong "…" hoặc <…>. Giá mơ hồ, thiếu ship hoặc hai lựa chọn có giá vẫn giữ chờ.
- SĐT giả (9 số cuối lặp một chữ số, hoặc 123456789) tự loại. Mỗi giờ CRM tự đối chiếu với API Webcake để nhập các đơn webhook không gửi về. Cần token đọc được mọi page và `WEBCAKE_AUTO_RECONCILE=1`.
- Mục tiêu: CRM thay Sheet, càng ít đơn phải kiểm tra tay càng tốt. Chi tiết tại [ADR-0098](../decisions/0098-webcake-auto-attribution-and-free-combo.md).

**Đã chốt bổ sung 23/11:** [ADR-0105](../decisions/0105-webcake-delivery-rejection-log.md) thêm tab "Nhật ký nhận đơn" trong Cấu hình kết nối › Team (CEO và Leader của Team). Tab chỉ liệt kê lượt Webcake gửi đơn mà CRM từ chối (quá 16.384 byte, sai khóa, nội dung không hợp lệ), kèm lý do và việc cần làm; đơn đã có lại trong CRM hiện "Đã bổ sung vào CRM". Đơn CRM đã nhận nhưng giữ theo quy định vẫn xem ở Đơn cần kiểm tra. Nhật ký không lưu thông tin khách, giữ 30 ngày. Cùng ngày bổ sung mục "Webcake chưa gửi": liệt kê số đơn Webcake bị khuyết (đơn Webcake đã tạo nhưng trang không gửi về CRM) để nhân sự Ads tra mã trên Webcake và gắn lại webhook; trang thiếu webhook là trách nhiệm của Ads. Mục "CRM từ chối" có cột riêng cho Team (kèm tên workspace Webcake do CEO đặt), Nhân sự Ads và Camp; không hiển thị "chưa rõ Team". CEO/Leader chọn số đơn Webcake chưa gửi và bấm "Lấy về CRM" để CRM đọc đúng các đơn đó bằng khóa đọc Webcake; đơn vướng quy định sang Đơn cần kiểm tra.

**Đã chốt bổ sung 26/11:** [ADR-0107](../decisions/0107-webcake-workspace-sweep-and-bulk-attach.md) thay tab "Nhật ký nhận đơn" bằng **Cấu hình chung** (workspace Webcake, khóa đọc chỉ ghi, công tắc Tự đọc đơn, tình trạng). Khi bật, CRM tự đọc đơn của mọi page trong workspace, không cần gắn webhook từng page; đơn đi qua đúng luật webhook và không nhân đôi đơn đã về. Nhật ký nhận đơn chuyển vào Quản lý đơn hàng → Cần kiểm tra thành hai nhóm lý do "Đơn chưa về CRM" và "Lượt gửi bị từ chối". Tiện ích Chrome được phép thêm kết nối CRM hàng loạt (chỉ thêm, thử 1 page trước).

**Đã chốt bổ sung 26/11:** [ADR-0108](../decisions/0108-every-team-same-automation.md): mọi Team chạy cùng một luật, Team mới chỉ cần điền token và khóa.
- **Facebook chưa có quy tắc CPQC**: tính campaign VIT × ô tỷ giá tháng của Team, như Google. Quy tắc CEO chốt vẫn thay mặc định.
- **Lịch đọc Facebook**: tự tạo khi nguồn có tài khoản.
- **Tỷ giá**: một ô cho mỗi loại tiền Team dùng (MYR, THB…). Thiếu ô thì báo, không đoán.
- **Đơn Webcake**: đọc mọi loại tiền khác VND bằng luật chung.
- **Khối GG**: tự bật khi Team có Google.
- **Danh mục sản phẩm**: danh mục đầu tiên tự tạo.

**Đã chốt bổ sung 27/11:** [ADR-0109](../decisions/0109-ladipage-form-orders.md): đơn form LadiPage vào CRM qua cùng URL và khóa Team với Webcake, đi qua cùng luật (mã Ads, trùng, blacklist, giá, tỷ giá). Ô LadiPage nằm trong Cấu hình kết nối → Doanh số cho mọi Team: số đơn và doanh số hôm nay theo page và theo nhân sự; page im lặng 3 ngày được đánh dấu.

**Đã chốt bổ sung 28/11:** [ADR-0112](../decisions/0112-manual-ad-cost-rows.md): màn Quảng cáo có **+ Thêm dòng** chi phí nhập tay (ngày, sản phẩm, nhân sự, số tiền, tiền tệ, tài khoản chạy, ghi chú). Dòng nhập tay cộng vào CPQC và Báo cáo, mang nhãn "Nhập tay". Leader/CEO quản lý mọi dòng của Team; nhân sự Ads chỉ dòng của mình.

**Đã chốt bổ sung 28/11 (người dùng duyệt mockup):** thanh lọc màn Quảng cáo có ô **Tìm**: lọc các dòng đã tải theo sản phẩm, nhân sự, ghi chú, tài khoản chạy hoặc "nhập tay"; không cần gõ dấu, gõ nhiều từ thì dòng phải khớp đủ các từ. Khi đang tìm, tổng đổi thành "Tổng tìm thấy". Chỉ là bộ lọc hiển thị, không đổi dữ liệu và không gọi API mới.

**Đã chốt bổ sung 28/11:** [ADR-0113](../decisions/0113-leader-adds-ad-accounts.md): Leader/CEO bấm **+ Thêm tài khoản** ở bảng tài khoản CPQC Facebook, dán ID; CRM đọc tài khoản bằng token Team, thêm hoặc bật lại, đưa vào quy tắc CPQC tháng và đọc bù từ đầu tháng.

**Đã chốt bổ sung 28/11:** [ADR-0116](../decisions/0116-connection-search.md): Cấu hình kết nối có ô Tìm cho Team đang mở: tài khoản quảng cáo (tên, ID), page (Webcake/LadiPage) và nhân sự (mã, tên, mã Ads); bấm kết quả mở đúng tab, nguồn và tô sáng dòng.
