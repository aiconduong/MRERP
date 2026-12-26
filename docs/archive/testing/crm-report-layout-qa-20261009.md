# Kiểm thử bố cục báo cáo CRM local — 09/10/2026

Trạng thái: **Đã cập nhật local; chờ feedback và nghiệm thu nghiệp vụ**. Phạm vi là tab Theo dõi bán hàng trong Thống kê; không đổi API/schema/phân quyền hoặc dữ liệu ERP/CRM.

## Thay đổi

- Bộ lọc bên trái thu gọn được; trên điện thoại ban đầu đóng, mở chuyển focus tới tiêu đề và đóng trả focus về nút.
- Chọn nhanh thời gian, chọn Team/nhân sự và lọc bổ sung nguồn/giao hàng. Áp dụng mới cập nhật query; URL hỗ trợ tải lại/Back/Forward.
- Bảng CPQC, giá trị đơn, số đơn và tỷ lệ CPQC/giá trị đơn. Header và tổng cộng giữ ở đầu vùng cuộn; tổng do API trả cho toàn bộ phạm vi lọc, không cộng lại theo trang.
- Nhóm nhân sự/Team/ngày; phân trang trình bày 5/10/25/50/100 dòng. Không chia chi phí chung cho nhân sự. Ads không có nút mở đơn đồng nghiệp.
- Hai mục định nghĩa và chỉ số giao hàng bổ sung đã được bỏ theo feedback cuối ngày 09/10 (xem phần điều chỉnh bên dưới). Tổng kết hiệu suất tháng giữ luồng riêng.

## Kết quả kỹ thuật

- Playwright: **7/7 pass** (4 bài mới trong `crm-report-table.spec.ts`, 3 bài shell hiện có). Kiểm tra lỗi/retry, missing/0, empty, preset tháng trước, bộ lọc áp dụng, tổng qua trang, ba nhóm tổng hợp, đi tới đơn, URL history/reload, Ads không có peer action, tab hiệu suất và focus/overflow mobile.
- Assertion shell cũ tìm thẻ metric được đổi sang dòng tổng cộng theo bố cục chủ sản phẩm đã duyệt; không bỏ test.
- Browser fixture chặn API bằng dữ liệu giả có tên người Việt; không seed hoặc ghi database đang dùng. Ngày preset được cố định 09/10/2026 trong bài kiểm thử.
- Capture desktop 1440×1000, tablet 1024×768, mobile 390×844, mobile mở lọc và dark desktop. Vùng bảng cuộn ngang độc lập, không làm trang rộng hơn viewport.
- Frontend build thành công; lint không có lỗi. Cảnh báo React effect/exhaustive-deps và cảnh báo bundle >500 KB còn tồn tại; không tuyên bố đã xử lý trong thay đổi này.
- Detector cho ba file UI thay đổi trả `[]`; đây không thay kiểm thử accessibility chuyên sâu.
- Chỉ rebuild/recreate dịch vụ frontend của Compose debug tại localhost:4173. Không rebuild backend/pilot, migration, reset/seed, push hoặc deploy VPS.

## Giới hạn

Dữ liệu screenshot là QA giả. Các bài UI không thay kiểm thử phân quyền server, tải/restore hoặc nghiệm thu dữ liệu kinh doanh. Backend không đổi trong đợt này. Bộ lọc nguồn/giao hàng chỉ áp dụng đơn; chi phí lọc ngày/Team/nhân sự. Giá trị đơn chưa phải doanh thu hoặc tiền đã nhận. API nhóm nhân sự chưa có Team nghiệp vụ/Leader từng dòng nên UI không tự suy luận từ Team hiện tại.

Ảnh và dấu vết kỹ thuật local nằm tại `.impeccable/review/crm-report-local-1009/` và `apps/mrerp/frontend/test-results/`; không có workbook HR thật hoặc credential trong báo cáo này.

## Review giao diện

