# Đổi tên và xóa cấu hình Webcake — QA 10/11/2026

Theo yêu cầu trực tiếp, thêm nút bút ở từng cấu hình API. CEO/Leader trong write scope đổi nhãn tại CRM hoặc xóa sau bước xác nhận. Xóa là thu hồi riêng credential personal/team, ẩn lựa chọn; không xóa ownership/page/inbox/ledger hoặc thay doanh số. Không đổi Webcake bên ngoài. Endpoint mới dùng PATCH/DELETE trên đường configuration hiện có, version và CSRF bắt buộc.

## Kiểm chứng

- 192 tests `test_webcake*.py` đạt trên PostgreSQL QA cô lập; database QA dừng sau lượt chạy. Có kiểm personal/team cùng anchor độc lập, stale authenticated delivery, setup cũ không lấy lại key đã xóa, metadata không kế thừa khi enrollment, version, audit, thiếu quyền/read-only/ngoài Team/không eligible, session/CSRF bị ERP từ chối. Không gửi đơn thật để kiểm thử.
- Playwright fixture dùng component thật với API giả: đổi tên, tải lại, quay lại từ xác nhận xóa, lỗi version 409 và xóa rõ ràng. Kiểm page vẫn tồn tại; desktop1360/mobile390 không tràn ngang. 1 E2E đạt.
- Frontend lint/build đạt; còn cảnh báo hooks và bundle có từ trước. OpenAPI validate và docs checker đạt. Detector còn cảnh báo border-bottom3px ở tab cũ; không thay thiết kế tab trong phạm vi này.
- CUA trên VPS bằng phiên CEO: mở tab Cấu hình API, thấy hai nút bút, mở editor CRM - EDU, tên hiện hành và Lưu tên disabled khi chưa đổi, rồi đóng. Không đổi tên/xóa credential thật. Auto-review từ chối click Xóa trên live trong bước kiểm tra; không thử lại hoặc gọi API vòng qua. Luồng xác nhận và xóa được kiểm bằng dữ liệu giả nêu trên.

## Triển khai VPS

Image CRM `mrecrm-vps:webcake-edit-20261110` kế thừa image mới nhất `mrecrm-vps:product-mapping-20261110`; so diff bốn module Webcake để giữ thay đổi khác. Frontend `mrerp-frontend:webcake-edit-20261110` kế thừa bản Webcake/Quảng cáo hiện hành. Chỉ cập nhật CRM API, Webcake worker và frontend. Giữ overlay và biến image riêng của Facebook; không restart FB worker/beat/reader, không bật local Facebook.

Backup database CRM trước cập nhật. Hash toàn bộ 9 bảng Order, OrderLine, AdCost, SheetDay, WebcakeReportOrder, WebcakeReportBinding, WebcakeSourceOrder, WebcakeEmployeeConnection, WebcakeConnectedPage giống trước/sau. 14 nhân sự/18 page/2 cấu hình còn nguyên. Không migration. Bằng chứng ngoài Git tại `tmp/webcake-config-edit/`, gồm log test/build/deploy, screenshot `vps-editor.jpg`; backup VPS được ghi trong `/home/admin/mrerp-vps-test/webcake-edit/backup-path`.

## Vận hành

Đổi tên chỉ thay nhãn CRM; người vận hành tự sửa tên bên Webcake nếu cần đồng nhất. Xóa chặn request mới bằng credential tương ứng; page vẫn giữ lịch sử và có thể tiếp tục nhận qua credential khác hợp lệ. Receipt nhận trước xóa tiếp tục xử lý theo policy cũ. Request đang xác thực phải kiểm tombstone lại trong transaction trước durable receipt.

Tombstone lưu `api_configurations.personal/team` trên connection.policy, gồm name/version/deleted_at; không đổi enabled ownership. Khôi phục chỉ bằng quy trình vận hành có audit và tăng version, không endpoint cấp mới tự phục hồi. Sau khi người dùng đã thu hồi credential, không rollback về image cũ thiếu kiểm tra tombstone vì sẽ mở lại khóa: giữ/backport kiểm tra thu hồi vào image rollback hoặc chặn credential ở lớp cấu hình trước. Không restore DB cũ đè đơn phát sinh.
