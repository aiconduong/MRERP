# Cấp cấu hình Webcake theo nhân sự — local 06/11/2026

Phạm vi: [ADR-0068](../../decisions/0068-webcake-employee-connections.md), `/crm/webcake` và API `/api/v1/crm/webcake/setup/`. Không đổi component Thống kê hoặc ghi lại lịch sử EDU.

## Kết quả kiểm thử

- CRM: 83 kiểm thử qua trên PostgreSQL QA riêng, gồm setup, dynamic pages, team mapping, webhook, blacklist và reporting.
- MRERP: 11 kiểm thử bridge/context qua; nhân sự có tài khoản khóa không đủ điều kiện nhận cấu hình mới.
- Hai nhân sự, mỗi người hai page: nhận đúng chủ; phát lại mỗi đơn hai lần vẫn chỉ có bốn đơn được chấp nhận. Mỗi người hai đơn, tổng 2.398 PHP trong QA.
- Kiểm tra quyền cấp/lấy cấu hình, ngoài Team, Ads lấy cấu hình người khác, khóa thiếu/hỏng, kết nối đã tắt và ngày chuyển nguồn chồng dữ liệu Sheet.
- Frontend build qua; lint không lỗi, còn cảnh báo sẵn có. `git diff --check` qua, có cảnh báo line endings.
- Desktop/mobile: danh sách, drawer, header được che, sao chép URL và đóng drawer. Bằng chứng ảnh nằm trong `.impeccable/review/webcake-setup/`.

## Triển khai và giới hạn bằng chứng

- Đã sao lưu DB CRM và cấu hình trước cập nhật; giữ image backend cũ. Không cần migration mới.
- Backend CRM/MRERP, worker và frontend đã cập nhật local. Khóa kết nối mới lưu ngoài Git, backend được ghi riêng thư mục khóa; worker không mount thư mục này.
- UI local đọc được kết nối LINHTX hiện có và năm page; không xoay khóa hoặc cấp hàng loạt kết nối thật.
- Kiểm thử nhiều người/nhiều page ở trên là QA kỹ thuật. Chưa nghiệm thu POST thật từ tài khoản Webcake thứ hai trong đợt này.
- URL tunnel local hiện hành được đưa vào cấu hình. Nếu tunnel đổi URL, cần cập nhật URL trong cấu hình Webcake dùng chung; chưa phải endpoint production cố định.
- Không đặt đơn hoặc sửa trang chạy quảng cáo thật.

Hướng dẫn sử dụng và vận hành: [Webcake local](../../operations/webcake-test.md).

## Bổ sung: nghiệm thu DIEPEDU và lỗi múi giờ

- POST thật từ tài khoản Webcake thứ hai đến gateway lúc 08:49:11 UTC ngày 06/11; giờ nguồn không kèm offset là 15:49:10 giờ Việt Nam. Cấu hình cấp mới dùng UTC khiến đầu nhận hiểu nhầm giờ nguồn ở tương lai và giữ đơn với `invalid_date_or_price`.
- Sửa mặc định kết nối mới thành `Asia/Ho_Chi_Minh`; cập nhật connection/page DIEPEDU có audit và xử lý lại payload thật đã lưu. Không nhập tay đơn hoặc sửa trạng thái để bỏ qua kiểm tra.
- Đơn #002 được chấp nhận đúng DIEPEDU ngày 06/11: 1.199 PHP tiền hàng, 0 PHP ship. UI Thống kê hiện 1 đơn và 484.515,9 VND theo tỷ giá hiện hành 404,1; không cộng ship.
- Chạy lại xử lý cùng inbox hai lần: vẫn một Order và một khoản 1.199 PHP. Đây là kiểm chứng xử lý lại kỹ thuật, không phải bằng chứng Webcake giao lại webhook.
- 19 kiểm thử setup/webhook qua trên SQLite QA, bổ sung trường hợp ngày nguồn không offset theo giờ Việt Nam. Backend và worker local được cập nhật đồng bộ; sao lưu DB trước sửa cấu hình. Không thay lịch sử EDU hay CPQC.
