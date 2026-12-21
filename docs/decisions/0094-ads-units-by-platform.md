# ADR-0094: Khối Ads xếp theo Team → nền tảng → người chạy

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng chốt ngày 19/11/2026:
  - "đầu tiên phải xem người đó ở team nào, sau đó là nền tảng nào, phải đảm bảo mỗi team dùng kết nối cấu hình không bị ảnh hưởng team khác";
  - "data từ facebook thì đổ về bảng của facebook, google đổ về bảng google; sau đó từ hồ sơ nhân sự xác định nhân sự A là ads facebook hoặc google rồi từ đó hiển thị cho nhân sự đó";
  - "google cũng dùng ladipage";
  - đồng ý để khối GG hiện "Chưa có nguồn Google" cho tới giai đoạn 2 của ADR-0091 ("Làm đi").
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [Yêu cầu CRM](../product/crm-requirements.md)
- Related open decision: `Không có`
- Supersedes: phần "khối = người có chức danh" của [ADR-0092](0092-ads-units-in-team.md). Phần sơ đồ khối và quyền xem theo chức danh vẫn giữ.
- Superseded by: `Không có`
- Cập nhật 19/11/2026: khối GG đã có chi phí Google theo [ADR-0096](0096-google-ads-cost-sync.md).
- Status rationale: Khối theo chức danh làm chi phí Facebook của một người chức danh Google rơi vào khối GG, và chi phí không rõ người bị mất khỏi khối.

## Decision

**Thứ tự xếp: Team → nền tảng → người.**

1. **Team.** Mỗi Team chỉ dùng kết nối của chính Team đó:
   - token Facebook, MCC Google và trang Webcake/Ladipage đều gắn với một Team;
   - Team này cấu hình hay đổi kết nối không ảnh hưởng Team khác (đã đúng từ ADR-0090/0091).
2. **Nền tảng quyết định khối.**
   - **Chi phí:**
     - Khối FB là toàn bộ chi phí đọc từ nguồn Facebook của Team, gồm cả dòng "Chưa phân bổ" và nhân sự lịch sử. Không lọc theo chức danh.
     - Khối GG là chi phí từ bảng Google của Team. Bảng `GoogleAdsCampaignDay` hiện chỉ là bản xem thử của ADR-0091: chưa đọc theo lịch, chưa gán nhân sự, chưa lọc VIT. Vì vậy khối GG chưa có chi phí và màn hiện "Chưa có nguồn Google" cho tới giai đoạn 2.
   - **Đơn hàng:** mỗi đơn lưu sẵn cột `platform`, đọc một lần từ link Ladipage khi đơn về:
     - có `fbclid` thì là `facebook`;
     - có `gclid`, `gbraid` hoặc `wbraid` thì là `google`;
     - không có, hoặc có cả hai, thì để trống. `utm_source` không dùng, vì link của công ty để tên campaign ở đó.
   - **Đơn không rõ nền tảng** đi theo chức danh người chạy: Ads Google vào GG; người khác hoặc chưa rõ người vào FB.
3. **Người chạy.** Trong mỗi khối, số tách theo nhân sự như trước, qua mã Ads.

**Cột lưu sẵn:**
- `WebcakeWebhookInbox.platform` và `WebcakeSourceOrder.platform`, có index. Đơn trong sổ đọc nền tảng qua `webcake_report__source__platform`.
- Lọc khối là một điều kiện trên cột, không đọc lại link mỗi lần mở báo cáo.
- Migration 0045 gắn bù cho đơn cũ: lấy từ payload của hàng chờ, rồi từ `details.location` của đơn nguồn.

**Người thấy khối nào:** vẫn theo chức danh trên hồ sơ ERP (ADR-0092):
- Ads Facebook chỉ xem FB; Ads Google chỉ xem GG;
- Leader và Test xem cả hai khối.

**Đơn từ nguồn nhập tay** (Company orders) không có link nên đi theo chức danh.

## Consequences

