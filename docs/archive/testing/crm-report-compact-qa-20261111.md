# QA giao diện báo cáo gọn — 11/11/2026

Phạm vi: bố cục đã được duyệt tại Báo cáo chi phí. Giữ API, dữ liệu, công thức, quyền và worker hiện tại; tham chiếu [yêu cầu CRM](../../product/crm-requirements.md) và [tiêu chí nghiệm thu](../../testing/crm-acceptance.md).

## Kết quả

- TypeScript/Vite build đạt; lint các component mới đạt.
- 19 kiểm thử Playwright đạt trên bundle được phục vụ từ tên miền production, với toàn bộ API nghiệp vụ giả lập trong trình duyệt. Không đăng nhập hoặc ghi dữ liệu thật.
- Kiểm tra chuyển Team, đổi tháng và giữ/xóa lựa chọn nhân sự phù hợp; dải nhân sự sản phẩm; sidebar; toàn màn hình/Escape; cuộn ngang và cột cố định trên desktop/mobile.
- Kiểm tra tổng tiền không đổi khi chuyển khoảng ngày, tỷ lệ CPQC và màu ngưỡng, ngày thiếu dữ liệu, phân trang, trạng thái lỗi, yêu cầu chậm không ghi đè kết quả mới, nguồn CPQC và cập nhật phiên bản dữ liệu.
- Kiểm tra Quảng cáo giữ chi phí/lọc tài khoản/phân trang và đồng bộ; mở chi tiết đồng bộ, yêu cầu đúng kỳ hiện tại và giữ giới hạn cập nhật tháng đã khóa.
- Reviewer Impeccable: **ship** cho bố cục sản phẩm; bản sửa kích thước MKT được xác nhận resolved trên desktop/mobile. Detector chỉ báo nhầm border active tab, vốn có `border-radius:0`.
- `python scripts/check_docs.py` và `git diff --check` đạt.

Các spec: `report-compact.spec.ts`, `product-summary.spec.ts`, `crm-selected-period.spec.ts`, `crm-ads-ledger.spec.ts`, `crm-advertising-workspace.spec.ts` trong `apps/mrerp/frontend/e2e/`.

## Triển khai và giới hạn xác minh

Đã triển khai riêng frontend VPS bằng image `mrerp-frontend:report-compact-20261111`, kế thừa runtime `blacklist-list-20261111`. Tên miền `/crm/reports` trả bundle `index-BEKhRtN_.js` và `index-BioP0-BX.css`. Frontend, ERP API, CRM API và database đều healthy sau triển khai.

ID container Facebook worker, scheduler, reader và hai database trước/sau giống nhau. Không chạy migration, sửa lịch, bắt đầu lượt đồng bộ hoặc ghi dữ liệu nghiệp vụ. Chỉ thay `FRONTEND_VPS_IMAGE`; giữ image backend và thay đổi từ các chat đang làm Webcake/đơn hàng.

Chưa xác minh phiên đăng nhập thật hoặc đối chiếu chi phí production trong lượt này: yêu cầu tìm credential QA bị automatic approval review từ chối. Kiểm thử bundle với API giả lập không thay thế nghiệm thu dữ liệu thật. Ảnh QA dùng số liệu giả; không dùng làm fixture nghiệp vụ hoặc bằng chứng số tiền production.

Rollback frontend về image trước bằng cách đổi riêng `FRONTEND_VPS_IMAGE=mrerp-frontend:blacklist-list-20261111`, rồi chạy `./dc up -d --no-deps --no-build frontend` trong thư mục release VPS. Không khởi động lại worker.

## Điều chỉnh tiếp theo: tối đa diện tích bảng

Theo feedback tiếp cùng ngày, compact report bỏ hẳn Hiển thị bảng và lựa chọn cửa sổ ngày; luôn hiển thị đủ kỳ được chọn ở thanh trên. Trạng thái nguồn/phân trang gộp một hàng mỏng, lịch sử nhập chuyển vào menu trái. Chỉ còn một thanh kéo ngang dưới bảng; thanh cuộn dọc giữ nguyên.

