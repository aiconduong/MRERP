# ADR-0084: Tỷ giá chốt ngày 05 và cột thông báo target trên Tổng hợp MKT

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng chốt ngày 18/11/2026.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0071](0071-sales-exchange-rate-control.md)
- Related open decision: `Không có`
- Supersedes: quyền sửa tỷ giá bất kỳ ngày nào của CEO/Kế toán trong ADR-0071
- Superseded by: `Không có`
- Status rationale: Tỷ giá tháng cần một ngày chốt cố định; target, %ADS và nền tảng từng nhân sự cần hiện cạnh bảng như Sheet kế toán.

## Decision

- CEO và Kế toán chỉ sửa tỷ giá PHP → VND vào **ngày 05** (giờ Việt Nam), và chỉ cho tháng hiện tại. Server kiểm tra; GET trả `can_edit`.
- Tài khoản quản trị hệ thống (superuser ERP, claim `mkt_sales_gross` sẵn có) sửa bất kỳ ngày nào, bất kỳ tháng nào, vẫn trong Team được cấp.
- Bấm Áp dụng tạo tỷ giá riêng của tháng đó và tính lại cả tháng, kể cả ngày 01–04. Ngày 01–04 trước khi chốt tạm dùng tỷ giá tháng trước. Tháng khác không đổi.
- Target doanh số và %ADS mục tiêu lưu theo Team/tháng (`SalesMonthTarget`, `/api/v1/crm/reports/sales-target/`). Chỉ là dòng thông báo, không tham gia phép tính nào. Leader (Team trong write scope), CEO và quản trị hệ thống sửa bất kỳ lúc nào; tháng mới hiện giá trị tháng gần nhất trước đó.
- Giao diện: bảng Tổng hợp MKT thêm cột dọc "Tháng N" bên trái (TARGET, ADS, PhP/VND); cột Nhân sự thu gọn. Ô tỷ giá rời khỏi menu Đồng bộ.
- Dưới khung tỷ giá, mỗi nhân sự có số thứ tự và icon nền tảng, suy ra từ vị trí ERP.
- Vị trí ERP (thay ADR-0070): Ads Facebook, Ads Shopee, Ads Google, Ads TikTok, Test cho Team thường; Kế toán, HCNS, Sale, Vận hành, Mua hàng cho BackOffice. Mỗi người một vị trí, một nền tảng. Leader và CEO không có vị trí. "Nhân sự chạy Ads" cũ vẫn tính là Ads cho tới khi HR chọn lại.
- Thị trường ERP: Philippines, Thái Lan hoặc Malaysia (một). CEO và Team BackOffice không chọn.
- Hồ sơ hiện thêm Vị trí và Thị trường cạnh Trạng thái/Team/Cấp bậc.
- Quyền sửa hồ sơ (18/11/2026): Admin (superuser), HCNS (People HR) và CEO thấy và sửa mọi nhân sự, mọi trường; HCNS được thêm quyền chuyển chính thức, chuyển Team. Leader chỉ thấy nhân sự các Team mình lead và chỉ sửa họ tên, cấp bậc, vị trí, thị trường của họ. Cấp bậc sửa trong hồ sơ chỉ giữa Staff và Trưởng nhóm (captain); Leader/CEO vẫn qua Admin Panel. Migration `people_domain` 0012.

## Consequences

- Nếu quên chốt ngày 05, chỉ quản trị hệ thống sửa được tỷ giá tháng đó.
- Mọi lần sửa ghi Audit `sales_fx.update` / `sales_target.update` có phiên bản để chống ghi đè.
- Rollback: đặt lại image backend/frontend trước đó; bảng `SalesMonthTarget` có thể để nguyên; ERP lùi migration `people_domain` về 0010/0009 trước khi đổi image.
