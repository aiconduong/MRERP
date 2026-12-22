# ADR-0176: Cộng chi phí và đơn Shopee vào bảng CPQC chính, tổng Team và xếp hạng

- Status: `Accepted`
- Date: `2026-12-21`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/crm/src/domain/cpqc_shopee.ts`, `apps/node-backend/packages/crm/src/domain/shopee_report_view.ts`
- Related open decision: `Không có`
- Supersedes: `Phần "Shopee là một khối riêng" của mục 7 ADR-0149 (khối Shopee riêng vẫn giữ để đối chiếu)`
- Superseded by: `Không có`
- Status rationale: `Người dùng 21/12/2026 yêu cầu điền chi phí Shopee API vào bảng chi phí chính; "hiện tại shopee đang khong có sheet, toàn bộ chi phí hiển thị trên đó".`

## Context

- ADR-0149 đọc chi phí "Dịch vụ Hiển thị" và đơn Shopee theo shop, gắn shop cho người giữ. Số đó mới chỉ hiện ở khối Shopee riêng, không vào bảng CPQC chính, nên tổng Team, Bảng xếp hạng và Top doanh số chưa có Shopee.
- Bảng xếp hạng, Top doanh số và tổng Team đều đọc lại `report_cpqc` của từng Team.
- Shopee không có Sheet: toàn bộ chi phí và đơn Shopee chỉ đến từ API.

## Decision

1. Ở bảng CPQC cả Team và khối FB, mỗi ngày của người giữ shop được cộng thêm:
   - chi phí Shopee (đổi VND theo tỷ giá tháng của Team) vào CPQC;
   - số đơn Shopee (theo ngày đặt, bỏ đơn huỷ) vào số đơn, tổng tiền đơn vào doanh số (đủ 100%, chỗ hiển thị vẫn nhân 90% như ADR-0075).
2. Shop chưa gắn người vào dòng "Chưa nhận diện" của Team. Người giữ shop chưa có dòng trong bảng thì có dòng mới theo tên ERP.
3. Đơn Shopee được cộng mọi ngày, kể cả ngày Team đã nhập Sheet, vì Sheet không có đơn Shopee (khác Webcake). Nếu sau này Team nhập đơn Shopee vào Sheet thì tắt `SHOPEE_SALES_ON_SHEET_DAYS`.
4. Không cộng ở khối GG, và không cộng khi đang lọc một tài khoản Facebook. Ở khối FB của Team chia khối, nhân sự Ads Google không được thêm dòng.
5. Ngày có tiền tệ chưa có tỷ giá tháng: không cộng tiền (không hiện số 0 giả), ngày đó ghi chưa đủ (`cost_complete` false, doanh số `sales_partial`) và có cảnh báo.
6. Mỗi ô có thêm `shopee` (chi phí, đơn, doanh số Shopee của ngày) để xem phần nào là Shopee. Báo cáo trả `shopee_included: true`.

## Consequences

- Tổng Team, Bảng xếp hạng (người có vị trí "Ads Shopee" đã nằm trong danh sách Ads) và Top doanh số có số Shopee ngay khi đọc lại (bộ nhớ xếp hạng 60 giây).
- Vẫn là chỗ đoán, phải kiểm bằng app thật: tên trường Shopee, và đơn huỷ chỉ gồm `CANCELLED`, `IN_CANCEL` (`shopee_report.CANCELED_STATUSES`).
- Dấu "có số mới" của báo cáo (report_freshness) chưa theo dõi dữ liệu Shopee; số Shopee mới hiện ở lần tải lại.