- Build đạt và 7 kiểm thử hồi quy cho ledger, tổng hợp sản phẩm và compact controls đạt. Không thay API hoặc công thức.
- Đã triển khai frontend `mrerp-frontend:report-max-table-v2-20261111`, kế thừa bản blacklist mới nhất. Bundle `index-VKeZgH6s.js` / `index-5xedX54p.css`.
- Kiểm tra chỉ đọc trực tiếp trong phiên đăng nhập IAB hiện có: ở viewport 1304×892, bảng tăng chiều cao từ 658 lên 730 px; các tổng hiện trên bảng trước/sau giống nhau. Không đọc credential, không khởi chạy đồng bộ. Bằng chứng riêng giữ trong thư mục tmp bị Git ignore, không đưa số tiền thật vào tài liệu.
- Reviewer mới đánh giá ship; sửa thanh kéo trùng trong trình duyệt thật được chấm resolved. Worker/scheduler/reader Facebook và database giữ nguyên container ID.
- Kết quả xác minh phiên thật ở mục này bổ sung giới hạn của lần triển khai đầu; chỉ xác nhận bố cục và bảo toàn các tổng đang hiển thị, không phải đối soát độc lập nguồn Facebook.

## Điều chỉnh cỡ chữ cho kế toán

Theo feedback tiếp theo, số liệu tăng lên 14 px, tiêu đề/tên lên 13 px, nhãn chỉ số 12 px và chú thích 11 px. Dòng tăng từ 28 lên 30 px; chiều rộng cột và thanh công cụ giữ nguyên.

- Build và 6 kiểm thử compact/ledger đạt; kiểm tra ảnh desktop/mobile và detector typography không có finding.
- Triển khai riêng CSS bằng image `mrerp-frontend:report-type-20261111`, kế thừa `report-max-table-v2-20261111`; giữ nguyên JavaScript production để không đưa thay đổi dở dang từ chat khác lên VPS. Worker/scheduler/reader và database không thay container.
- Kiểm tra chỉ đọc trong phiên trình duyệt thật xác nhận số liệu 14 px, tên 13 px, nhãn 12 px, dòng 30 px, vùng bảng vẫn cao 730 px ở viewport 1304×892 và không tràn ngang toàn trang. Ảnh thật chỉ lưu trong tmp bị Git ignore.
- Không đổi hành vi nút: **Làm mới** ở Tổng hợp sản phẩm đọc lại dữ liệu báo cáo đã có trong ERP; **Lấy dữ liệu mới** trong Đồng bộ & tỷ giá yêu cầu collection Facebook trên VPS. Lượt kiểm tra này không khởi chạy collection và không đối soát độc lập số tiền nguồn.

## Kiểm tra Tải lại bảng sau công bố Facebook

Hai nhãn sau đó được người dùng chốt thành **Tải lại bảng** và **Đồng bộ Facebook**; handler giữ nguyên.

- Kiểm thử `product-report-reload.spec.ts` trên bundle production, API giả lập: số CPQC mới xuất hiện sau một lần bấm Tải lại bảng, đúng một GET báo cáo bổ sung và không có request ghi/khởi tạo collection. Không cần đợi polling metadata.
- Ba kiểm thử backend đạt trên database test cục bộ: snapshot Facebook mới thay số tiền ngay cả khi cache đang nóng; cache Team/nhân sự đổi theo publication; cache từng ngày khớp kết quả không cache. Không xóa cache hoặc đợi TTL trong tình huống publication mới.
- Đọc mã cache đang chạy trên VPS xác nhận khóa có CampaignCoverage/EmployeeCampaignCoverage reset ID và response `private, no-store`. Lượt EDU gần nhất tại lúc kiểm tra đã complete, toàn bộ 41 job của lượt chọn lọc đó complete; đây không phải xác nhận toàn bộ inventory đều được lấy ở lượt này.
- Kiểm tra bằng phiên đăng nhập thật: bấm Tải lại bảng thành công, không có lỗi báo cáo sau tải; tổng CPQC tháng và từng ngày khớp Tổng hợp MKT cùng phạm vi. Không khởi chạy đồng bộ mới hoặc ghi dữ liệu nghiệp vụ. Không quan sát một lần chuyển publication production trong lúc kiểm tra; tình huống trước/sau publication được kiểm tra tự động bằng dữ liệu giả.

## Mốc đồng bộ cạnh Tải lại bảng

