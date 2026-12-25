# ADR-0215: Báo cáo Ads / Test chỉ người được chọn ở "Gửi cho" mới đọc; màn viết báo cáo mới

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/role.ts`, `apps/node-backend/schema/erp-role-seen.sql`, `apps/mrerp/frontend/src/reports/RoleReport.tsx`
- Related open decision: `Không có`
- Supersedes: `Mục 5 (phần người cùng Team đọc) của ADR-0174; bố cục màn viết của ADR-0174`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026, sau khi nhân sự phản ánh báo cáo gửi cho sếp mà nhân viên khác vẫn xem được: "tôi muốn nâng cấp giao diện báo cáo và phương thức hoạt động, chọn ai trong báo cáo thì chỉ người đó được nhận"; "giao diện trông quá basic nhưng cũng quá khó hiểu, nhìn vào 1 phát cũng chưa hiểu làm gì". Người dùng duyệt mockup ngày 25/12/2026 sau khi yêu cầu bỏ dòng phụ dưới tiêu đề và câu ví dụ trong ô viết. Các chi tiết người dùng chưa nói rõ ghi ở mục Đề xuất của người làm.`

## Context

- ADR-0174 mục 5: báo cáo đã gửi được cả người cùng Team viết cùng loại báo cáo đọc, dù màn hình có ô "Gửi cho". Nhân sự hiểu "Gửi cho" là danh sách người đọc nên bất ngờ khi đồng đội xem được.
- Màn viết cũ không nói rõ việc cần làm: người nhận nằm trong hộp thoại, ngày đổi bằng mũi tên, danh sách ngày cũ ở cột bên.

## Decision

1. **Ai đọc:** báo cáo Ads / Test đã gửi chỉ được đọc bởi người viết, Leader của người viết, và những người người viết thêm ở "Gửi cho". Người cùng Team không còn tự đọc được, kể cả khi viết cùng loại báo cáo. Ảnh tải về theo đúng quyền này.
2. **Thông báo:** giữ như ADR-0174 mục 8: người được thêm nhận thông báo một lần cho mỗi báo cáo; Leader không nhận thông báo vì đã có danh sách.
3. **Màn viết:** một câu ở đầu nói tình trạng (chưa gửi / đã gửi / nghỉ), không có dòng phụ. Dải 7 ngày của tuần thay mũi tên ngày và danh sách ngày cũ. Form 3 bước đánh số: Dán ảnh, Viết vài dòng (ô trống, không câu ví dụ), Gửi cho ai. Người nhận hiện ngay trên form kèm dòng "Chỉ những người này đọc được"; nút gửi ghi số người nhận.
4. **Khối "Gửi cho bạn"** thay "Báo cáo của Team" và "Ai đã gửi": chỉ hiện báo cáo người khác gửi cho mình trong ngày.
5. Danh sách của Leader / CEO (ADR-0175), nhắc gửi, hạn gửi, Báo cáo khác: không đổi.

## Đề xuất của người làm

Người dùng đã thấy trong mockup và lời giải thích kèm theo, chưa phản đối:

- **Leader luôn là người nhận, không gỡ được**, để danh sách Chưa gửi / Đã gửi và nút Nhắc của ADR-0175 vẫn đúng.
- **"Đã xem":** người viết thấy từng người nhận đã mở báo cáo lúc nào (bảng `report_domain_roleseen`, giữ lần đầu). "Mở" là tải danh sách báo cáo của ngày đó, kể cả màn danh sách của Leader.
- **Báo cáo cũ theo luật mới:** người nhận là cài đặt của người viết cho từng loại báo cáo (không chụp lại theo từng báo cáo), nên đồng đội hết thấy cả báo cáo đã gửi trước đây; gỡ một người thì người đó hết đọc cả báo cáo cũ.

## Consequences

- Nhân sự Ads / Test muốn đồng đội đọc báo cáo thì phải tự thêm họ ở "Gửi cho" (tối đa 10 người).
- Thêm một bảng mới, không sửa bảng cũ; chạy `erp-role-seen.sql` trước khi đổi bản máy chủ.

## Tests

- `role.test.ts`: Leader đọc sau khi gửi; người cùng Team cùng loại không đọc được báo cáo và ảnh (404), chỉ thấy dòng của mình; người khác Team, khác loại, không có loại, CEO, người chưa đăng nhập bị từ chối; người được thêm đọc được và mất quyền khi bị gỡ; giờ đã xem ghi một lần; file SQL chạy lại được.
- `keep-after-reload.spec.ts`: chọn ngày trên dải tuần, F5 giữ ngày.
