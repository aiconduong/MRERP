# ADR-0081: Kết quả báo cáo dùng chung cho người đọc cả Team và giữ sẵn sau khi số đổi

- Status: `Accepted`
- Date: `2026-11-17`
- Deciders: Người dùng chốt ngày 17/11/2026: làm cả #9–#13 của đợt tăng tốc B, có worker tính sẵn, bật tải sẵn từng tab ở nền.
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [CRM requirements](../product/crm-requirements.md), [ADR-0062](0062-nonblocking-report-snapshots.md), [ADR-0075](0075-mkt-viewer-sales-display.md)
- Related open decision: `Không có`
- Supersedes: ttl 15 giây và nhịp hỏi đơn 2 giây ghi trong CRM contract
- Superseded by: `Không có`
- Status rationale: Đợt A giảm mở lạnh Tổng hợp sản phẩm từ 8,3 giây xuống khoảng 3,9 giây, nhưng hầu như lần bấm nào vẫn tính lạnh, vì kết quả chỉ giữ 15 giây và mỗi người xem có khoá riêng.

## Context

- **Đã chốt (giữ nguyên):**
  - Bộ nhớ đệm chỉ giữ kết quả tính từ snapshot đã công bố.
  - Khoá phải đổi khi coverage, overlay, Sheet, policy, đơn Webcake, tỷ giá hoặc catalog đổi.
  - Khoá và kết quả đọc cùng một snapshot DB (ADR-0062).
  - Bộ nhớ đệm lỗi thì đi đường không cache.
  - Mỗi request vẫn xác thực ERP và kiểm quyền.
  - Không lưu gì ở localStorage.
- **Vấn đề:**
  - VPS có 1 CPU, gunicorn 1 tiến trình × 2 luồng.
  - Kết quả hết hạn sau 15 giây, nên bấm tab sau 15 giây là tính lại 2–4 giây.
  - Mỗi người xem có khoá riêng, nên người đầu tiên sau mỗi thay đổi luôn chờ.
  - Lệnh hỏi đơn mới chạy 2 giây một lần cho mỗi tab đang mở, tranh CPU với báo cáo.

## Decision

1. **Giữ kết quả 10 phút.**
   - `/reports/products/`, phần Team dùng chung `_team_base` và Tổng hợp MKT (`report_source=facebook_sheet`) giữ 600 giây.
   - Bảng cũ để hiện ngay của Tổng hợp sản phẩm giữ 1800 giây.
   - Khoá vẫn chứa dấu vân tay toàn bộ dữ liệu nguồn, nên số đổi thì khoá đổi ngay; ttl chỉ là giới hạn trên.
   - Phần duy nhất phụ thuộc giờ là cờ "đã chốt ngày" của ngày hiện tại; nó có thể trễ tối đa 10 phút quanh nửa đêm.
2. **Người đọc cả Team có cùng phạm vi thì dùng chung kết quả.**
   - Chỉ áp dụng khi `team_read_access` là `true`.
   - Khoá dùng chung bỏ các trường danh tính không làm đổi báo cáo của người đọc cả Team: `role`, `team_uuid`, `write_teams`, `can_read_contacts`, `company_scope`.
   - Mọi trường khác vẫn nằm trong khoá: danh sách Team, roster, `performance_employees`, quyền đọc, `history_window`, phiên bản policy hiển thị, catalog, tỷ giá.
   - Mọi chỗ dùng `role` trong luồng báo cáo đều đã có điều kiện `not team_read_access`; riêng phạm vi lịch sử nằm trong `history_window`.
   - Team được kiểm bằng `allowed_team` trước khi đọc bất cứ kết quả dùng chung nào.
   - Tham số giao diện `tab` không thuộc khoá. Các tham số còn lại được sắp xếp.
   - Ads bị giới hạn vẫn dùng khoá riêng theo người như trước.
3. **Giữ sẵn trang vừa xem (warmer).**
   - Mỗi request dùng chung ghi lại trang đã xem: đường dẫn, tham số và ctx đã xác thực của người xem, giữ 24 giờ, tối đa 60 trang.
   - Vòng `python manage.py warm_reports --loop` (mặc định 60 giây, biến `CRM_REPORT_WARM_SECONDS`) kiểm một dấu vân tay rẻ của dữ liệu từng Team/kỳ. Khi dấu đó đổi, nó gọi lại đúng các trang ấy qua view có cache, như người xem gọi.
   - Warmer không bao giờ phục vụ ai. Người xem chỉ nhận kết quả khi khoá khớp phạm vi đã xác thực của chính họ và dữ liệu hiện tại.
   - Dấu vân tay rẻ chỉ quyết định lúc nào làm nóng lại. Nếu nó sót một thay đổi, người xem chỉ phải tự tính như cũ, không bao giờ nhận số cũ.
4. **Nhịp hỏi đơn mới 30 giây.** Webcake-version 2 giây → 30 giây cho cả Tổng hợp sản phẩm và Tổng hợp MKT. Freshness vẫn 30 giây; quay lại trang (focus) vẫn hỏi ngay.
5. **Giao diện nhớ theo tab và tải sẵn.**
   - Tổng hợp sản phẩm nhớ bảng theo từng tab (tổng Team và từng Ads, tối đa 40). Sau khi trang rảnh, nó tải sẵn từng tab một, dừng khi người dùng bấm, đổi phạm vi hoặc ẩn trang.
   - Tổng hợp MKT nhớ bảng theo bộ lọc.
   - Bộ nhớ chỉ sống trong trang, không localStorage.

## Options considered

- **Một response chứa mọi tab:** khoảng 9 × 400 KB mỗi lần mở. Bị loại vì nặng hơn tải sẵn từng tab từ cache.
- **Worker tự dựng ctx bằng `automation_context`:** ctx đó khác ctx của người xem thật (danh sách Team, `team_read_access`, `employee_uuid`), nên kết quả nằm dưới khoá không ai đọc. Bị loại; dùng ctx đã ghi lại từ chính request của người xem.
- **Celery beat:** VPS lọc beat chỉ còn hai task thu thập (`ops/vps/facebook_celery.py`), và crm-worker đang chạy image cũ hơn. Chọn vòng management command dùng cùng image với crm-backend để không đổi worker thu thập.

## Consequences

- **Tích cực:** tab đã xem hoặc đã tải sẵn hiện ngay; lần đầu sau khi số đổi thường đã có sẵn trong vòng khoảng 1 phút.
- **Đánh đổi:**
  - Đơn mới hiện chậm hơn tối đa khoảng 30 giây.
  - Warmer tốn CPU mỗi khi có thay đổi (Team lớn khoảng 15–25 giây CPU mỗi lượt).
  - Redis report-cache giữ thêm ctx người xem đã xác thực (roster, không có secret) trong 24 giờ.
- **Rủi ro và kiểm soát:**
  - Dùng chung giữa nhiều người xem là thay đổi bảo mật.
  - Test bắt buộc: Ads bị giới hạn không nhận kết quả dùng chung; roster hoặc Team khác thì khoá khác; Team ngoài phạm vi trả 403 trước khi đọc cache; dữ liệu đổi thì khoá đổi.
- **Rollback:** đặt lại image crm-backend trước đó và dừng container warmer. Không có migration.

## Chưa quyết định

- Có làm nóng cả các tháng cũ không (hiện chỉ trang đã được xem trong 24 giờ).
- Chu kỳ warmer khác 60 giây theo tải thật.
