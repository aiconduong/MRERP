# ADR-0152: Tài liệu chép từ work.mrecom.vn, bỏ màn "Giao việc & Tiến độ"

- Status: `Accepted`
- Date: `2026-12-15`
- Deciders: Người dùng, 15/12/2026: "xóa màn hình giao việc và tiến độ trên màn mrecom và thay tài liệu = tài liệu của work.mrecom.vn", rồi "Duyệt, làm luôn trên prod".
- Related source of truth: [02 — Yêu cầu sản phẩm](../02-yeu-cau-san-pham.md), [03 — Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md)
- Related open decision: `Không có`
- Supersedes: màn "Tài liệu" cũ (tải file, phiên bản; `documents_domain`) và màn "Giao việc & Tiến độ" trên giao diện ERP. [ADR-0145](0145-calendar-and-taskboard-from-work-mrecom.md) để ngỏ việc ẩn màn cũ; ADR này ẩn nó.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Lúc quyết, prod có 0 việc ở Giao việc và 0 tài liệu, 0 thư mục ở Tài liệu cũ, nên không mất dữ liệu nào.

## Context

ERP có hai màn trùng việc với work.mrecom.vn: "Giao việc & Tiến độ" (luật giao việc cũ, nay đã có "Quản lý Task" theo ADR-0145) và "Tài liệu" (kho file có phiên bản). Bên work, Tài liệu là nơi soạn tài liệu ngay trên web, nhúng Google Sheet, chia sẻ cho người hoặc phòng ban.

## Decision

1. **Bỏ màn "Giao việc & Tiến độ"** khỏi menu và khỏi Cài đặt. Thông báo về việc cũ mở "Quản lý Task". Backend `task_domain` giữ nguyên, không xoá bảng.
2. **Màn "Tài liệu" thay bằng bản của work.mrecom.vn**, vẽ bằng kit giao diện ERP, dùng chung trình soạn thảo Tiptap với Ghi chú (ADR-0146). Domain mới `docs_domain`, API `/api/v1/docs/`, bảng ở `apps/node-backend/schema/erp-docs.sql`. Mọi nhân sự đang làm việc dùng được.
   - Danh mục bên trái: Tất cả, Của tôi, Được chia sẻ, Lưu trữ; Thư mục; Danh mục (tên, icon, màu).
   - Hai loại tài liệu: Văn bản (soạn trên web, nhúng YouTube, mục lục theo tiêu đề) và Google Sheet (nhúng link sheet, giữ lịch sử link cũ).
   - Xem dạng danh sách hoặc lưới, tìm theo tên, chọn nhiều để chia sẻ, lưu trữ, khôi phục, xoá.
   - Quyền truy cập: Riêng tư, Chia sẻ có chọn lọc, Công khai toàn công ty. Chuyển sang công khai thì báo cho mọi nhân sự đang làm việc (bật/tắt liên tục trong 10 phút chỉ báo một lần).
3. **Phòng ban của work là Team của ERP** (ERP không có tầng phòng ban). Chia sẻ cho Team là quyền Xem.
4. **Lịch** (ADR-0145) đính kèm "Từ Tài liệu" đọc Tài liệu mới.
5. **Tuyển dụng giữ nguyên**: ô chọn JD vẫn đọc `documents_domain` cũ (JD là link Lark gắn với trang tuyển dụng công khai). Backend và bảng `documents_domain_*` giữ nguyên cho việc này. Đưa JD sang Tài liệu mới là việc bàn riêng.

## Chỗ không chép y nguyên

Theo AGENTS.md "fail-closed ở server":

1. Chỉ chia sẻ được cho nhân sự đang làm việc, không phải tài khoản quản trị, không phải chính mình, và cho Team đang hoạt động.
2. Chia sẻ thư mục (cho người hoặc Team) mở luôn các tài liệu trong thư mục với quyền của lượt chia sẻ đó. Bên work chia sẻ thư mục chỉ cho thấy thư mục.
3. Danh mục chỉ người tạo hoặc CEO/HR sửa, chia sẻ, xoá. Bên work ai cũng sửa, xoá được.
4. Tài liệu chỉ vào được thư mục của chính chủ tài liệu. Thao tác hàng loạt chỉ áp lên tài liệu của chính mình.
5. Văn bản được làm sạch khi lưu (bỏ script, thuộc tính `on*`, link `javascript:`). Google Sheet chỉ nhận link `docs.google.com/spreadsheets`.
6. Ảnh nằm trong nội dung như Ghi chú, không có đường tải ảnh riêng.
7. Chưa làm link công khai cho người ngoài công ty (giống ADR-0146) và ô tìm `@tài liệu` của Bảng tin.

## Consequences

- Thêm 9 bảng `docs_domain_*`, không đụng bảng cũ. Migration `erp-docs.sql`, chạy một lần trên `mrerp_node`.
- Quay lui: đổi lại image backend và frontend cũ; bảng mới để nguyên.
