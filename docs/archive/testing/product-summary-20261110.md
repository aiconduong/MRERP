# Tổng hợp sản phẩm và tab Ads — 10/11/2026

## Phạm vi

Theo [ADR-0073](../../decisions/0073-product-reporting-references.md), API mới phân nhóm dữ liệu đã công bố, giữ nguyên MKT/CPQC và đơn. Không truy cập Sheet/Apps Script hoặc page thật. Combo chưa rõ và lịch sử chỉ có số tổng được giữ ở Chưa xác định sản phẩm. Không thay dữ liệu khi chuyển tab hoặc xem nguồn.

## Kiểm thử tự động

- PostgreSQL QA riêng: 94 kiểm thử đạt (16,048 giây), gồm product_report, report_cache, product_mapping, cpqc và revenue_trace. Kiểm tổng kỳ/từng ngày, riêng nhân sự so với tổng Team, người ẩn, thiếu ngày, nguồn lịch sử, combo PHP, ship, cache đổi alias, UUID ngoài Team và phạm vi Ads cá nhân.
- Playwright trên fixture: đủ 31 cột ngày; ba tab chính; tab LINHTX; nguồn CPQC; điều hướng đơn giữ product UUID; lịch sử tổng không giả đơn; tự cập nhật phiên bản; fullscreen/Escape; desktop và mobile. Một bài kiểm thử đạt, 5,5 giây. Đây là bằng chứng hành vi UI, không phải đối chiếu dữ liệu thật.
- Build frontend production đạt. Có cảnh báo bundle lớn vốn có; không mở rộng đợt này sang chia bundle.

## Đối chiếu VPS

Restore backup vào database `product_summary_qa` riêng trên VPS; không tải dump về local. Chạy cùng roster QA tái dựng từ UUID nguồn, cùng snapshot. Hash dữ liệu Order/OrderLine/inbox/ledger/CampaignDay/SheetDay/ProductReference và toàn response MKT so trước/sau. Roster này phục vụ bảo toàn tiền, không thay bằng chứng quyền đăng nhập ERP thật.

Đối chiếu trên database QA VPS đạt: 12 UUID nhân sự có dữ liệu × 2 tháng, từng ngày và tổng kỳ. Toàn response MKT trước/sau và hash bảy bảng trên bằng nhau. Lượt đối chiếu mở rộng mất179,21giây khi tắt cache, không phải thời gian tải UI.

| Kỳ snapshot QA | Số đơn | Doanh số VND | CPQC VND | Nhóm sản phẩm, gồm chưa xác định |
| --- | ---: | ---: | ---: | ---: |
| 10/2026 | 5.165 | 2.051.772.228 | 1.457.801.887,5 | 138 |
| 11/2026 | 40 | 14.375.904 | 345.403.012,5 | 81 |

Kiểm thử quyền bổ sung trên PostgreSQL: một test đạt gồm Leader đúng Team, employee/product UUID ngoài Team, đường đơn nguồn và bridge từ chối phiên/tài khoản. Tổng95kiểm thử backend đã đạt qua hai lượt. Đây là kiểm thử context giới hạn trong QA; không mạo nhận đăng nhập tài khoản Leader thật trên VPS.

## Triển khai và nghiệm thu VPS

- API/Webcake worker `mrecrm-vps:product-summary-20261110`, frontend `mrerp-frontend:product-summary-20261110`, kế thừa bản `webcake-api-evidence-20261110` đang chạy. Đóng gói riêng file liên quan; giữ chức năng Webcake của bản đồng thời đã triển khai. Không thêm migration.
- Backup ngay VPS: `/home/admin/mrerp-vps-test/release/backups/product-summary-deploy-20261110T100413Z`. Giữ image trước để rollback; không restore đè đơn phát sinh.
- ID/image của Facebook worker, Beat và reader trước/sau giống nhau. Django check và migrate --check đạt; API/frontend healthy.
- Đăng nhập MRE0 thật: roleCEO, đủ6Team. Tháng11, MKT và Sản phẩm cùng40đơn,14.375.904VND; CPQC của hai response cùng345.462.862,5VND ở lượt đọc sau triển khai. Nguồn vẫn đồng bộ nên không dùng hai mốc live khác nhau làm phép so bất biến; phép bảo toàn thực hiện trên snapshot QA ở bảng trên.
- API Sản phẩm đo1,391–1,973giây trong các lượt smoke đã có cache; không phải benchmark chịu tải.
- UI thật: đủ30cột ngày tháng11; tabLINHTX trả23đơn/7.600.750VND và giữ tổngTeam riêng; mở campaign nguồn thành công. Bấm sản phẩm SALADS AND COLD DISHES chuyển đúng bộ lọc LINHTX/product UUID và7đơn nguồn, bằng count nhóm đã chọn. Quay lại giữ bộ lọc; mobile390px không tràn trang; không pageerror. Sửa Team trên URL nhưng giữ UUID nhân sự TeamEDU trả403.
- Tự cập nhật đã kiểm bằng fixture đổi phiên bản, không tạo đơn giả trên dữ liệu thật để nghiệm thu. Không đặt đơn trên page thật, không truy cập Sheet/Apps Script.
- Tab mã hiển thị mã nguồn chuẩn có trong báo cáo/context; các hồ sơ chưa có alias Ads xác định vẫn hiện mã ERP (MRE065/MRE078 ở snapshot nghiệm thu), không tự đặt alias mới. (Từ 01/12/2026: các hồ sơ này cũng có tab, ghi mã trong bảng Mã Ads của Team hoặc tên ngắn.)
- Sau nghiệm thu, bản tối ưu đồng bộ của tác vụ song song kế thừa Product: API/frontend `sync-compact-20261110`, Webcake worker vẫn `product-summary-20261110`. Không rollback đè release này. Database QA và file môi trường QA tạm đã dọn; backup vẫn giữ tại VPS.