Reviewer fresh `crm_report_local_finish_1009`: **ship**, không có material fix trong phạm vi toàn bộ năm capture đã cung cấp. Các khác biệt so với mockup (nhãn giá trị đơn và không suy luận Team/Leader từng nhân sự) được ghi là điều chỉnh theo dữ liệu API thực tế, không thay nghiệp vụ. Kiểm tra tài liệu repository: 124 Markdown đạt; `git diff --check` đạt.

## Điều chỉnh sau feedback: bảng lớn và toàn màn hình

Theo yêu cầu tiếp theo của chủ sản phẩm ngày 09/10: thu gọn tiêu đề và khoảng trống trên tab bán hàng, giảm chiều rộng thanh điều hướng/bộ lọc desktop, tăng vùng cuộn bảng. Bài kiểm thử đo ở 1440×1000: bảng bắt đầu trước y=310, rộng hơn 990 px và cao hơn 700 px (bố cục trước bảng bắt đầu khoảng y=387).

Nút Toàn màn hình mở riêng vùng báo cáo phủ cửa sổ ứng dụng; đây là chế độ xem trong app, không phải F11 của trình duyệt. Có Thoát toàn màn hình và Escape, giữ nguyên nhóm tổng hợp/trang/số liệu, khóa tương tác nền và trả focus khi đóng. Không cần thay quyền hoặc dữ liệu.

Playwright mới nhất: **8/8 pass** (5 bài bảng và 3 shell); bài fullscreen kiểm tra kích thước 1440×1000, trang đang xem/tổng giữ nguyên, Escape/nút đóng/focus, phục hồi cuộn nền và mobile không rộng hơn viewport. Capture mở và xác minh trong `.impeccable/review/crm-report-expanded-1009/`: năm trạng thái thường full-page và hai trạng thái fullscreen chụp viewport để tránh ghép hình fixed overlay với trang nền. Frontend build/lint đạt, detector `[]`. Chỉ frontend debug được rebuild/recreate.

Review bổ sung `crm_report_expanded_finish_1009`: **ship**, không có material fix trong phạm vi cả bảy capture. Mobile fullscreen có thể cuộn overlay để tới các nút phân trang dưới viewport.

## Điều chỉnh sau feedback: bỏ phần thừa và thử nhiều hàng

Bỏ hoàn toàn hai phần Cách tính & nguồn số liệu và Giao hàng & các chỉ số bổ sung cùng CSS không còn sử dụng. Giữ nhãn Giá trị đơn và các công thức hiện hành, không đổi API hoặc nghiệp vụ.

Nút Xem 60 hàng mẫu chỉ hiện ở frontend development. Chế độ này tạo 60 nhân sự giả với tên người Việt, nhãn Không lưu vào CRM, tham chiếu Team trong context đã được phép và số liệu minh họa riêng. Không ghi database hoặc phát sinh thao tác nhập; tên nhân sự giả không mở API đơn thật. Bộ lọc mẫu xử lý trong trình duyệt, không đổi URL/bộ lọc báo cáo thật. Trở về dữ liệu thật khôi phục báo cáo đang xem; tải lại hoặc đổi URL trở về dữ liệu thật.

Playwright mới nhất: **9/9 pass** (6 bài bảng và 3 shell). Bài mới kiểm tra hai phần đã bỏ, 60 hàng, phân trang 25/100 hàng, tổng 101.490.000đ CPQC và 471.450.000đ giá trị đơn giữ nguyên qua trang, chuyển về dữ liệu thật, không gọi thêm API báo cáo/đơn do dữ liệu mẫu, fullscreen và mobile. API bị chặn bằng fixture QA; không seed database. Frontend build/lint đạt với cảnh báo cũ; detector cho các file UI trả `[]` tại `tmp/crm-report-sample-detector.json`.

Capture tại `.impeccable/review/crm-report-sample-1009/` gồm desktop, tablet, mobile, mobile mở lọc, dark, fullscreen desktop/mobile và ba capture dữ liệu mẫu desktop/mobile/fullscreen. Chỉ dịch vụ frontend debug localhost:4173 được rebuild/recreate; backend, database, pilot và Tunnel không bị reset.

