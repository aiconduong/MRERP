# Kiểm tra giao diện đơn hàng CRM — 05/11/2026

## Phạm vi

Bản hiện thực local cập nhật giao diện CRM và bổ sung thống kê doanh số từ đơn hàng. Các file giao diện chính:

- `apps/mrerp/frontend/src/crm/OrdersWorkspace.tsx`: danh sách, bộ lọc và truy cập đơn hàng.
- `apps/mrerp/frontend/src/crm/OrderSalesLedger.tsx`: doanh số/số đơn theo nhân sự, ngày và cả kỳ; liên kết về đơn nguồn.
- `apps/mrerp/frontend/src/crm/CRMReportsWorkspace.tsx`: điều hướng báo cáo mới cùng các báo cáo hiện có.

MRECRM tiếp tục sở hữu đơn hàng. Báo cáo doanh số đơn hàng sử dụng các aggregate trả về từ cùng API danh sách đơn (`orders`), không tạo nguồn tổng hợp độc lập tại frontend. Báo cáo Theo dõi bán hàng / CPQC và Xếp hạng & hiệu suất, cùng các nguồn dữ liệu lịch sử của chúng, không bị thay thế.

## Hành vi và ranh giới dữ liệu

- Liên kết nhân sự/cả kỳ giữ khoảng ngày và các bộ lọc danh sách; liên kết nhân sự/ngày thu hẹp khoảng ngày về đúng ngày được chọn, giữ các bộ lọc còn lại.
- Bộ lọc Team, nhân sự, tìm kiếm, nguồn, sản phẩm và trạng thái được chuyển tiếp giữa danh sách và thống kê khi áp dụng.
- Tiền hàng giữ nguyên tệ, không cộng các loại tiền thành một tổng quy đổi; không gồm phí ship. Chỉ xếp theo doanh số khi tập dữ liệu có một loại tiền, tránh so sánh số tiền khác đơn vị.
- Redaction cho vai trò Ads tiếp tục áp dụng ở server. Lựa chọn “Chưa phân công” không hiển thị cho Ads; scope đơn chưa phân công vẫn do server kiểm tra, không dựa vào việc ẩn lựa chọn ở frontend.
- Không thực hiện migration hoặc reset dữ liệu trong thay đổi giao diện này. Ảnh trước thay đổi được lưu với nhãn `backup-before-orders-ui-20261105`.

## Kết quả kiểm tra

Kết quả được ghi nhận trong phiên triển khai local ngày 05/11/2026:

| Kiểm tra | Kết quả |
| --- | --- |
| Bộ kiểm thử backend trên PostgreSQL | 71 test đạt |
| Test mới chạy riêng cho thay đổi | Đạt |
| Build frontend | Đạt |
| Luồng dữ liệu trực tiếp | LINHTX ngày 05/11/2026 hiển thị 350.000 VND và 1 đơn; bấm số liệu mở danh sách lọc đúng nhân sự/ngày, trả về 1 đơn khớp |

## Kiểm tra giao diện local

Đã mở bản thực chạy cổng 4173, kiểm tra desktop và mobile 390×844: thanh công cụ xuống hàng, bảng giữ cuộn ngang, điều hướng sang đơn nguồn hoạt động. Không có lỗi console trong lượt kiểm tra. Bấm LINHTX ngày 05/11 và quay lại giữ đúng phạm vi 05/11–05/11; số liệu khớp 1 đơn/350.000 VND. Toàn tháng 11 tại thời điểm kiểm tra: 5 đơn/730.000 VND, không tạo hoặc sửa đơn trong lượt QA.

Ảnh bằng chứng local: `output/crm-orders-live/statistics.jpg`, `output/crm-orders-live/mobile.jpg` (ngoài Git). Ảnh desktop bị giảm độ nét bởi trình duyệt, không dùng để kết luận pixel-perfect. Các kết quả là kiểm tra local, chưa thay thế nghiệm thu của người dùng. Bản này không thay đổi hoặc kiểm thử lại khả năng giao webhook từ Webcake.


## Đính chính sau nghiệm thu giao diện

Theo yêu cầu mới nhất, bỏ bảng OrderSalesLedger khỏi route Thống kê, kể cả URL cũ tab=orders. Khôi phục CRMReportsWorkspace/CRMAdsLedger và nguồn báo cáo hiện hành. Chỉ chuyển thao tác doanh số/số đơn thành link Quản lý đơn hàng theo UUID/ngày; quay lại giữ bộ lọc báo cáo. Không migration hoặc ghi dữ liệu nghiệp vụ. Build frontend và check_docs đạt. Kiểm tra local: tháng 10 EDU hiển thị CPQC 31/31 ngày, doanh số/số đơn 11/31 ngày; bấm LINHTX 01/10 mở đúng bộ lọc và 14 đơn đang lưu trong CRM. Tổng lịch sử Sheet không đồng nghĩa đã nhập đủ từng đơn vào CRM.
