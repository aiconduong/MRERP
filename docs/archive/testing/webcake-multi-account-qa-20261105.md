# Webcake nhiều tài khoản — kiểm thử local 05/11/2026

Người dùng xác nhận mỗi nhân sự có tài khoản Webcake riêng, cùng gửi về API CRM. Phần kiểm thử này dùng dữ liệu giả trong PostgreSQL QA riêng, không gửi đơn hoặc đổi doanh số đang dùng.

## Kết quả kỹ thuật

63 kiểm thử đạt trên PostgreSQL, gồm webhook, nhiều kết nối, blacklist, báo cáo và pilot cũ; không bỏ qua kiểm thử đồng thời. Lệnh chạy: `python manage.py test crm_domain.test_webcake_connections crm_domain.test_webcake_webhook crm_domain.test_webcake_blacklist crm_domain.test_webcake_reporting crm_domain.test_webcake_test --noinput`.

- Ba trang, hai kết nối, hai nhân sự ở hai Team; cùng mã đơn nguồn ở ba trang tạo ba đơn riêng. Gửi mỗi đơn ba lần vẫn là hai đơn/30.000 VND cho QA và một đơn/350.000 VND cho QA_B.
- 40 đơn trên hai tài khoản, mỗi đơn gửi hai lần: giữ 40 đơn; QA có 20 đơn/200.000 VND, QA_B có 20 đơn/400.000 VND.
- Khóa A gửi trang B bị từ chối trước ghi inbox; trường nhân sự/Team do client gửi không quyết định owner.
- Thu hồi khóa, khóa cũ khi đã bật chế độ nhiều kết nối, cấu hình trùng khóa/trang hoặc trang không tồn tại đều bị chặn.
- Trùng SĐT/sản phẩm/ngày xuyên tài khoản giữ đơn mới chờ kiểm tra; mất quyền nhân sự không công bố tiền.

Đây không phải nghiệm thu webhook từ hai tài khoản Webcake thật hoặc đo tải. Chưa có tài khoản thứ hai được gắn; chưa thay cấu hình đang chạy. Thời gian chạy test không phải thời gian xử lý thực tế qua Internet.

## Khoảng trống để nhân sự tự kết nối

1. Chưa có UI/API quản lý kết nối tài khoản, trang và mapping nhân sự; hiện dùng file riêng. Quyền tự đăng ký/duyệt kết nối cần chốt trước triển khai UI.
2. Khóa theo kết nối đã có code opt-in và kiểm thử; chưa bật cho local đang dùng. Không dùng chung khóa giữa các nhân sự.
3. Chưa có quy trình xác minh trang mới, sản phẩm/combo, tiền tệ và ý nghĩa tổng tiền/ship. Bộ tính giá hiện chỉ nhận VND; không tự mở sang PHP.
4. Báo cáo chỉ gồm trang đã nối, thay nguồn Sheet từ ngày cutover; không coi một trang thử là toàn bộ doanh số. Nhân sự còn phải có trong tập nhân sự báo cáo hiện tại.
5. Quick tunnel có thể đổi URL; cần địa chỉ HTTPS ổn định và hệ thống hoạt động liên tục để vận hành chung.
6. Chưa chứng minh Webcake giao lại khi CRM mất kết nối. Cần theo dõi lỗi và quy trình bù đơn, không bật lại pull bằng token đăng nhập để che thiếu webhook.
7. Chưa kiểm chứng tải lớn, nhiều tài khoản Webcake thật hoặc khả năng khôi phục toàn bộ lượt bị mất trước gateway.