Fresh reviewer `crm_report_sample_finish_1009`: **ship**, không có material fix; đã kiểm tra năm capture bắt buộc và năm capture bổ sung. Đây là kết quả review trình bày và dữ liệu mẫu, không thay nghiệm thu nghiệp vụ hoặc kiểm thử backend.

## Điều chỉnh sau feedback: nhân sự theo từng ngày

Thêm lựa chọn Nhân sự × ngày trong Tổng hợp theo. Mỗi nhân sự có bốn dòng CPQC, Giá trị đơn, Số đơn và tỷ lệ; các ngày nằm ngang cạnh Tổng kỳ. Tên và chỉ số giữ khi kéo ngang, header và tổng giữ khi cuộn dọc; paging theo số nhân sự, tổng giữ toàn bộ kết quả. Kỳ từ một năm trở xuống hiện cả ngày không có hoạt động; kỳ dài hơn một năm chỉ hiện ngày có dữ liệu và có nhãn giải thích. Không đổi định nghĩa giá trị đơn/thanh toán. Mẫu 60 người có dữ liệu giả rải trên chín ngày, giữ tổng kỳ cũ.

CRM server thêm nhóm `employee_date` từ cùng queryset/bộ lọc/authorization hiện hành. API cộng tiền Decimal và đếm đơn một lần trước join dòng sản phẩm; không trả thông tin khách hoặc đơn chi tiết. Client dùng tổng ngày do server trả, không cộng tiền thật bằng float. Không mở thêm scope Ads; chi phí chung giữ nhóm riêng.

Backend PostgreSQL QA cô lập: **50/50 pass**, gồm hai bài mới kiểm tổng/ngày, nhiều sản phẩm, ngày chỉ có chi phí, missing/0, chi phí chung, lọc ngày, scope Ads/Leader, redaction và phiên không hợp lệ. Lần kiểm tra SQLite ban đầu có hai lỗi precision Decimal lớn trong test cũ và năm bài concurrency skip; đã chạy lại đầy đủ trên PostgreSQL QA thành công, không sửa assertion để bỏ qua lỗi. Không seed/reset/migrate database đang dùng.

Frontend **10/10 Playwright pass** (7 bảng + 3 shell), gồm nhân sự × ngày, header đủ ngày, bốn chỉ số, missing/0, tổng qua paging, 60 nhân sự mẫu, cuộn ngang giữ chỉ số, fullscreen và mobile. Lint/build đạt với cảnh báo cũ; OpenAPI validation và migration drift đạt trên QA. Detector `[]` tại `tmp/crm-report-daily-detector.json`. Capture ở `.impeccable/review/crm-report-daily-1009/` gồm trạng thái thường và bảng ngày desktop/cuộn ngang/fullscreen/mobile.

Local debug cập nhật frontend và CRM backend; không migration hoặc thay database/media/pilot. Worker/Beat không đổi vì không có job mới. Không push/deploy. Nghiệm thu nghiệp vụ vẫn chờ feedback.

Fresh reviewer `crm_report_daily_finish_1009`: **ship**, không có material fix trong bảy capture được cung cấp, gồm năm trạng thái bảng ngày và hai trạng thái thường. Đã sửa một assertion mobile đo theo viewport trong khi bảng nằm dưới màn hình thành kiểm tra vị trí ngang trong vùng bảng; kiểm thử cuộn và giữ chỉ số vẫn được thực hiện. Kiểm tra tài liệu 124 Markdown và whitespace đạt.

## Feedback cuối: xóa Nhân sự × ngày

Chủ sản phẩm bác bố cục này và yêu cầu xóa. Đã bỏ lựa chọn, component CRMReportDaily và toàn bộ CSS của bảng ngày; ba chế độ Nhân sự, Team, Ngày và bộ lọc hiện có được giữ. Nhóm employee_date tại API không bị xóa để tránh thay contract tương thích; không còn giao diện sử dụng nhóm này. Các kết quả review bảng ngày phía trên là lịch sử, không thể hiện nghiệm thu hiện tại. Bài E2E bảng ngày được thay bằng kiểm tra yêu cầu mới: chỉ ba lựa chọn và không có bảng ngày ở dữ liệu thật hoặc mẫu. Frontend build đạt; chỉ frontend debug được cập nhật, không sửa database hoặc pilot.

