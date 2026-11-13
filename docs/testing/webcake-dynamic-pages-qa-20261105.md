# Webcake page động — nghiệm thu local 05/11/2026

**Cập nhật cuối:** phần nghiệm thu mapping bên dưới thay thế kết luận chưa đạt của lượt #011. #011 vẫn giữ chờ; không sửa ép đơn cũ.

## Kết quả kỹ thuật

74 kiểm thử PostgreSQL QA đã qua (5,386 giây), gồm hai chủ/nhiều page, gửi lặp, đồng thời, cùng mã khác page, đổi URL/key, xung đột chủ, quyền, nguồn lỗi, blacklist và doanh số. Test mô phỏng ERP authorization, không phải bằng chứng giao Webcake thật.

Migration 0031/0032 và registry đã bật local. Backend, worker, Beat và webhook worker được đồng bộ image. Frontend/bảng Statistics không sửa. Backup DB/config/image lưu riêng ngoài Git. Hash toàn bộ Order, OrderLine, SheetDay, nguồn/ledger/binding/inbox Webcake, coverage CPQC và policy khớp ngay sau triển khai trước thử mới.

Trước thay đổi: 65 Order; 5 Webcake accepted, 730.000 VND; #008 pending suspected_duplicate. Không có thay đổi quyết định của #008.

## Webcake thật

Tạo page thử mới bằng nhân bản form LINHTX; chỉ gắn lại CRM - LINHTX - Test, Hoàn thành form/Tất cả form. Không đăng ký page trước trong CRM. Xuất bản preview bằng giao diện Webcake.

Lượt đầu lúc 14:18:21 không tới gateway. Cloudflare QUIC liên tục lỗi control stream/context canceled; không dùng thông báo Thank you làm bằng chứng đã nhận. Đổi tunnel sang HTTP/2, xác minh đăng ký và đường HTTPS, thay URL một lần ở cấu hình chung. Đây vẫn là quick tunnel local, không phải địa chỉ production bền vững.

Lượt thứ hai lúc 14:22:54.973: gateway nhận POST thật 14:22:55, HTTP 202/202, duration 0,071 giây. Inbox received_at 14:22:55.912 UTC+7 (0,939 giây từ thao tác bấm theo đồng hồ quan sát). Mã đơn nguồn #011. Registry tăng 2 → 3 page, đúng kết nối LINHTX. Giá nguồn 350.000, ship 0. Không đọc API danh sách đơn.

**Chưa đạt nghiệm thu doanh số:** payload variations=[]; không có product. Khi thử mapping currency=currency, Webcake gửi chuỗi literal "currency", không phải mã VND. Worker giữ unsupported_currency, chưa tạo Order/cộng tiền. Mapping currency thử đã được gỡ khỏi cấu hình chung để bảo toàn hành vi page cũ. Cần nguồn sản phẩm và tiền tệ thật/chuẩn form được xác minh; không suy tên sản phẩm từ tên trang, không mặc định VND của page cũ cho page mới.

Bootstrap ban đầu chọn cờ publish_enabled=false của page cũ đầu tiên. Đã sửa chọn template page đang hoạt động, có test chống tái phát; refresh template/cờ page động có audit, không bật lại page cũ vốn tắt. Worker đã kiểm tra #011 và giữ chờ đúng lỗi nguồn.

## Gửi lại và bảo toàn

Phát lại kỹ thuật payload #011 đã lưu qua receiver hai lần: HTTP 200, một receipt; tổng giữ 5 accepted/730.000 VND. Đây là replay kỹ thuật của receipt pending, chưa phải Webcake giao lại và chưa chứng minh doanh số mới tăng trên giao diện thật. Kiểm thử QA đã chứng minh accepted replay không cộng trùng.

Không tạo đơn bù từ API đọc danh sách, không sửa accepted bằng DB. Lượt đầu chưa giao được và #011 đang chờ đều được báo riêng. Chưa có thời gian hoàn tất/cập nhật bảng cho đơn mới vì chưa đủ dữ liệu nguồn.

Kiểm tra cuối: hash Order (65), OrderLine (67), SheetDay (16), WebcakeSourceOrder (8), WebcakeReportOrder (5), WebcakeReportBinding (2), CpqcPolicy (4) không đổi. Bốn container backend/worker/Beat/webhook cùng image c4b04c913e26; pull không chạy; makemigrations --check báo No changes detected. Docs/diff checks đạt.

## Nghiệm thu mapping nguồn và tự cập nhật

Theo hai xác nhận của người dùng, thay đúng hai trường text thử bằng lựa chọn mặc định ẩn trên form mẫu: field ID product có giá trị sản phẩm của trang; currency có VND. Không bật bỏ giá trị trường ẩn. Mapping dùng chung product → product, currency → currency. Không sửa các trường đặt hàng cũ, không gán giá/sản phẩm cố định trong CRM. Page nhân bản từ mẫu phải giữ hai trường và cập nhật sản phẩm theo nội dung bán; mẫu khác thiếu nguồn vẫn chờ, không tự đoán.

POST thật #012 ngày 05/11 nhận lúc 08:00:43.006 UTC, gồm product, currency=VND, total_price=350000, shipping_fee=0, status=New form. Phát hiện page động kế thừa UTC cũ trong file bootstrap thay vì Asia/Ho_Chi_Minh đã xác minh trong registry. Sửa bootstrap ưu tiên cấu hình registry đã thuộc đúng chủ. Chỉ sửa timezone của page thử chưa có đơn ghi sổ, có audit, rồi xử lý lại qua worker; không ép accepted. #012 accepted lúc 08:04:43.325 UTC.

Lượt thật tiếp theo #013: bấm form 08:05:49.715 UTC; gateway POST HTTP 202 lúc 08:05:51 UTC; inbox nhận 08:05:51.014, accepted 08:05:51.538. Khoảng 1,823 giây từ thao tác tới ghi nhận, 0,525 giây xử lý sau nhận. Giá nguồn đúng 350.000 VND, ship 0, sản phẩm đúng. Không gọi API danh sách đơn. Bảng đang mở tự cập nhật không bấm Làm mới: tháng 7 đơn/1.430.000 VND; 05/11 là 3 đơn/1.050.000 VND; 04/11 vẫn 4 đơn/380.000 VND. Quan sát bảng lúc 08:06:44.998 UTC chỉ cho giới hạn trên khoảng 55 giây, không phải phép đo chính xác độ trễ hiển thị.

Phát lại kỹ thuật đúng payload #013 hai lần: HTTP 200 duplicate=true, một inbox, tổng trước/sau đều 7/1.430.000. Thao tác Đồng bộ lại trên Webcake lúc 08:07:14.529 UTC chưa có POST mới được quan sát; không dùng nó làm bằng chứng Webcake giao lại. Receive count tăng do hai replay kỹ thuật được phân biệt riêng.

76 kiểm thử PostgreSQL QA qua trong 5,195 giây; bổ sung hồi quy timezone registry, ngày qua nửa đêm và replay. Không migration mới. Backup DB/config và image trước mapping giữ ngoài Git. Backend/worker/Beat/webhook được build và triển khai cùng bản sửa. Chưa nghiệm thu tải production hoặc khả năng giao lại của nhà cung cấp.