## Sửa chuyển tab nhân sự bị nháy bảng

- Nguyên nhân: thay query nhân sự gọi `setReport(null)` và key của `CRMAdsLedger` chứa UUID nhân sự, khiến bảng/tab bị tháo rồi dựng lại. Không phải tải lại document trình duyệt.
- Giữ bảng trong cùng Team/kỳ/quyền khi chờ nhân sự mới; giữ vị trí cuộn. Team, kỳ hoặc context quyền đổi vẫn loại dữ liệu cũ. Chặn thao tác nguồn trên dữ liệu đang chờ, hủy request cũ và giữ bảng khi request mới lỗi.
- Playwright fixture đạt: nguồn chậm, bấm liên tục, phản hồi cũ, lỗi/Thử lại, giữ DOM/scroll, không document request; hồi quy xem nguồn và mobile. Build production và kiểm tra tài liệu đạt.
- Frontend VPS `mrerp-frontend:product-tabs-smooth-20261110` kế thừa `webcake-teams-20261110`. Chỉ thay frontend; ID các container backend/worker/Beat/reader trước/sau bằng nhau.
- Smoke MRE0 trên VPS: chuyển LINHTX mất 2,974 giây ở lượt đo này, 0 document request; bảng giữ DOM và scrollLeft 600. Đây là số đo một lượt, không phải cam kết tốc độ. Không pageerror, mobile không tràn trang; liên kết nguồn vẫn đúng 7 đơn của sản phẩm/nhân sự và ngoài Team trả 403.
- Cùng lượt smoke, MKT và Sản phẩm đều 40 đơn, 14.375.904 VND, CPQC 347.339.475 VND. Không có sửa dữ liệu hoặc công thức trong bản vá này.

## Tối ưu chuyển nhân sự — 11/11/2026

- Đo browser thật trên VPS, cùng chuỗi LINHTX → DIEPEDU → TRUONGEDU → LINHTX → Tất cả → LINHTX. Trước: 3448, 3469, 2213, 600, 1658, 992 ms (trung bình 2063 ms). Sau: 2239, 1568, 1216, 399, 675, 374 ms (trung bình 1079 ms). API chiếm phần lớn thời gian; trước đổi tab còn phát thêm freshness và webcake-version, sau mỗi lượt chỉ có request báo cáo trong cửa sổ đo. Đây là sáu lượt mỗi bản trên dữ liệu live có nguồn chạy nền, không phải SLA hoặc phép đo chịu tải.
- Reuse tổng Team bằng cache có phiên bản/phạm vi quyền; giữ xác thực mỗi request. Memo bảng để thay trạng thái tải không vẽ lại toàn bảng; polling giữ phạm vi Team/kỳ và nhường yêu cầu chọn người. Không đổi phép tính CPQC/doanh số hoặc lưu báo cáo vĩnh viễn phía client.
- 84 test PostgreSQL đạt trong 19,545 giây; gồm hồi quy product_report/report_cache/product_mapping/cpqc. Bổ sung test giảm lần xây Team, đổi catalog/publication/scope bỏ cache cũ, tài khoản bị từ chối vẫn không đọc được, và giới hạn kích thước cache có chủ đích. Playwright đạt 6,8 giây: đổi nhanh, lỗi/retry, không reload document, giữ DOM/cuộn, polling phiên bản sau đổi người, xem nguồn và mobile.
- Bản sao database VPS: 12 UUID × tháng 10/11, từng ngày và tổng kỳ, response MKT và hash bảy bảng tài chính/nguồn trước/sau bằng nhau. Tháng10: 5.165 đơn / 2.051.772.228 VND / CPQC 1.457.801.887,5 VND. Tháng11 snapshot: 40 đơn / 14.375.904 VND / CPQC 375.084.412,5 VND. QA không gọi nguồn Facebook hoặc ghi vào database thật.
- API/frontend `product-speed-20261111` kế thừa backend `radio3-20261111` và frontend `webcake-history-20261110`; giữ bản sửa Webcake mới nhất. Chỉ recreate API/frontend; các ID worker Webcake/history, Facebook worker/Beat/reader trước/sau bằng nhau. Không migration. Backup và manifest trước ở thư mục triển khai `product-speed-20261111` trên VPS; rollback chỉ image, không restore đè đơn mới.
- Smoke sau phát hành: MRE0 đủ6Team, giữ DOM/scroll600, 0 document request, không pageerror, mobile không tràn, sửa Team với UUID nhân sự EDU trả403. Xem nguồn AUTOCAD ELECTRICAL của LINHTX trả đúng3đơn bằng nhóm đang chọn. Lượt đo thêm trong lúc dữ liệu đơn đang tăng mất2,957giây; không tuyên bố mọi lượt dưới1giây. Các lượt smoke đầu dùng tên sản phẩm/response trước cập nhật nên không đạt; helper đã chọn sản phẩm có đơn từ đúng response nhân sự hiện tại. Trong thời gian này MKT đọc111đơn rồi Sản phẩm đọc112đơn ở thời điểm sau; không dùng hai response live đó làm bằng chứng chênh lệch hoặc bảo toàn. Phép bảo toàn dùng snapshot QA phía trên.