Kiểm tra sau xóa: **10/10 Playwright pass**, gồm assertion chế độ đã xóa không xuất hiện, ba chế độ cũ, fullscreen, mẫu 60 người, điều hướng và mobile. Kiểm tra tài liệu 124 Markdown và whitespace đạt.

## Feedback cuối: chọn nhân sự bằng dropdown

Bỏ ô Tìm nhân sự và state tìm kiếm; chỉ giữ dropdown Nhân sự hiển thị tên/mã ERP trong phạm vi được phép, theo Team đang chọn. Đổi Team xóa lựa chọn người cũ. Chọn người rồi Áp dụng gửi UUID, không nhận tên nhập tự do. Mẫu 60 người dùng cùng dropdown và bộ lọc riêng, không ghi database. Frontend build và kiểm tra tài liệu đạt; local frontend đã cập nhật.

Sau điều chỉnh dropdown: **10/10 Playwright pass**, gồm chọn người thật gửi UUID trong query, ô nhập tự do không tồn tại và chọn một người mẫu cho đúng một hàng. Không đổi API/phân quyền hoặc database.

## Dữ liệu mẫu có giá trị mỗi ngày

Theo yêu cầu tiếp theo, 60 nhân sự giả đều có CPQC, giá trị đơn và số đơn dương trong tất cả 31 ngày tháng 10/2026; các số thay đổi theo ngày. Chọn một Nhân sự và chế độ Ngày để thử. Tổng mẫu 01–09/10 hiện là 287.714.000đ CPQC, 1.377.000.000đ giá trị đơn và 3.240 đơn; tổng minh họa cũ trong các phần lịch sử đã được thay thế. Không ghi database hoặc khôi phục bảng Nhân sự × ngày. Frontend build đạt và local frontend đã cập nhật.

Kiểm tra sau cập nhật mẫu: **11/11 Playwright pass**, gồm chọn nhân sự mẫu đầu/cuối danh sách và xác minh đủ 31 hàng ngày, cả ba giá trị đều dương; kiểm tra hồi quy bộ lọc, paging, fullscreen và mobile đạt.


## Mẫu dùng nhân sự hiện có, lọc ngày và tháng

Theo feedback Nguyễn Hải Yến có cùng tổng ngày 01/10 và tháng 10, xác minh dữ liệu CRM local hiện chỉ có một đơn 450.000đ và một khoản chi 65.000đ cho người này, đều ngày 01/10. Không sửa hoặc thêm vào dữ liệu đã nhập. Đã đổi mẫu hiển thị để giữ nhân sự trong context ERP được phép và thêm người giả nếu cần đủ 60 hàng. Mọi người trong mẫu có số liệu dương thay đổi trên 31 ngày tháng 10. Nút đổi thành Xem số liệu mẫu; có nhãn Số liệu giả, không lưu vào CRM. Query sample=1 chỉ development giữ chế độ, người và kỳ qua tải lại/Back/Forward; báo cáo mẫu không gọi API báo cáo hoặc mở đơn thật. Tắt mẫu tải báo cáo thật theo cùng bộ lọc.

Kiểm tra: **12/12 Playwright pass** (9 báo cáo + 3 shell). Bài hồi quy Nguyễn Hải Yến dùng context giả, xác minh giá trị ngày 01/10 là 3.600.000đ và cả tháng 85.950.000đ, tổng tháng bằng cộng 31 hàng ngày, tải lại/Back giữ đúng kỳ. Capture `.impeccable/review/crm-report-daily-1009/hai-yen-sample-month.png`. Frontend build đạt; lint đạt với cảnh báo hiện có về effect, build còn cảnh báo bundle lớn. Chỉ frontend debug được rebuild/recreate; không ghi database hoặc thay pilot.
