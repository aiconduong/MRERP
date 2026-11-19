# ADR-0090: Giao diện mới cho Cấu hình kết nối và quyền vào màn

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng duyệt mockup `prototype/connection-sources/index.html` và kế hoạch triển khai ngày 18/11/2026. Người dùng chốt quyền: "admin, CEO thấy tất cả team, leader chỉ được nhìn team mình, kế toán + backoffice không vào phần này".
- Related source of truth: [CRM contract](../architecture/crm-contract.md)
- Related open decision: [OD-29](open-decisions.md) (nguồn quảng cáo Google, TikTok, Shopee vẫn chưa quyết định)
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Màn hiện tại dồn Team, page và token vào một bảng dày, khó mở rộng khi thêm nền tảng.

## Decision

**Bố cục màn `/crm/webcake` ("Cấu hình kết nối")**
- Cột trái: danh sách Team mà người dùng được xem.
- Hai màn: **Doanh số** và **CPQC**. URL giữ nguyên `?team=` và `?tab=cpqc`.
- Mỗi màn có một hàng ô nền tảng, mỗi ô gồm biểu tượng, tên và trạng thái:
  - Doanh số: Webcake, Shopee shop, TikTok Shop.
  - CPQC: Facebook Ads, Google Ads, TikTok Ads, Shopee Ads.
- Chọn một ô thì hiện khung chi tiết của nền tảng đó.
- Webcake và Facebook giữ đủ chức năng và đúng các API hiện có.
- Google, TikTok, Shopee chỉ là ô **Sắp có**: mô tả cách kết nối dự kiến, nút bị khóa, không gọi API nào. Đọc Google Ads cần ADR riêng.

**Quyền vào màn (máy chủ quyết định, menu chỉ phản ánh)**
- Quản trị hệ thống (superuser) và CEO thấy mọi Team.
- Leader chỉ thấy Team mình quản lý.
- Nhân sự (`ads`, và `viewer` là nhân sự chưa được cấp quyền CRM khi bật đọc theo Team) chỉ xem; mọi thao tác ghi vẫn trả 403 như trước.
- **Kế toán và người thuộc Team BackOffice không vào được màn này.** Các API đọc của màn (`webcake/manage/`, `pages/`, `check/`, `configuration/`, `history/`) trả 403. Context CRM có cờ `can_open_connections` để ẩn menu.
- `campaigns/source/` và `facebook/configuration/` giữ quyền đọc cũ, vì màn Báo cáo còn dùng.

## Consequences

- Kế toán mất quyền xem danh sách page và cấu hình Webcake. Số liệu báo cáo không đổi.
- Thêm nền tảng mới chỉ cần thêm một ô và một khung chi tiết; khung chung không đổi.
- **Rollback:** đặt lại image frontend và CRM backend cũ. Không có migration.

## Cập nhật 19/11/2026

Người dùng chọn **hai nút** cho ô Webcake, sau khi xem mockup ba cách (`prototype/webcake-buttons/`), thay cho ba nút cũ "Thêm API", "Cấu hình API", "Gắn page mới":
- **Cấu hình API**: dùng Team đang chọn. Team chưa có API thì tạo; có rồi thì mở sẵn URL, header, mapping và các bước gắn page trên Webcake. Chỉ CEO/Leader của Team thấy nút này.
- **Kiểm tra page**: chỉ hỏi URL page để xem page đã gửi đơn về chưa.

Lý do: lấy API chỉ làm một lần cho mỗi Team, còn kiểm tra page làm mỗi khi có page mới. Màn "Tất cả Team" giữ nút "Gắn page mới" có chọn Team. Trend Test và Sàn không hiện ở màn này vì danh sách Team của CRM đã bỏ hai Team này ([ADR-0092](0092-ads-units-in-team.md)).
