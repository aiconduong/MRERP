# Tuyển dụng công khai và đánh giá KPI

Source of truth cho phần mở rộng theo ADR-0017 và ADR-0018. Trạng thái: Implementation hoàn tất / Chờ nghiệm thu sản phẩm. Ưu tiên trước ASSETCONTROL–MKTLogin; tích hợp đó giữ trạng thái thiết kế.

## Tuyển dụng

Leader tạo/sửa bản nháp trong Team, gửi duyệt. HR/CEO cũng dùng draft → pending → approved/rejected; approved tự xuất bản. Nội dung bắt buộc khi gửi: vị trí, số lượng, địa điểm, hình thức làm việc, mô tả, yêu cầu, quyền lợi, hạn nộp và lý do nội bộ. Nội dung đã gửi không sửa trực tiếp. Tin hết hạn không nhận hồ sơ; Leader/HR/CEO đóng tin. Tin legacy không có published_at vẫn nội bộ.

Public application theo [ADR-0050](../decisions/0050-public-jd-and-minimal-application.md): form chỉ có họ tên và một CV PDF/DOC/DOCX tối đa 10 MB, kèm consent bắt buộc. Không yêu cầu email/điện thoại hoặc giới thiệu; API giữ các trường cũ tùy chọn để tương thích, hồ sơ không có liên hệ lưu rỗng. Không tự trích xuất thông tin trong CV. Không trả Candidate UUID hoặc thông tin trùng hồ sơ. CV lưu private; public route không có endpoint tải. Candidate rejected ẩn danh sau sáu tháng, xóa CV và introduction.

Leader có liên hệ/CV và pipeline trong Team đang lãnh đạo; HR/CEO toàn công ty; Staff không có Candidate API. Convert Employee chỉ HR/CEO. Public DTO không trả lý do nội bộ hoặc requester.

**Đã chốt 03/10/2026 theo [ADR-0022](../decisions/0022-short-recruitment-pipeline.md):** pipeline gọn `Mới → Sàng lọc → Phỏng vấn → Đã tuyển`, có thể `Từ chối` từ các bước đang xử lý. Không có bước Đề nghị mới. Nhu cầu nằm trong tin tuyển, không có quy trình nhu cầu/kế hoạch riêng. `Kế hoạch sử dụng nhân sự` là nội dung nội bộ tùy chọn trong bản nháp: dự kiến người này làm việc gì, phụ trách phần nào và mục tiêu gì; không xuất hiện trên tin công khai. Việc HR/CEO duyệt và xuất bản tin giữ nguyên.

### Bố cục tuyển dụng C — duyệt 05/10/2026

Người dùng chọn mockup C: bỏ phần giới thiệu lớn, chỉ giữ hai tab `Ứng viên` và `Tin tuyển`. Màn hình ứng viên mặc định có ba cột `Mới`, `Sàng lọc`, `Phỏng vấn`; kết quả `Đã tuyển` và `Từ chối` xem riêng qua bộ lọc trạng thái. Tìm kiếm, vị trí và Team áp dụng cho cả bảng lẫn số lượng từng cột. Form thêm ứng viên chỉ mở khi bấm nút.

Chọn một ứng viên mở khung bên phải trên desktop, gồm liên hệ, CV, lịch/ghi chú, lịch sử và hành động theo quyền. Trên màn hình hẹp, chọn giai đoạn để xem một cột; chi tiết thay bảng và đóng để quay lại ứng viên. Tin đã duyệt và bản nháp/chờ duyệt nằm trong tab Tin tuyển. Đây là thay đổi bố cục; không thay bước duyệt, chuyển trạng thái, quyền CV hoặc quyền chuyển thành Employee.

## Đánh giá

Mỗi Employee một phiếu mỗi tháng; probation/official đủ điều kiện, không tự đánh giá. Leader nhập KPI, mô tả, weight, completion và comment. Tổng weight 100, có completion từng KPI và nhận xét tổng mới được chốt. Điểm = tổng(weight × completion)/100, Decimal HALF_UP hai số.

Draft chỉ Leader Team chỉnh; finalized nhân sự nhìn thấy và acknowledge kèm phản hồi tùy chọn. HR/CEO đọc toàn công ty, mở lại bắt buộc lý do. Reopen giữ snapshot cũ, xóa điểm/feedback hiện hành và yêu cầu chốt/xác nhận mới. Snapshot giữ lịch sử phản hồi. Không sửa snapshot. Mọi ghi phiếu dùng version, stale trả 409. Staff không xem draft; HR/CEO không chấm nếu không có capability Leader và scope được cấp riêng.