- **Tổng thị trường:** khối FB đã gồm chi phí "Chưa phân bổ" của nguồn Facebook. Tổng các khối bằng tổng Team, không cộng trùng.
- **Báo cáo CPQC / Tổng hợp MKT / Tổng hợp sản phẩm của khối GG** trống cho tới khi chi phí Google vào CRM. Trong lúc đó doanh số của các đơn Google vẫn hiện ở khối FB của các báo cáo này. Danh sách đơn hàng và Cần kiểm tra đã tách đơn Google sang GG ngay.
- **Giai đoạn 2 Google Ads** (ADR riêng, phiên khác làm): đọc theo lịch vào bảng Google, gán theo mã nhân sự, lọc VIT. Khi xong, `COST_SOURCES` trong `ads_units.py` thêm `GG` và báo cáo đọc bảng Google.
- **Cập nhật 25/11/2026 (đã thay bằng mục 01/12/2026 bên dưới): doanh số CPQC khối GG/FB vẫn tính theo người.** Người dùng chốt "Giữ theo người" sau khi xem mô phỏng đơn GG/FB lẫn lộn (`test_mixed_platform_simulation.py`). Hệ quả đã biết và được chấp nhận:
  - Danh sách đơn tách theo click của đơn, còn CPQC tách theo người. Đơn Google của một Ads Facebook nằm ở khối GG trong danh sách đơn, nhưng doanh số của nó nằm ở bảng FB của CPQC.
  - Ads Facebook có chi phí Google hiện ở cả hai bảng CPQC với cùng doanh số. Tổng Team không cộng trùng, vì khối GG chưa cộng vào tổng Team.
- **Rollback:** đặt lại image CRM và frontend trước. Cột `platform` để lại không ảnh hưởng.

## Cập nhật 01/12/2026: doanh số khối GG/FB theo nền tảng của từng đơn (thay quyết định 25/11)

Người dùng, 01/12/2026: "Sửa theo phương án 2", rồi "Chuyển theo nền tảng" (sau khi được nhắc quyết định "Giữ theo người" ngày 25/11). Hai điều kiện người dùng đặt ra:
1. vẫn chia theo Team trước: GG/FB của Thái Lan không bao giờ lẫn với Malaysia;
2. mỗi Team đi theo nguồn riêng: nguồn Google của Thái Lan khác nguồn của Malaysia.

**Quyết định:**
- Trong một Team đã tách khối, bảng GG cộng đơn có mã click Google (`gclid`, `gbraid`, `wbraid`) và đơn không rõ nền tảng của người Ads Google. Bảng FB cộng các đơn còn lại: mã click Facebook, và đơn không rõ nền tảng của những người khác. Hai bảng cộng lại đúng bằng tổng Team.
- Người có đơn ở cả 2 nền tảng hiện ở cả 2 bảng, mỗi bảng chỉ phần đơn của nền tảng đó. Chi phí giữ như cũ: GG từ Google của Team, FB từ Facebook của Team.
- Áp dụng cho đơn Webcake, LadiPage và POS (cột `platform` của đơn, đọc một lần lúc nhận), ở cột doanh số và ở Tổng hợp sản phẩm.
- Số liệu từ Sheet kế toán (các tháng trước khi chuyển sang Webcake) không có mã click, nên vẫn theo người.
- Team không tách khối và bảng gộp cả Team: không đổi.
- Code: `ads_units.report_order_unit` / `unit_sellers`, `webcake_reporting.apply_report_sales`, `product_report.unit_orders`, `cpqc._report_cpqc`. Test: `test_platform_sales.py`.

## Bổ sung 18/12/2026 (rà soát phân quyền, người dùng: "Sửa tiếp")

Bốn chỗ trước đây bỏ qua khối của người xem, nay theo đúng khối:

- Chi tiết doanh số (`reports/revenue-trace/`): chỉ đơn của khối.
- Bản ghi chi phí, xuất chi phí và báo cáo mặc định (`costs/`, `exports/costs/`, `reports/`): theo cột nền tảng; nền tảng không rõ thì theo chức danh người.
- Hiệu suất tháng (`performance/`): đơn và chi phí theo khối; số đã xác nhận không có nền tảng nên theo chức danh.
- Báo cáo Sheet (`report_source=sheet`): theo chức danh người, vì Sheet không có mã click.

Leader, Test và CEO không đổi. Test: `ads_units.test.ts`.
