# ADR-0172: Báo cáo là việc phải gửi Leader, lấy việc từ Quản lý Task

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/`, `apps/node-backend/packages/erp/src/taskboard_domain/repeat.ts`, `apps/node-backend/schema/erp-report-desk.sql`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 19/12/2026: "báo cáo là việc mỗi tuần, mỗi ngày, mỗi tháng nhân sự phải làm và gửi báo cáo cho leader"; "ô checklist là 1 cái những việc nhân sự phải làm, có thể suy nghĩ tích hợp với quản lý task"; "có thể vài nhân sự sẽ không làm theo kiểu list task như vậy mà là kiểu text box free content"; duyệt mockup cùng ngày ("Duyệt, làm thật").`

## Context

- Bản đầu của Báo cáo ([ADR-0170](0170-work-reports.md)) là chỗ tự viết, tự chọn người xem. Người dùng cần một nghĩa vụ: kỳ nào cũng phải gửi, Leader biết ai chưa gửi, và danh sách việc không phải gõ lại.

## Decision

1. Mỗi nhân sự nợ ba báo cáo: **ngày, tuần, tháng**. Nhân sự gửi **Leader của Team chính**; Leader, Team chưa có Leader và người chưa có Team gửi **CEO**. CEO và tài khoản quản trị không phải gửi.
2. Hạn gửi là **giờ hết ca** (cài ở Chấm công) của **ngày làm việc cuối** trong kỳ của chính người đó. Chủ nhật, ngày lễ, ngày nghỉ chung và đơn nghỉ cả ngày đã duyệt không tính. Cả kỳ đều nghỉ thì không nợ.
3. Gửi trước hạn là đúng hạn, kể cả khi gửi lại sau đó. Quá hạn chưa gửi là **Thiếu** và vẫn gửi bù được. Đã gửi và kỳ đã qua thì khóa.
4. Danh sách việc **là** việc trong Quản lý Task của người đó, không có bản thứ hai: tích, thêm ở một bên thì bên kia đổi theo. Việc mình giao cho người khác không nằm trong báo cáo của mình.
5. Việc lặp lại đặt ngay trên việc. Xong một lượt thì hệ thống tạo lượt kế tiếp. Báo cáo tuần và tháng gộp các lượt thành một dòng kèm số ngày đã làm.
6. Ai không quen danh sách thì chọn **Viết tự do**. Lựa chọn được nhớ cho lần sau; việc người khác giao vẫn hiện để tích.
7. Người nhận đọc **bản chụp lúc gửi**. Sửa sau khi gửi thì phải bấm gửi lại. Bản nháp không ai khác đọc được.
8. Leader thấy ai đã gửi, ai chưa, ai có vấn đề, nhắc được (mỗi người tối đa một lần mỗi giờ) và giao việc từ báo cáo. Người viết thêm được người nhận; người đó chỉ đọc báo cáo được gửi. HCNS và CEO **không** tự thấy báo cáo của nhân sự người khác.
9. Check-in của Lịch giữ như ADR-0170. Người tạo Check-in luôn nhận báo cáo của kỳ đó và không gỡ ra được.
10. Chỉ tính nợ từ ngày ghi ở `report_domain_setting.start_on` (ngày sau khi lên bản này) và từ ngày nhận việc.

## Consequences

- Thay các phần của ADR-0170: danh sách việc riêng trong báo cáo, chọn phạm vi như Tài liệu, quyền Sửa cho người khác và điền sẵn người nhận.
- Bảng cũ giữ nguyên để quay lui. Báo cáo cũ thành bản nháp dạng viết tự do của chính người viết.
- Nộp thiếu báo cáo chưa kéo theo phạt hay điểm đánh giá.
- Leader không nhận thông báo cho từng báo cáo; danh sách Team tôi là chỗ xem.

## Verification

- `npx vitest run packages/erp/src/report_domain packages/erp/src/taskboard_domain`.
- Bấm thử trên máy chủ thật với dữ liệu giả, máy tính 1360 px và điện thoại 390 px.