Team lưu trên phiếu là lịch sử; quyền Leader yêu cầu Employee vẫn ở Team đó. Task theo tháng hạn hoàn thành chỉ tham khảo, giao với ACL Task hiện hành. Không suy rộng quyền xem Task cho HR.

### Thu gọn thao tác Leader — 17/10/2026

Phiếu tách hai bước Đặt KPI / Đánh giá. Đặt KPI chỉ hiện tên và trọng số; mô tả mở qua Chi tiết. Đánh giá hiện mức hoàn thành, điểm và nhận xét tổng kết. Chuyển bước giữ nội dung đang nhập, không tự lưu hoặc chốt. Mô tả, công việc tham khảo, lịch sử và ghi nhận đóng góp thu gọn mặc định. Nút đóng và thao tác lưu/chốt luôn có thể tiếp cận khi cuộn. Giữ nguyên công thức, quyền và kiểm tra version phía server.

Yêu cầu cộng/trừ điểm từ performance và chấm công chưa có bảng mức điểm, giới hạn hoặc điều kiện miễn trừ. Chưa tự động điều chỉnh điểm, sao hoặc lương; phần chính sách cần chốt theo OD-13 trước khi hiện thực.

## Ngoài phạm vi

Payroll, tự chấm từ Task, thưởng/thăng chức, đăng Facebook/TopCV, email/SMS, máy chấm công và MKTLogin.

## Luồng Leader chọn nhân sự

Leader thấy danh sách toàn bộ nhân sự đủ điều kiện trong Team phụ trách kể cả khi chưa có phiếu tháng. Có tìm theo tên/mã và lọc Team. Chọn nhân sự mở ngay mẫu KPI; chỉ tạo phiếu ở lần Lưu nháp/Chốt đầu tiên. CEO/HR vẫn chỉ xem và mở lại.

### Bố cục đánh giá C — duyệt ngày 22/10/2026

**Đã chốt:** thay bố cục B và luồng hai bước bằng phương án C trong [mockup đã duyệt](../../prototype/performance-compact-review/README.md). Desktop có danh sách nhân sự hẹp bên trái, phiếu gọn bên phải; tìm tên/mã, Team, tháng và trạng thái ở trên. Màn hình hẹp chỉ hiện danh sách hoặc phiếu, Đóng trở về danh sách.

Phiếu chia ba tab KPI / Thưởng–Phạt / Tổng kết. KPI mặc định chỉ đọc, chọn Sửa để nhập tên, trọng số, mức hoàn thành; chi tiết chứa mô tả/nhận xét và xóa, có thêm KPI và sao chép tháng trước. Phiếu mới mở ở chế độ sửa. Điểm tạm tính luôn hiện; điểm đã chốt lấy từ server. Tổng kết chứa nhận xét, Task tham khảo, lịch sử, xác nhận và mở lại theo quyền. Lưu nháp/Chốt giữ nguyên điều kiện, version và cảnh báo mất thay đổi.

**Chưa quyết định:** mức, điều kiện và giới hạn thưởng/phạt điểm hoặc tiền. Hai phần Điểm và Tiền tách riêng, hiện “Chưa cấu hình”; không áp dụng số minh họa từ mockup, không thay công thức KPI hoặc phát sinh giao dịch tiền. Ghi nhận đóng góp hiện có vẫn theo ADR-0020 và không tự cộng điểm/tiền. Duyệt bố cục không đồng nghĩa nghiệm thu toàn bộ nghiệp vụ hay duyệt chế tài.

## Nâng cấp demo 06/10/2026

**Đã chốt theo [ADR-0021](../decisions/0021-hr-demo-half-day-and-workflow.md):** KPI do Leader tự đặt, không triển khai bộ mẫu công ty; sao chép tên/mô tả/trọng số tháng trước của cùng nhân sự trong scope, completion và comment được bỏ trống, chỉ lưu khi Leader chọn lưu/chốt. Thêm lịch sử các tháng và thông báo chốt/mở lại/xác nhận.

