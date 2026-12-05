# ADR-0128: Chỉ hồ sơ ERP gắn mã Ads cho người; mã chưa có người vào một dòng "Chưa nhận diện"

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "nhân sự mới thử việc 3 ngày mới được vào làm chung với data của team … leader tạo tài khoản thử việc -> cấp cho nhân sự -> bắt đầu nhận diện được mã nhân sự mới … chỉ giữ lại "chưa nhận diện được" với cpqc và doanh số như bình thường, sau khi tài khoản đó được xác nhận thì tính toán sau". Người dùng chọn "Chỉ ERP", "Một dòng gộp", "Bỏ tab theo mã" và duyệt kế hoạch.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0096](0096-google-ads-cost-sync.md), [ADR-0118](0118-ads-code-typo-fix.md), [ADR-0121](0121-ads-code-on-erp-profile.md), [ADR-0122](0122-manual-report-tabs-and-code-orders.md), [ADR-0127](0127-utm-nickname-as-ads-code.md)
- Related open decision: `Không có`
- Supersedes:
  - ADR-0122: dòng "Nhân sự mới · MÃ" cho từng mã, và tab theo mã;
  - ADR-0096/0122: thêm và gỡ mã ở bảng Mã Ads của CRM;
  - ADR-0127: Leader gắn biệt danh cho người ở CRM. Biệt danh giờ chỉ thành người khi hồ sơ ERP ghi nó làm Mã Ads.
- Superseded by: `Không có`
- Status rationale: Người dùng chọn phương án và duyệt kế hoạch ngày 03/12/2026.

## Context

- Nhân sự mới thử việc 3 ngày rồi mới làm chung dữ liệu với Team.
- Leader tạo tài khoản ERP thử việc và điền ô Mã Ads (ADR-0121). Từ lúc đó người này mới được nhận diện.
- Trước đây, mỗi mã chưa ai giữ có một dòng riêng "Nhân sự mới · MÃ", và Leader gắn mã cho người ngay trong CRM. Vì vậy có hai nơi gắn mã, và bảng nhiều dòng tạm.

## Decision

- **Chỉ ERP gắn mã cho người.**
  - `POST` và `DELETE /api/v1/crm/google/ads-codes/` trả 403 "Mã Ads gắn ở hồ sơ nhân sự ERP (ô Mã Ads).".
  - `GET` vẫn trả bảng để xem. Màn Cấu hình kết nối hiện bảng Mã Ads chỉ đọc.
  - Mã đã gắn trong CRM trước ngày này vẫn giữ, nên số cũ không đổi.
  - Đồng bộ ERP (ADR-0121) không đổi.
  - Các mã gõ nhầm đã sửa (ADR-0118) vẫn có hiệu lực.
- **Mã chưa có người vào một dòng "Chưa nhận diện" mỗi Team.**
  - Dòng gộp CPQC và doanh số của mọi mã chưa ai giữ: chi phí Google và Facebook chưa gán, và đơn của "người theo mã" chưa có chủ.
  - Key `{team}/__unassigned__`, `employee_uuid` rỗng.
  - Dòng hiện cả khi chỉ có đơn, kể cả với người chỉ xem nhân sự Ads.
  - Link "Xem đơn" của dòng mở `employee=unassigned`. Bộ lọc này gồm cả đơn của người theo mã chưa có chủ.
- **Khi ERP điền mã cho người:** báo cáo đọc bảng mã lúc dựng số, nên chi phí và đơn cũ của mã đó tự về người.
  - Đơn đổi tên người qua `release_code` như ADR-0122.
  - Không cần chạy lệnh tính lại.
- **Giữ nguyên:**
  - người theo mã (`code_person`, binding `code:MÃ`);
  - luật đơn vào doanh số Team (ADR-0122);
  - cách đọc biệt danh (ADR-0127).
- **Tab Báo cáo:** chỉ còn tab theo nhân sự ERP.
  - `POST report-tabs/` với `kind` khác `employee` trả 400.
  - Tab mã đã có bị ẩn. Dòng trong DB vẫn giữ, không có migration.

## Consequences

- Leader phải điền Mã Ads ở hồ sơ ERP trước khi người mới được tính riêng. Trước đó, số của người mới nằm trong "Chưa nhận diện" của Team.
- Hồ sơ ERP chỉ có một Mã Ads mỗi người. Người dùng biệt danh khác mã (ADR-0127) sẽ có số biệt danh nằm trong "Chưa nhận diện" cho tới khi có cách ghi thêm biệt danh ở ERP.
- Sửa mã gõ nhầm bằng bút trên dòng "Nhân sự mới" không còn, vì dòng đó đã bỏ.
- Rollback: trả lại bản trước. Không có thay đổi dữ liệu.