Thêm dòng nhỏ từ `freshness.published_at` (lần lịch Team công bố thành công), không lấy giờ bấm nút hoặc giờ kết thúc tải bảng. Hiển thị theo giờ Việt Nam, chi tiết đầy đủ ở title. Đây không phải mốc xác nhận mọi tài khoản/ngày đã đủ dữ liệu.

- Build đạt; kiểm thử reload bao gồm đổi timestamp khi tải lại, lỗi metadata không chặn bảng, Team chưa có lần thành công, không phát sinh request ghi và mobile không tràn ngang. Kiểm thử compact hiện có đạt.
- Desktop/mobile được kiểm tra bằng ảnh dữ liệu giả. Dòng 11 px cạnh nút không tăng chiều cao toolbar desktop; mobile xuống dòng cùng nút.
- Baseline build bỏ riêng thay đổi lần này khớp byte-for-byte bundle production trước thay nhãn, tránh đưa thay đổi chưa triển khai từ chat khác vào gói. Image frontend mới `mrerp-frontend:report-sync-stamp-20261111`, kế thừa `report-labels-20261111`; không đổi container Facebook worker/scheduler/reader hoặc database.

## Bảng nhảy khi cập nhật nền gặp lỗi

Quan sát phiên production đang mở hơn 30 giây chưa tái hiện nhảy. Kiểm thử có kiểm soát tái hiện một nguyên nhân cụ thể: phiên metadata mới kích hoạt tải báo cáo, response 503 chèn banner lỗi inline đẩy bảng xuống 105 px (top 168 → 273, height 678 → 573), sau hồi phục kéo bảng lên. Không có log production đủ để khẳng định mọi lần giật người dùng thấy đều do nguyên nhân này.

Sửa riêng lỗi khi đã có bảng cùng phạm vi: thông báo góc nhỏ không chiếm thêm chiều cao, giữ số cũ và nút Thử lại. Không đổi polling, sắp xếp, API, dữ liệu hoặc worker. Regression `product-report-stability.spec.ts` xác nhận top/height và scrollTop/scrollLeft giống nhau trước lỗi, lúc lỗi và sau hồi phục; DOM bảng giữ nguyên. Ba spec stability/reload/compact đạt; build đạt; kiểm tra ảnh lỗi desktop/mobile, không tràn ngang và nút thử lại còn dùng được.

Triển khai `mrerp-frontend:report-stability-20261111`, kế thừa `report-sync-stamp-20261111`. Baseline build từ source trước đúng thay đổi này khớp bundle trước; container Facebook worker/scheduler/reader và database không đổi.

## Điều tra video Tổng hợp MKT — 13/11/2026

Video người dùng gửi ngày 12/11 cho thấy Tổng hợp MKT đang mở. Tại 2,30–2,67 giây và 4,90–5,20 giây, dòng “Đang cập nhật bảng” biến mất/xuất hiện, cạnh trên bảng đổi giữa y=192 và y=207 px. Không có banner lỗi trong các khung hình này.

Nguyên nhân được tái hiện trên đúng bundle HTTPS `index-28501d1f77b8.js` (hash trùng bản triển khai), toàn bộ API dùng dữ liệu giả: khi cập nhật cùng phạm vi thành công, top bảng 134 → 151,5 → 134 px, chiều cao 777 → 760 → 777 px; scrollTop=300 và scrollLeft=500 không đổi, DOM bảng vẫn là cùng node. `CRMReports.tsx` chèn/bỏ một phần tử `small` trong luồng bố cục theo `loading && visibleReport`. Đây là thay đổi vị trí/chiều cao khung, không phải scroll tự reset.

Bản sửa ngày 11/11 và spec `product-report-stability.spec.ts` chỉ bao phủ ProductReportWorkspace khi request nền lỗi/hồi phục; chưa bao phủ CRMReports và request thành công. Bản sửa sản phẩm vẫn còn trong source và bundle, không có bằng chứng bị mất khi deploy. Video không có log mạng nên không kết luận mọi lần tải lại đều cần thiết; polling Webcake kiểm phiên bản mỗi 2 giây là đường kích hoạt cập nhật hiện có. Chưa thay code hoặc triển khai sửa mới trong lượt điều tra này. Hướng sửa: trạng thái nền không chiếm chiều cao, giữ bảng khi lỗi cùng phạm vi; kiểm thử geometry/scroll/DOM cho cả MKT và sản phẩm, cả thành công/lỗi/hồi phục.

