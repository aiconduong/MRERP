# ADR-0167: Quy tắc tên camp của từng Team; thẻ vị trí ở Nhân sự

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/crm/src/domain/camp_rules.ts`, [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 18/12/2026: "trong phần CRM chỗ cấu hình kết nối, kế toán, leader, CEO, admin có quyền đặt rule (cách đặt tên cho camp) và thêm cách lọc ai là ads google, ai là ads facebook, ai là tester toàn bộ phải thể hiện lên cái card"; duyệt mockup: "Duyệt, làm thật"`

## Context

- Chi phí quảng cáo tính cho người theo mã Ads đứng đầu tên camp. Mỗi người đặt phần còn lại một kiểu, nên khó biết camp nào thiếu ngày, thiếu chữ VIT hoặc sai mã.
- Kế toán không có quyền ghi CRM và không vào được Cấu hình kết nối (ADR-0090), vì màn này có khóa API.

## Decision

1. CRM → Cấu hình kết nối → Team có tab **Tên camp**. Mỗi Team có danh sách rule riêng. Một rule gồm các ô nối bằng dấu "-": Mã Ads (luôn đứng đầu, bắt buộc), Chữ cố định, Sản phẩm, Ngày, Nhãn; chọn áp cho Google, Facebook hoặc cả hai.
2. Team chưa lưu rule nào thì dùng hai rule mặc định: Camp VIT và Camp Test.
3. **Người sửa:** CEO, Leader của Team, Kế toán và Admin. Người khác đang xem được Cấu hình kết nối thì chỉ xem.
4. **Kế toán** (chức danh "Kế toán" ở Team được đọc toàn công ty, hoặc quyền MRECRM Kế toán) sửa rule của mọi Team đọc được, và chỉ thấy phần này: không thấy Doanh số, CPQC, Sheet, khóa API hay ô tìm kết nối. ERP gửi quyền hẹp này trong ngữ cảnh CRM (`camp_rule_teams`); CRM chỉ chấp nhận nó ở đúng một endpoint. Vai trò CRM của Kế toán không đổi.
5. **Admin** sửa được rule của mọi Team, nhưng không thấy tên camp, mã, nhân sự hay chi phí, giữ nguyên việc Admin không xem số liệu CRM.
6. Rule **chỉ kiểm tên**. Cách tính chi phí không đổi, và CRM không đổi tên camp trên Facebook hay Google.
7. Màn hiện camp có chi phí trong tháng hiện tại. Mỗi camp chỉ đếm ở một rule: rule nó đúng, nếu không thì rule gần nhất. Đuôi "Bản sao" do Facebook tự thêm không tính là sai.
8. Mỗi lần lưu ghi cả danh sách, có số phiên bản (người khác vừa sửa thì báo, không ghi đè) và một dòng nhật ký trước/sau.
9. **Nhân sự** có thêm hàng thẻ Ads Google, Ads Facebook, Tester, Vị trí khác, theo chức danh trong hồ sơ. Bấm thẻ để lọc, dùng chung được với thẻ trạng thái.

## Trade-offs và giới hạn

- Mã được coi là đúng khi có trên ERP, hoặc khi CRM đã nhận ra người của camp đó.
- Không có báo tự động khi ai đó đặt tên sai.