Tuyển dụng có xem trước nội dung công khai, tìm/lọc vị trí/Team/trạng thái/ứng viên, lịch sử pipeline và lịch phỏng vấn đơn giản. Lịch dùng thời điểm có timezone, UI nhập theo múi giờ thiết bị; tên người phụ trách nhập tự do, không cấp thêm quyền. Người quản lý pipeline sửa lịch/ghi chú khi hồ sơ chưa kết thúc, có version chống ghi đè; audit không lưu nội dung ghi chú. Lịch/ghi chú được xóa khi ẩn danh sáu tháng. Chỉ notification nội bộ, không email/SMS/Calendar connector. Careers vẫn local, chưa mở Internet.

## Gia hạn tin tuyển - 17/10/2026

**Đã chốt theo yêu cầu người dùng:** tin hết hạn/đã đóng không hiện link công khai; vẫn xem nội dung nội bộ theo ACL. Leader trong Team và HR/CEO có quyền quản lý tin được chọn hạn mới để gia hạn và mở lại tin đã được duyệt/xuất bản. Giữ slug, nội dung, hồ sơ và lịch sử; không tự gia hạn tin nào. Hạn mới từ hôm nay và sau hạn cũ. Tin nội bộ chưa xuất bản không dùng gia hạn để bỏ qua duyệt.

## Yêu cầu tuyển gọn — 23/10/2026

Theo ADR-0042, chọn vị trí từ JD trong Tài liệu để gắn JD Lark tự động. Form chính: vị trí, số lượng, hạn, lý do; Team duy nhất tự chọn. Phần bổ sung đóng mặc định. JD liên kết thay nhập lại các trường nội dung khi gửi; không sao chép text từ Lark. HR vẫn duyệt, cần kiểm link ứng viên đọc được.


### JD toàn văn và form tối giản — 23/10/2026

Baseline trước phản hồi giữ layout: ADR-0042 dùng bản sao toàn văn JD, bỏ lý do, hạn nhận và nút Lưu nháp. Form còn Team, vị trí, số lượng, xem trước và Gửi duyệt; tin JD mới nhận hồ sơ tới khi đóng, hạn các tin cũ giữ nguyên. **Được thay tiếp ở ADR-0050 bên dưới:** dùng chính JD nguồn, không bắt buộc text-copy; không tự xuất bản hoặc viết lại nội dung nguồn.

### Bố cục tin công khai — 23/10/2026

Theo phản hồi tiếp theo ở [ADR-0050](../decisions/0050-public-jd-and-minimal-application.md), thay bố cục text hai cột bằng **chính JD gốc của HR**, giữ ảnh, logo, bảng, định dạng và layout. Dùng khung xem Lark toàn chiều rộng từ URL đã duyệt; không viết lại bằng HTML ERP. Nội dung hiện hành do HR quản lý ở nguồn, snapshot text giữ cho tương thích/truy vết. Thanh công cụ chỉ có Tất cả vị trí, Mở JD gốc và Ứng tuyển; form Họ tên/CV nằm dưới JD, consent ngắn nằm riêng. Nếu nguồn không hiển thị được, vẫn mở được link gốc và dùng form ERP. Không thay quyền chia sẻ nguồn hoặc luồng duyệt/xuất bản.

Form tạo tin chỉ cần chọn JD nguồn hợp lệ, Team và số lượng, không yêu cầu có bản sao chữ hoặc tự nhập lại mô tả. Xem trước cũng mở JD gốc; không soạn lại layout trong ERP. Đến bước duyệt vẫn kiểm quyền, scope/tình trạng tài liệu và trạng thái yêu cầu; tin cũ không gắn JD giữ quy tắc trước đó.

### Bản thử JD tĩnh — 23/10/2026

Theo [ADR-0052](../decisions/0052-local-static-jd-trial.md), thử riêng một JD tại local bằng HTML/CSS và ảnh lưu cùng trang, giữ nội dung/định dạng HR và box Họ tên/CV. URL thử riêng dùng API ứng tuyển hiện tại, không tự xuất bản thêm tin hoặc chuyển các JD khác. Đo dung lượng và tải mới trên desktop/mobile; lưu bản thật ngoài Git. Bản thử là snapshot cần xuất lại khi HR sửa nguồn, chưa thêm luồng HR tự cập nhật phiên bản.

### Áp dụng JD tĩnh vào tin ERP — 26/10/2026

Danh sách tin đã duyệt chỉ hiển thị thông tin tóm tắt và liên kết **Xem tin tuyển dụng** khi server xác nhận tin còn công khai; bỏ khung toàn văn “Xem nội dung nội bộ” trong mỗi tin. Nội dung JD đầy đủ nằm ở trang tin. Thao tác gia hạn/đóng tin và dữ liệu nội bộ/API giữ nguyên.

