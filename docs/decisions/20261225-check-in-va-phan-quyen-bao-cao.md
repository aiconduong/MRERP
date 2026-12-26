# ADR 20261225: Check-in riêng, Leader chọn ai phải báo cáo, người viết chọn người nhận

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/`, `apps/node-backend/schema/erp-report-duty.sql`, `apps/mrerp/frontend/src/reports/`
- Related open decision: `Không có`
- Supersedes: `Phần Check-in của ADR-0170 và mục 9 của ADR-0172 (Check-in của Lịch đòi báo cáo); câu "Leader luôn nhận" của ADR-0172 và ADR-0215`
- Superseded by: `Không có`
- Status rationale: `Người dùng 25/12/2026: "làm thêm phần checkin tách bạch với báo cáo nhưng vẫn trong menu báo cáo / phải phân quyền được báo cáo, đó là ai cần báo cáo ai không, leader có thể chọn đầu mục báo cáo / checkin chỉ cần gửi link sheet và text box"; duyệt mockup: "Duyệt, lên dev"; và về ô Gửi cho ai: "phải cho tùy chỉnh chọn người chứ không fix cứng là leader nữa".`

## Context

Check-in trước đây là một loại sự kiện của Lịch và đòi người tham dự viết báo cáo ngày / tuần / tháng. Việc ai phải gửi báo cáo chỉ có một công tắc cho cả công ty. Leader luôn là người nhận và không gỡ ra được.

## Decision

1. Menu Báo cáo có ba mục: **Báo cáo**, **Check-in**, **Cài đặt**. Mục Check-in luôn hiện với mọi người; ai chưa được chọn thì thấy "Leader chưa yêu cầu bạn Check-in" (người dùng 25/12: "Luôn hiện Check-in"). Mục Cài đặt chỉ hiện với người có nhân sự gửi báo cáo cho mình (Leader, CEO).
2. **Check-in** là một link và một ô chữ, mỗi ngày làm việc một lần, bảng riêng `report_domain_checkin`. Chỉ người được chọn mới gửi; chỉ Leader của họ đọc. Sửa được trong ngày; ngày đã qua gửi bù được một lần. Chỉ nhận link `http(s)`. Leader nhắc được, tối đa một lần mỗi giờ.
3. **Ai phải gửi:** Leader tích từng người (hoặc cả Team) cho Check-in, Ngày, Tuần, Tháng, Ads / Test. Leader đặt cho người của mình, CEO đặt cho các Leader; HCNS không đặt. Máy chủ từ chối người ngoài.
4. Chưa ai chọn thì giữ như cũ: Ads / Test phải gửi, Ngày / Tuần / Tháng tùy ý, không có Check-in. Khi Leader đã tích ít nhất một lần ở một loại Ngày / Tuần / Tháng thì trong nhóm đó, ai không được tích là không phải gửi và không thấy loại đó.
5. Chỉ tính thiếu từ ngày được tích, không tính ngược.
6. **Đầu mục báo cáo:** tối đa 8 mục cho mỗi loại Ngày / Tuần / Tháng, chung cho cả Team. Có đầu mục thì form là từng ô theo mục. Báo cáo đã gửi giữ đầu mục lúc gửi. Báo cáo Ads / Test không có đầu mục.
7. **Người nhận do người viết chọn**, gồm cả Leader. Leader có sẵn lần đầu và gỡ ra được; phải còn ít nhất một người. Lần sau lấy lại người nhận của lần trước. Leader bị gỡ ra vẫn thấy là đã gửi (để biết ai thiếu), nhưng máy chủ không trả nội dung, tệp và ảnh.
8. Sự kiện loại Check-in của Lịch vẫn lặp và nhắc như cũ nhưng chỉ dẫn sang mục Check-in, không đòi báo cáo. Người tạo sự kiện không còn tự nhận báo cáo của người tham dự.

## Consequences

- Người tạo Check-in của Lịch mất quyền đọc các báo cáo trước đây họ chỉ đọc được nhờ sự kiện đó.
- Phải chạy `erp-report-duty.sql` trước khi lên bản. File chỉ thêm bảng và cột, bản cũ vẫn chạy được sau khi thêm.

## Verification

- `report_domain/duty.test.ts`, `role.test.ts`, `reports.test.ts`; `e2e/checkin-duty.spec.ts`, `e2e/report-desk.spec.ts`.
