# ADR-0038 — Cấu hình credential Facebook bởi Leader được chỉ định

- Status: `Accepted`
- Date: `2026-10-15`
- Approval: Người dùng duyệt mockup thu gọn và yêu cầu triển khai; chỉ Leader Thế Anh được cấu hình, token tiếp tục cô lập trong reader.

Mở rộng ADR-0035 bằng một listener cấu hình nội bộ riêng, mTLS với CA/client riêng chỉ CRM backend được mount. Worker vẫn chỉ có chứng thư đọc. Listener dữ liệu 8443 và allow-list GET sang Meta không thay đổi. Listener cấu hình 8444 chỉ nhận các operation cố định; không public port, không proxy URL/method/fields.

Browser mã hóa token bằng AES-GCM và bọc khóa bằng RSA-OAEP SHA-256 (WebCrypto). Khóa RSA riêng chỉ tồn tại trong reader, tách TLS. Challenge dùng một lần, 5 phút, gắn actor/source/revision/danh sách tài khoản; restart làm vô hiệu challenge. CRM chỉ nhận envelope mã hóa và không lưu envelope vào DB, log hay queue. Không trả lại token đã lưu. Phạm vi bảo vệ không bao gồm frontend hoặc host bị chiếm quyền.

Quyền cấu hình kiểm tra phiên ERP, employment, CRM grant leader, quan hệ quản lý Team và UUID chỉ định trong file server local. CEO và Leader khác không được cấu hình. UUID chỉ định được lưu ngoài Git; không hard-code người vào authorization chung.

Reader kiểm tra ads_read và danh sách tài khoản đã cấp trước khi atomic replace token trong thư mục secret riêng. Chỉ thư mục này writable; filesystem khác read-only, không Docker socket. Lỗi giữ token cũ. Revision mới vô hiệu tác vụ cũ, giữ snapshot đã công bố. Nguồn legacy dùng chung cho CEO/EDU; không tự cấp thêm tài khoản. Lưu token không tự lấy chi phí.

Panel mặc định đóng, xóa ô token khi đóng/lưu. Đếm phạm vi từ coverage đã công bố, tách tiến độ đợt lấy và trạng thái đủ kỳ. Bảng 6 nhân sự EDU và công thức không thay đổi.