Theo [ADR-0053](../decisions/0053-static-jd-on-erp-careers.md), áp dụng bản JD đã thử vào đúng `/careers/{slug}` tại 4173. Giữ layout/chữ/ảnh HR và box Họ tên/CV/consent, API/pipeline hiện hành. Trang không tải ứng dụng ERP hoặc Lark. Máy chủ kiểm tra API ERP trước khi trả trang và từng asset; đóng tin/hết hạn/ẩn hoặc đổi nguồn bị chặn, API lỗi không trả bản JD cũ. [Vận hành và cập nhật bản tĩnh](../operations/static-careers-local.md).

### Thư viện 26 JD và tin mới — 26/10/2026

Theo [ADR-0054](../decisions/0054-static-jd-catalog-for-new-openings.md), chuẩn bị bản tĩnh của toàn bộ 26 JD company đang hoạt động. Tin gắn một JD trong thư viện sau HR duyệt tự dùng đúng layout/ảnh/chữ HR và box Họ tên/CV/consent, không cần cài riêng theo slug. Không tự tạo hoặc duyệt thêm tin từ Documents.

Xem trước khi tạo tin cũng dùng bản tĩnh trong ERP, chỉ hiện JD; không nhúng Lark. Gửi duyệt và duyệt tin mới gắn JD cần template hợp lệ ở server; thiếu bản tĩnh hiển thị “JD chưa có bản tĩnh.”. Tin legacy không gắn JD giữ quy tắc riêng. Thêm hoặc sửa JD nguồn cần xuất bản tĩnh có chủ đích trước khi dùng; chưa tự đồng bộ thay đổi Lark hoặc xây trình soạn JD.

## KPI mốc tháng — 23/10/2026

Theo [ADR-0051](../decisions/0051-monthly-kpi-milestones.md): nhân sự chọn mốc doanh số trừ CPQC, Leader Team duyệt/trả lại. Thưởng dùng bậc thực đạt (100/130/210/300/400/500/600 triệu → 3/3,5/4/4,5/5/6/6,5%) nhân toàn bộ thực đạt; dưới 100 triệu thưởng 0. Mốc đăng ký chỉ dùng so đạt/chưa đạt. Nguồn projection API trực tiếp của Thống kê, không cộng CPQC Sheet. Thiếu nguồn hoặc tháng chưa kết thúc phải ghi tạm tính, thiếu giá trị là null. Không phát sinh payroll hoặc tự giảm lương 85%, không chế tài/nghỉ việc. Giữ luồng đánh giá cũ.

### Thu gọn mốc KPI và thông báo — 03/11/2026

Chọn mốc bằng một trường, ghi chú/cách tính/kết quả chi tiết thu gọn. Danh sách Leader ưu tiên chờ duyệt; lý do trả lại chỉ mở khi yêu cầu chọn lại. Đăng ký/gửi lại gửi thông báo cho Leader hiện hành có quyền duyệt; duyệt/trả lại gửi thông báo cho nhân sự kèm tháng và lý do. Chỉ thông báo nội bộ; giữ công thức, trạng thái và phân quyền.

## Kết quả tháng gọn — xác nhận 03/11/2026

Đánh giá nhân sự mặc định mở Kết quả tháng; mỗi nhân sự một dòng với thực đạt, thưởng tạm tính, mốc và trạng thái. Chưa đăng ký vẫn hiển thị số nguồn hiện có; không tự tạo đăng ký. Phiếu đánh giá cũ và lịch sử giữ ở tab riêng. Chi tiết mở khi chọn Xem; duyệt/trả lại giữ quyền và version hiện hành. Không thêm diễn giải lặp trên thanh công cụ, không đổi công thức thưởng hoặc payroll.

### Phạm vi nhân sự Ads — 03/11/2026

Theo xác nhận người dùng: Ngô Thế Anh là Leader EDU, không tham gia đăng ký KPI hay danh sách/xếp hạng Ads. Dùng danh sách UUID cấu hình ADS_EXCLUDED_EMPLOYEE_UUIDS, không suy ra mọi Leader đều bị loại. Chỉ lọc dòng cá nhân; CPQC/doanh số lịch sử vẫn thuộc tổng Team. Không thay quyền Leader, mapping campaign hoặc dữ liệu gốc. Thứ hạng còn lại tính lại, giữ đồng hạng.
