# ADR-0066 — Webcake: blacklist file và duyệt đơn nghi trùng

- Status: `Accepted` — local LINHTX pilot.
- Date: `2026-11-04`.
- Approval: người dùng duyệt kế hoạch “Triển khai local Webcake → CRM với blacklist dạng file”.

## Quyết định

CRM sở hữu cấu hình `config-private/webcake/phone-blacklist.json` ngoài Git, nhập ban đầu từ cột A tab `sdt`. File chứa version, entries (phone, blocked, reason) và audit. Chỉ CEO/Kế toán sửa qua API nội bộ; Leader chỉ xử lý đơn trong Team. Khởi tạo lần đầu là thao tác vận hành đã duyệt, không giả danh CEO trong audit. Backend mount riêng thư mục blacklist read-write; worker read-only, thư mục khóa vẫn read-only.

Đọc file trước quyết định mới; thiếu/hỏng giữ receipt pending. Atomic replace cùng thư mục, fsync và bản trước theo version; ghi audit trong file cùng lần thay để giữ dấu vết nếu tiến trình ngắt giữa thay file và commit audit DB. Không coi file và DB là một transaction phân tán. Khôi phục theo runbook; không sửa doanh số cũ khi thay blacklist.

Idempotency theo organization + page + display_id. Nghi trùng khác mã theo organization + số chuẩn hóa + sản phẩm cấu hình server + ngày nguồn, không phân chia theo page/nhân sự. Chuẩn hóa bỏ dấu phân cách/tiền tố `+`, giữ chữ số và số 0 đầu, không thêm mã quốc gia. Config sản phẩm dùng giá trị canonical chung giữa các trang cùng sản phẩm; trang nhiều sản phẩm chưa được bật nếu chưa có mapping.

Khóa riêng identity và nhóm nghi trùng, không dùng global WriteLock cho webhook. Pending trong cùng nhóm cần review; accepted trước đó bất biến. Keep phải có lý do/version/quyền và kiểm lại blacklist cả lúc duyệt lẫn worker. Exclude không tự mở lại khi gửi lại. Gửi lại nội dung mâu thuẫn giữ quyết định/tiền cũ và báo conflict.

WebcakeReportOrder vẫn là kết quả ghi nhận dùng bởi Statistics/Ads; quan hệ OneToOne tới Order tạo trong cùng transaction. Order hiển thị cùng kết quả, không tự tích lũy một bộ đếm thứ hai. Không cho file Excel ghi đè Order Webcake. Giá nguồn trừ ship theo contract đã xác minh; không áp hệ số Sheet hoặc giá cố định. Thiếu giá hợp lệ vẫn đếm một đơn và báo phần tiền thiếu.

## Giới hạn

### Cập nhật được người dùng chốt 11/11/2026: khác sản phẩm không giữ trùng

Đơn chỉ bị giữ do trùng khi có bằng chứng cùng SĐT chuẩn hóa, cùng sản phẩm trong ngày nguồn; blacklist độc lập. Với profile sách EDU, `fields.radio.radio_input_2` (hoặc dạng phẳng) là trường sản phẩm đã đối chiếu từ payload thật; không dùng nhãn combo chung, Page ID, giá hoặc việc chưa xác định sản phẩm để kết luận hai sản phẩm trùng. Khi không có trường sản phẩm rõ, có thể đối chiếu tên sách đã xác định trong kết quả chuẩn hóa; không có bằng chứng thì không gán lý do trùng. Mã đơn nguồn gửi lại vẫn chống trùng độc lập theo org/page/order.

Quyết định này thay quy tắc trước đây giữ rộng theo SĐT/ngày khi combo chưa định danh. Chỉ xử lý lại receipt pending bị quy tắc cũ giữ nhầm; không đổi accepted/đơn đã loại thủ công. Retry đi qua API audit, kiểm quyền, blacklist và giá như đơn mới; không sửa trực tiếp state thành accepted. Khóa customer/day và khóa identity giữ xử lý đồng thời.

Pull bằng token đăng nhập vẫn tắt. Không đổi CPQC/Test Kanban. Không khẳng định chịu tải lớn, delivery guarantee hoặc retry Webcake khi chưa có đo tải và bằng chứng nguồn. Hai đơn thử cũ ở trang khác chưa có mapping sản phẩm được giữ nguyên tiền; không tự suy sản phẩm của chúng. Bản này chưa thay luồng Excel cũ hoặc tự hồi tố blacklist lên dữ liệu trước khi bật.

Nguồn triển khai: [contract](../architecture/crm-contract.md), [quyền](../architecture/crm-authorization-matrix.md), [runbook](../operations/webcake-blacklist.md), [nghiệm thu](../archive/testing/webcake-blacklist-qa-20261104.md).