## Sửa và triển khai độ ổn định hai bảng — 13/11/2026

Theo yêu cầu tiếp theo, trạng thái tải/lỗi của MKT không còn chiếm chiều cao bảng; lỗi cùng phạm vi giữ dữ liệu đang hiển thị và nút thử lại. Ledger được memo hóa, context/callback giữ tham chiếu ổn định. Đổi Team vẫn bỏ dữ liệu phạm vi cũ trong lúc tải và phục hồi hai trục cuộn khi bảng mới xuất hiện; vị trí được giới hạn bởi kích thước bảng mới. Đây là thay bảng theo phạm vi, không phải điều hướng tải lại tài liệu HTML.

Tổng hợp sản phẩm giữ dòng tổng Team có chiều cao cố định khi chọn Tất cả/nhân sự. Request bị thay thế được hủy; metadata chỉ đổi không buộc vẽ lại ledger. MKT không khởi động lại polling theo loading; khi công bố mới gặp lỗi, thử lại tối đa một lần mỗi 30 giây. Sản phẩm lưu phiên bản metadata qua các lần tải và xếp một lượt tải tiếp nếu có công bố đến trong khi đang bận; lỗi tạm thời tự thử lại sau 30 giây, không lặp vô hạn tức thời.

- `report-refresh-stability.spec.ts` và ba spec sản phẩm hiện có: 12 bài đạt trên gói phát hành trước triển khai. Bao phủ thành công, lỗi/hồi phục, sự kiện tự cập nhật, publication đến trong lúc tải, đổi người/Team, request thay thế, giữ DOM/geometry/cuộn, mobile và không phát sinh request ghi.
- TypeScript build đạt. Ảnh kiểm tra dùng dữ liệu giả; số liệu thật và thông tin đăng nhập không đưa vào fixture hoặc Git.
- Triển khai riêng frontend `mrerp-frontend:report-jitter-20261113`, kế thừa `cpqc-label-20261113`. Chỉ thay ba component báo cáo và CSS scoped trong bundle baseline đã xác minh hash; không đưa toàn bộ worktree đang dở lên VPS.
- Backend, worker, scheduler, reader và database giữ nguyên container ID. Không migration, không sửa đơn hoặc tổng tiền, không gọi Facebook/Sheet/Apps Script.
- Rollback: đổi riêng `FRONTEND_VPS_IMAGE` về `mrerp-frontend:cpqc-label-20261113`, chạy `./dc up -d --no-deps --no-build frontend`; không restore database.

Sau triển khai, cùng 12 kiểm thử đạt trên bundle HTTPS VPS với API giả lập (27,2 giây). Kiểm tra phiên MRE0 thật chỉ đọc: không có document request mới khi đổi mã Ads/Team, không lỗi JavaScript và không request ghi nghiệp vụ. Product giữ nguyên DOM, top=138 px, height=816 px, scrollLeft=500 và scrollTop=300 qua các lần chọn người, Tất cả và Reload. MKT đổi Team vẫn dựng bảng phạm vi mới; cuộn ngang được giữ, cuộn dọc bị giới hạn về 0 ở Team không có đủ hàng để cuộn.

Mẫu thời gian trên VPS sau triển khai: chọn LINHTX lần đầu 3,06 giây (request 2,68 giây), LUYENEDU 3,65 giây (request 3,31 giây), chọn lại LINHTX 1,38 giây, Tất cả 1,17 giây, Reload sản phẩm 0,92 giây. Đây là một lượt đo thực tế, không phải benchmark tải hoặc bằng chứng backend nhanh hơn; độ trễ request còn là phần chính. Bản sửa loại bỏ nhảy khung và lần vẽ/lấy thừa, không tuyên bố giảm độ trễ truy vấn server.

MKT và sản phẩm trả cùng tổng số đơn, doanh số, CPQC và phiên bản ở lần đọc sau triển khai. Giữa hai mốc trước/sau có một đơn mới do hệ thống đang hoạt động, phiên bản đổi tương ứng; CPQC không đổi. Không dùng phép so sánh hai mốc khác phiên bản để tuyên bố mọi tổng phải giữ nguyên tuyệt đối. Không có thao tác sửa dữ liệu trong đợt này; bằng chứng số liệu chi tiết chỉ lưu tại tmp riêng.
