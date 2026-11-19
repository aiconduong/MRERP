# ADR-0092: Khối Ads (Facebook / Google) trong Team trên CRM

- Status: `Accepted`
- Date: `2026-11-18`
- Deciders: Người dùng chốt ngày 18/11/2026, kèm sơ đồ CEO → thị trường → khối:
  - PHIL: FB TREND, GG TREND, FB EDU;
  - THAI: FB, GG;
  - MALAY: FB-GG; ngày 19/11/2026 người dùng sửa: Malaysia cũng chia GG và FB, tên khối là "Trend GG", "Trend FB", "Thái Lan GG", "Thái Lan FB".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [People data contract](../architecture/people-data-contract.md), [Yêu cầu CRM](../product/crm-requirements.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (bổ sung [ADR-0087](0087-cost-report-by-market.md))
- Superseded by: [ADR-0094](0094-ads-units-by-platform.md) cho cách xếp số vào khối (sơ đồ khối và quyền xem vẫn giữ)
- Status rationale: Sơ đồ Team trong ERP giữ nguyên ("đừng có suy diễn"). Đội Ads trong một Team thì chia nhỏ thành khối theo nền tảng quảng cáo.

## Decision

- **Không đổi cơ cấu Team trên ERP.** Team có cờ `ads_unit_split`; migration 0014 bật cờ cho Trend Ads, Thái Lan và Malaysia. EDU không chia.
- **Khối = Team + chức danh trên ERP:**
  - khối FB gồm người chức danh Ads Facebook; khối GG gồm người chức danh Ads Google;
  - Leader, Manager, CEO không thuộc khối nào.
- **Ngữ cảnh ERP → CRM:**
  - mỗi Team có `units` (`['FB','GG']` hoặc rỗng);
  - người xem có `unit_scope` `{team_uuid: 'FB'|'GG'}` khi là Ads Facebook/Google của Team được chia.
  - Leader, Test và người chưa có chức danh không bị giới hạn: Leader xem và sửa cả hai khối; người Test chỉ xem, theo vai trò CRM sẵn có.
- **CRM nhận tham số `unit`**, hoặc giá trị gộp `team=<uuid>:FB` do một middleware tách ra:
  - các màn: Quảng cáo, chi tiết chi phí, báo cáo CPQC / Tổng hợp MKT, Tổng hợp sản phẩm, đơn hàng, xuất đơn, Cần kiểm tra;
  - khối được thu hẹp thành `employee_uuid` thuộc khối;
  - người bị giới hạn luôn bị buộc vào khối của mình; xin khối khác thì nhận 403, khối không hợp lệ thì 400;
  - khoá cache báo cáo có thêm `unit_scope`.
- **"Chưa phân bổ"** (chi phí không nhận ra người chạy) và nhân sự lịch sử không vào khối nào; chỉ hiện khi xem cả Team qua API (không có trong ô chọn). Nhờ vậy không cộng trùng.
- **Giao diện:**
  - ô chọn Team ở bốn màn chỉ liệt kê khối, GG trước FB: `Trend GG`, `Trend FB`, `Thái Lan GG`... Không có lựa chọn "Cả Team"; xem cả Team bằng "Tất cả Team" của thị trường;
  - Team mặc định được chia thì mở ở khối đầu tiên;
  - người bị giới hạn chỉ thấy khối của mình;
  - báo cáo theo thị trường cộng các khối thay cho Team;
  - màn Cấu hình kết nối vẫn theo Team.
- **Trend Test và Sàn** vẫn còn trên ERP nhưng ẩn khỏi CRM (danh sách ẩn trong `team-selection.ts`).

## Consequences

- Thêm hay bỏ chia khối cho một Team là đổi cờ trên ERP, không cần sửa code.
- Tổng thị trường không gồm chi phí "Chưa phân bổ" của Team được chia. Hiện các Team này chưa có nguồn CPQC nên phần đó bằng 0.
- Rollback: đặt lại image ERP/CRM/frontend trước đó. Cờ `ads_unit_split` để lại không ảnh hưởng.
