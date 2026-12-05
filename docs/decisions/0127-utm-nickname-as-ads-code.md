# ADR-0127: Biệt danh trên link đơn POS được đọc như mã Ads

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026. Bối cảnh: doanh số Thái Lan và Malaysia lệch xa Sheet kế toán. Người dùng chọn "Theo bảng biệt danh" giữa hai cách (biệt danh / theo quảng cáo), nguyên văn: "theo cả bảng biệt danh, sau khi chúng ta hoàn thiện được cả luồng đối chiếu với sheet thì tính tiếp".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0118](0118-ads-code-typo-fix.md), [ADR-0122](0122-manual-report-tabs-and-code-orders.md)
- Related open decision: `Không có`
- Supersedes: Phần "đơn trống mã Ads thì không ai nhận" của ADR-0098, chỉ với đơn POS có biệt danh trên link.
- Superseded by: `Không có`
- Status rationale: Người dùng chọn phương án ngày 03/12/2026.

## Context

- Tháng 12, 1.043 đơn POS của Thái Lan bị loại "form thiếu mã Ads" (`ads_code_missing_excluded`). Malaysia có 6 đơn, Trend 138.
- Link của các đơn này không ghi mã nhân sự ở đầu `utm_source`, mà ghi biệt danh: `187👘77`, `🌀may`, `4Dtu01`, `SS2`, `H1`, `2113`.
- Sheet kế toán Thái vẫn gán người cho các đơn đó. Trong 2.155 đơn có ID quảng cáo Facebook của 01–02/12, mỗi ID chỉ thuộc đúng một người.
- CRM chưa tra được người theo quảng cáo cho các đơn này:
  - chỉ 7/316 chiến dịch Facebook có trong dữ liệu chi phí của CRM;
  - 269 đơn đến từ Google, nhưng Thái chưa nối tài khoản Google nào.

## Decision

- **Đọc biệt danh:** khi đơn POS không có mã ở ghi chú POS, ở đầu `utm_source` hoặc ở `utm_campaign`, CRM đọc từ đầu tiên của `utm_source` làm mã của đơn.
  - Bỏ emoji và dấu: `187👘77` → `187`; `🌀may` → `MAY`.
  - Viết hoa; từ đó dài 2–30 chữ hoặc số.
  - Hàm `pos_orders.nickname`.
- **Sau khi đọc:** đơn đi tiếp theo luật mã như ADR-0122.
  - Biệt danh chưa ai giữ thì đơn vào doanh số Team, dưới dòng "Nhân sự mới · 187".
  - Leader chọn người cho biệt danh bằng ô chọn sẵn có, hoặc sửa như mã gõ nhầm (ADR-0118). Đơn chuyển sang người đó mà không cần xử lý lại.
  - Không thêm bảng hay màn hình mới: bảng biệt danh chính là bảng Mã Ads của Team.
- **Không đổi:**
  - Link không có biệt danh (không có `utm_source`, hoặc chỉ một ký tự) vẫn bị loại như ADR-0098.
  - Biệt danh trùng mã của người ở Team khác, hoặc hai người cùng giữ, vẫn giữ ở Cần kiểm tra.
  - Luật trùng đơn, danh sách đen, giá, sản phẩm và đơn Webcake không đổi.
- **Biệt danh không chỉ một người** (ví dụ `FB`, hay tên sản phẩm như `XỊT`, `MÓC`): đơn vẫn vào doanh số Team dưới dòng "Nhân sự mới · …". Leader không gắn biệt danh đó cho một người.
- **Tính lại:** lệnh `apply_utm_nicknames --team --from [--commit]` đưa đơn POS đã bị loại vì thiếu mã, mà link có biệt danh, về chờ xử lý lại.
  - Chỉ áp từ tháng hiện tại; bỏ qua đơn người kiểm đã quyết.
  - Mặc định chạy thử. Mỗi đơn ghi Audit `utm_nickname.applied`.
  - Biệt danh được ghi vào đơn đúng như bộ đọc POS ghi, nên lần đọc POS sau không làm đơn thành "nội dung khác".

## Consequences

- Doanh số Team Thái Lan và Malaysia sát Sheet hơn ngay. Doanh số từng người chỉ đúng khi Leader gắn biệt danh cho người.
- Trend cũng theo luật này. Tháng 12 có 71 đơn POS Trend mang từ đầu `utm_source` (MÓC, VÍ…).
- Gán người theo quảng cáo, giống cách Sheet làm, tính sau khi xong luồng đối chiếu với Sheet. Việc đó cần nối đủ tài khoản Facebook và Google của Thái.
- Rollback: trả `pos_orders.utm_code` về luật cũ. Đơn đã tính lại có Audit `utm_nickname.applied` (payload_hash trước, trạng thái trước) và bản sao lưu DB trước khi chạy.
