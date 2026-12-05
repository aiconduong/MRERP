# ADR-0075 — Doanh số Tổng hợp MKT theo tài khoản xem

- Status: `Accepted`
- Date: `2026-11-11`
- Approval: Người dùng yêu cầu admin thấy doanh số gốc, mọi chức danh khác kể cả CEO thấy 90%; xác nhận chỉ áp dụng **Tổng hợp MKT, API trực tiếp trên VPS**. Màn hình hiện hành không có nguồn “Sheet đã xác nhận”.

## Cập nhật được duyệt 04/12/2026 — 90% ở mọi nơi

Người dùng: "tôi muốn sửa 0.9 cho tất cả mọi nơi trong hệ thống, kẻ cả bảng xếp hạng, kể cả top doanh số, kể cả báo cáo chi phí, TẤT CẢ". Câu "KPI/thưởng vẫn dùng số gốc" ở các mục dưới không còn hiệu lực.

Mọi tổng doanh số hiển thị đều bằng 90% doanh số nguồn:

- Bảng xếp hạng Đổi thưởng (`/rewards-leaderboard/`), Top doanh số ở Bảng tin, bản đồng bộ sang ERP (`/ranking-sync/`) và mốc KPI ERP đọc từ bản đó. Lãi = doanh số 90% − CPQC; %CPQC = CPQC / doanh số 90%. Thứ hạng theo lãi hoặc %CPQC có thể đổi.
- Báo cáo nguồn Sheet và báo cáo theo đơn (`/reports/` mọi `report_source`), tab hiệu suất (`/performance/`, phần tự tính).
- Hộp "Doanh số" khi bấm một ô (`/reports/revenue-trace/`): tổng 90%.
- Tổng "Doanh số" của Quản lý đơn hàng (`/orders/` trường `sales`).
- Tab Sheet ở Cấu hình kết nối: tổng CRM, tổng Sheet, chênh lệch và tiền từng lý do.

Giữ nguyên số gốc ở: giá từng đơn, phí ship, tiền thu COD, xuất file đơn, dữ liệu lưu, CPQC, số đơn, tỷ giá, số Leader/CEO tự nhập (doanh số cá nhân đã chốt) và bản xem trước Sheet đang nhập. Policy `mkt-all-ninety-v3` tách cache cũ.

## Cập nhật được duyệt 16/11/2026 — mở rộng sang Tổng hợp sản phẩm

Người dùng yêu cầu Tổng hợp sản phẩm, cả tab tổng của Team lẫn tab xem riêng từng nhân sự, cũng hiện 90% doanh số. Quy tắc hiện hành: response API Tổng hợp sản phẩm (`/reports/products/`) nhân 0,9 đúng một lần cho doanh số tổng kỳ, tổng Team, từng sản phẩm, từng ngày và nguồn lịch sử (bảng nguồn `kind=history`), cho mọi người xem. Số đơn, CPQC, tỷ giá, giá đơn và dữ liệu lưu giữ nguyên; %CPQC trong bảng dùng doanh số đang hiển thị. Policy `product-all-ninety-v1` tách cache cũ. Trang Quản lý đơn hàng, giá từng đơn và KPI/thưởng vẫn dùng số gốc.

Thay thế câu "không đổi báo cáo sản phẩm" ở các mục bên dưới.

## Cập nhật được duyệt 14/11/2026

Người dùng yêu cầu admin cũng xem 90% doanh số. Quy tắc hiện hành: mọi người xem Tổng hợp MKT đều nhận hệ số 0,9, kể cả ERP context có `mkt_sales_gross=true`. Claim cũ giữ tương thích nhưng không còn ngoại lệ doanh số gốc. Policy `mkt-all-ninety-v2` thay `mkt-viewer-v1` để tách cache cũ. Không đổi dữ liệu lưu, CPQC, số đơn, quyền, báo cáo sản phẩm hoặc KPI. %CPQC và xếp hạng tiếp tục dùng doanh số đang hiển thị.

Kiểm thử admin/CEO/Leader/Ads cùng 90%, không nhân hai lần, cache cũ không được dùng, dữ liệu nguồn và endpoint ngoài MKT giữ nguyên.

## Quyết định ngày 11/11 — ngoại lệ admin đã bị thay thế

ERP cung cấp cờ `mkt_sales_gross` từ `user.is_superuser` sau khi xác thực account/employment. Chức danh CEO, quyền staff, tên đăng nhập hay tham số client không cấp ngoại lệ. Không thay quyền truy cập Team hoặc quyền sửa dữ liệu.

Chỉ response API bảng Tổng hợp MKT áp hệ số 1 cho cờ boolean true, 0,9 cho các danh tính còn lại. Áp Decimal đúng một lần cho doanh số tổng kỳ, ngày, Team và nhân sự; giữ null/0. CPQC, số đơn, tỷ giá và dữ liệu nguồn không thay đổi. %CPQC và thứ hạng ngay trong bảng dùng số đang hiển thị theo logic hiện hành. Cache phân biệt cờ quản trị và phiên bản chính sách.

Không đổi giá đơn, tiền phải thu/COD, nguồn đồng bộ, báo cáo sản phẩm, các màn hình khác hoặc công thức KPI/thưởng. Không migration hay nhân 90% vào database. Tên `facebook_sheet` còn trong contract legacy là định danh kỹ thuật, không phải nguồn Sheet để người dùng lựa chọn hiện tại.

## Kiểm chứng

So sánh cùng snapshot: non-admin = admin × 0,9 cho mọi ô doanh số, CPQC/số đơn không đổi; CEO không phải admin vẫn 90%. Kiểm tra cache hai chiều, header/query giả mạo, thu hồi cờ admin, account/employment không hợp lệ và endpoint khác giữ nguyên.
