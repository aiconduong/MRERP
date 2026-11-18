# ADR-0087: Báo cáo chi phí chọn Thị trường rồi Team

- Status: `Accepted` (đã hiện thực 18/11/2026)
- Date: `2026-11-18`
- Deciders: Người dùng duyệt mockup `prototype/report-markets/` ngày 18/11/2026.
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [CRM contract](../architecture/crm-contract.md), [ADR-0084](0084-monthly-fx-day-five-and-target-notice.md) (thị trường của nhân sự)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Kế toán cần xem chi phí nhiều Team như Sheet: chọn thị trường (Philippines, Thái Lan, Malaysia) rồi tới Team.

## Decision

**Thị trường của Team suy từ nhân sự.**
- ERP đã lưu thị trường cho từng nhân sự (ADR-0084: PH, TH, MY). Team thuộc thị trường của các nhân sự trong Team.
- Không thêm trường thị trường cho Team.
- Team có nhân sự thuộc nhiều thị trường thì CRM cảnh báo để HR sửa, không tự đoán.
- Dữ liệu 18/11: EDU, Sàn, Trend Ads, Trend Test thuộc Philippines; Thái Lan thuộc Thái Lan; Malaysia thuộc Malaysia. BackOffice và CEO không có thị trường.

**Giao diện Báo cáo chi phí (Tổng hợp MKT):**
- Hàng điều khiển thêm nút chọn **Thị trường** đứng trước ô Team. Mỗi nút ghi số Team và tiền tệ (PHP, THB, MYR).
- Ô Team chỉ liệt kê Team của thị trường đang chọn, kèm lựa chọn **Tất cả Team**.
- **Tất cả Team của một thị trường:**
  - Khối đầu là **Tổng thị trường**, cùng cột TARGET / ADS / tỷ giá theo tiền tệ của thị trường.
  - Bên dưới, mỗi Team một khối 4 chỉ số (CPQC, Doanh số, Số đơn, %CPQC) theo ngày và Tổng kỳ. Team xếp theo doanh số giảm dần.
  - Bấm tên Team để xem từng nhân sự như màn hiện tại.
- Thị trường chỉ có một Team thì mở thẳng Team đó.
- Màu %CPQC giữ như hiện tại.
- Chưa làm lựa chọn "Tất cả thị trường".

**Quyền:**
- Ai thấy thị trường nào do Team được cấp quyết định.
- CEO và Kế toán thấy mọi Team nên thấy cả ba thị trường.
- Leader chỉ có Team của mình nên không thấy nút chọn thị trường.
- Không mở thêm quyền.

## Hiện thực 18/11/2026

- ERP `crm_bridge`: mỗi nhân sự trong context CRM có `market`. Mỗi Team (cả `teams`, `write_teams`, `webcake_teams`) có `market` (mã chung của các nhân sự, rỗng nếu chưa có hoặc nhiều thị trường) và `markets` (danh sách mã).
- Tỷ giá đã lưu theo Team và tháng (`SalesExchangeRate`), nên Team Thái Lan và Team Malaysia tự đặt THB/VND, MYR/VND. Không thêm bảng tỷ giá theo tiền tệ.
- "Tất cả Team" gọi `GET /api/v1/crm/reports/` cho từng Team của thị trường. Cách gọi giống khi mở từng Team, nên dùng chung cache và quyền. Giao diện cộng các Team lại.
  - Ô thiếu dữ liệu của một Team bị bỏ khỏi tổng thay vì làm cả thị trường thành trống.
  - Không thêm API CRM.
- URL: `market=PH|TH|MY` cùng `team=` rỗng là chế độ Tất cả Team. Chọn thị trường chỉ có một Team thì mở thẳng Team đó.

## Consequences

Kế hoạch ban đầu (đã điều chỉnh theo mục Hiện thực):
1. ERP gửi thị trường của nhân sự trong context CRM. CRM tính thị trường của Team và cảnh báo khi Team có nhiều thị trường.
2. API báo cáo nhận `market` và trả **Tổng thị trường** cùng tổng từng Team. Dùng lại kết quả báo cáo theo Team đã cache (ADR-0081), không tính lại từng đơn mỗi lần mở.
3. Tỷ giá tháng theo từng tiền tệ (THB/VND, MYR/VND), cách đặt như PHP/VND hiện nay. Thiếu tỷ giá thì báo thiếu, không coi là 0.
4. Test: quyền theo vai trò, Team nhiều thị trường, thị trường một Team, tổng thị trường bằng tổng các Team.
