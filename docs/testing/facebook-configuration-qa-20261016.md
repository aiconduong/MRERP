# QA — Cấu hình Facebook Leader chỉ định

Kiểm tra local hoàn tất 16/10/2026, theo ADR-0038. Không đổi token Meta thật và không gửi lệnh ghi Meta.

- CRM regression: 158 tests passed; bổ sung hai ca disabled/missing designation và reconcile response bị mất, chạy lại nhóm cấu hình 5/5 passed.
- Reader: 16 tests passed trong Docker có TLS fixture; lỗi token/quyền/account, replay/expiry/tamper/scope/revision, atomic failure giữ token cũ, fixed read boundary.
- QA transport thật: browser-compatible RSA-OAEP/AES-GCM envelope qua mTLS8444, rotate token giả và đọc revision mới thành công. Chứng thư đọc và thiếu chứng thư bị từ chối; config certificate được chấp nhận.
- Playwright desktop/mobile: 2/2 passed; default closed, show/hide, Escape xóa input, reload đóng, người không được chỉ định không thấy input, request không chứa token plaintext, không browser storage.
- Build passed; lint exit0 còn cảnh báo có sẵn; migration drift none; OpenAPI validate passed; docs checker và git diff --check passed.
- Local: CEO POST denied, Thế Anh challenge allowed, thiếu CSRF denied, đúng 6 nhân sự. Worker không có token hoặc config certificate. Reader không public port. CRM backend/worker không đi trực tiếp Meta/Internet/host bypass qua các probe hiện có.
- Backup CRM + secret + TLS riêng trước deploy; secret được chuyển sang directory mount, giữ nội dung giống backup. Windows ACL file cần quyền đọc rõ cho tài khoản vận hành; đã sửa và kiểm reader atomic write/replace bằng file probe không chứa credential. Meta status thật hợp lệ sau chuyển.
- Local UI Thế Anh đã mở/đóng và đọc số thực: kỳ01–14/10, 114/126 tài khoản đủ kỳ,12 chưa có dữ liệu. Đây không phải đợt lấy mới hoặc bằng chứng đủ126.
- Kiểm riêng báo cáo01–15/10: số đơn/doanh số có01–11; CPQC tạm tính có01–14, ngày15 chưa có nguồn. Cấu hình không tự đồng bộ đơn Sheet hay tự bắt đầu lấy chi phí.

Ảnh local ở `tmp/theanh-configuration-local.png`; ảnh QA ở `tmp/token-implemented-desktop.png`, `tmp/token-implemented-mobile.png` (không Git). Token thật không được xoay để thử; ca xoay token chạy bằng credential giả trong QA. Không tuyên bố bảo vệ trước quản trị host/Docker hoặc frontend/reader bị chiếm quyền.
