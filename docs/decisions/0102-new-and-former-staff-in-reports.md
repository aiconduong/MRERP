# ADR-0102: Người mới và người đã nghỉ trong báo cáo

- Status: `Accepted`
- Date: `2026-11-20`
- Deciders: Người dùng duyệt kế hoạch và mockup ngày 20/11/2026, sau khi xác nhận với HR: "mọi nhân sự luôn giữ mã của mình đến khi nghỉ"; người nghỉ thì "mã đấy coi như bị xóa sổ".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0096](0096-google-ads-cost-sync.md), [glossary](../glossary.md)
- Related open decision: [OD-33](open-decisions.md) (thông báo tự động cho HR và Leader).
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng muốn một quy tắc chung cho cả hệ thống thay vì xử lý từng người (trường hợp KHANHDN, Trend GG 1–14/11/2026).

## Bối cảnh
- ERP chỉ gửi cho CRM người đang Thử việc hoặc Chính thức. Ai nghỉ thì chi phí cũ của họ trong báo cáo dựng lại lúc xem (khối GG) rơi vào "Chưa nhận diện".
- Có người đã nghỉ mà chưa từng có hồ sơ ERP (KHANHDN), nên không gắn được chi phí cho ai.
- Người mới vào chạy camp trước khi có hồ sơ (DONGNT).

## Quyết định
1. **Mã giữ vĩnh viễn.** Mỗi người giữ mã nhân sự và mã Ads của mình tới khi nghỉ. Nghỉ rồi thì mã bị xóa sổ: không gỡ, không cấp cho người khác.
   - Mã ERP đã duy nhất (không phân biệt hoa thường) và hồ sơ không bị xóa.
   - Mã Ads (`AdsCodeAlias`) duy nhất toàn hệ thống. Mã của người đã nghỉ bị khóa: API gỡ trả lỗi "đã xóa sổ".
2. **Chi phí đi theo người đã chạy, ở mọi ngày đã chạy.**
   - Ngữ cảnh ERP→CRM có thêm `former_employees` (Nghỉ việc hoặc Tạm nghỉ, các Team được xem): `uuid, code, name, job_title, team_uuid, status, left_on`.
   - Danh sách này chỉ dùng để gán chi phí. Không vào ô chọn người (trừ ô gắn mã Ads), không vào xếp hạng, Webcake hay quyền.
   - Khối GG gán camp cho người đã nghỉ và hiện dòng "Tên · đã nghỉ dd/mm".
   - Camp vẫn tiêu tiền sau ngày nghỉ: vẫn ghi cho người đó, báo cáo kèm cảnh báo.
   - Facebook đã giữ danh tính ghi nhận lúc đọc (`CampaignDay.employee_uuid`), nên chi phí cũ không đổi.
3. **Hồ sơ đã nghỉ (lưu trữ).**
   - HR (quyền thêm nhân sự) tạo hồ sơ cho người đã nghỉ chưa từng có hồ sơ: mã, họ tên, Team, chức danh, ngày nghỉ.
   - Hồ sơ ở trạng thái Nghỉ việc, không tài khoản, không quyền; có `EmploymentTransition` và Audit.
   - API: `POST /api/v1/people/employees/archived/`.
4. **Người mới.**
   - Camp có mã chưa ai giữ hiện "Chưa nhận diện · MÃ".
   - Báo cáo nhắc mã lạ đang tiêu tiền, kèm nút "Gắn mã" mở Kết nối Google → Mã Ads.
   - HR tạo hồ sơ, Leader gắn mã, chi phí cũ tự về đúng người vì báo cáo gán lúc dựng.

## Hệ quả
- Danh sách người đã nghỉ nằm trong khóa cache báo cáo, nên báo cáo tự làm mới khi có người nghỉ.
- Muốn khớp Sheet kế toán chia theo tên tài khoản (TULT/KHANHDN) cần quyết định riêng; ADR này vẫn chia theo mã đầu tên camp.

## Không làm
- Không gửi thông báo tự động cho HR hoặc Leader ([OD-33](open-decisions.md)).
- Không tạo "người ngoài hệ thống" trong CRM; ERP vẫn là nguồn chuẩn của Employee.
