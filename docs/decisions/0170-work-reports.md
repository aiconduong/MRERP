# ADR-0170: Báo cáo ngày, tuần, tháng của nhân sự và loại lịch Check-in

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/`, `apps/node-backend/schema/erp-reports.sql`, `apps/node-backend/schema/erp-calendar-checkin.sql`, [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: [ADR-0172](0172-reports-owed-to-leader-from-task-board.md) thay phần nội dung, phạm vi và người nhận của báo cáo; Check-in giữ nguyên
- Status rationale: `Người dùng 19/12/2026: "báo cáo sẽ có báo cáo ngày, tuần, tháng / tất cả nhân sự đều thấy và báo cáo được / có thể chọn người để báo cáo"; "có nút chia sẻ giống tài liệu và ghi chú hiện tại, chọn phạm vi được y hệt như thế"; nội dung "4 ô và tệp đính kèm"; duyệt mockup cùng ngày ("Duyệt, làm tiếp"). Cùng ngày: "ngoài họp, phỏng vấn đào tạo sẽ có thêm một loại nữa là checkin ( chắc chắn phải tích lặp lại , sẽ lặp lại theo ngày, tuần , tháng ) và tính năng báo cáo sẽ đi theo lịch lặp lại"; duyệt mockup Check-in ("Duyệt, làm tiếp"). Sau đó: "ở báo cáo cần làm cái dạng tích box / kiểu to do microsoft ấy / và nó có thể lặp lại được"; duyệt mockup danh sách việc ("Duyệt, làm tiếp").`

## Context

- Nhân sự báo cáo công việc rời rạc qua tin nhắn. ERP cần một chỗ viết và chọn người nhận, dùng cách chia sẻ mọi người đã quen ở Tài liệu (ADR-0152).

## Decision

1. Menu Làm việc có thêm **Báo cáo** với ba loại: ngày, tuần (bắt đầu thứ Hai), tháng. Mọi nhân sự đang làm việc đều viết được.
2. Mỗi người có **một** báo cáo cho mỗi loại trong mỗi kỳ. Viết bù kỳ trước được; không viết cho kỳ chưa tới.
3. Nội dung gồm **danh sách việc tích được** (ít nhất một việc, tối đa 50), danh sách kế hoạch kỳ sau và ô vấn đề; kèm tối đa 5 tệp, mỗi tệp 10 MB, cùng loại tệp với các màn khác. Tiến độ tự tính theo số việc đã tích, không nhập tay. (Thay "4 ô" ban đầu, trước khi lên prod.)
4. Phạm vi giống Tài liệu: **Riêng tư**, chia sẻ cho **người** (Xem hoặc Sửa) và **Team** (Xem), hoặc **công khai toàn công ty**. Báo cáo chưa chia sẻ thì chỉ người viết đọc được, **kể cả Leader, HCNS và CEO cũng không thấy** (máy chủ trả 404).
5. Chỉ người viết đổi phạm vi và xóa. Người có quyền Sửa chỉ sửa nội dung và tệp. Người đọc không thấy danh sách những người nhận khác.
6. Người được chọn đích danh nhận một thông báo trong ERP cho mỗi báo cáo. Chia sẻ cho Team hoặc toàn công ty không gửi thông báo.
7. Lần viết sau điền sẵn người nhận của báo cáo cùng loại gần nhất; người đã nghỉ việc được bỏ ra.

### Danh sách việc và lặp lại

- Người viết và người có quyền Sửa tích ngay trong báo cáo đã lưu, không cần mở form. Người chỉ xem thấy dấu tích nhưng không bấm được.
- Mỗi việc lặp lại được: báo cáo ngày theo cách lặp của Lịch (hằng ngày, theo thứ, hằng tuần, hằng tháng); báo cáo tuần và tháng thì bật hoặc tắt.
- Báo cáo mới tự có, mỗi việc một lần: việc lặp đến hạn trong kỳ, việc chưa xong và kế hoạch của báo cáo cùng loại gần nhất trước đó.
- Bỏ một việc lặp khỏi báo cáo chỉ có tác dụng ở báo cáo đó; chọn "Không lặp lại" mới dừng hẳn. Lưu lại báo cáo cũ không làm sống lại việc đã dừng.
- Chỉ người viết đặt hoặc dừng lặp. Người có quyền Sửa không đổi được việc sẽ hiện ở báo cáo sau của người viết.

### Check-in trong Lịch

8. Lịch có thêm loại **Check-in** (sau Đào tạo). Sự kiện loại này bắt buộc lặp hằng ngày, hằng tuần hoặc hằng tháng; máy chủ từ chối nếu không lặp hoặc lặp theo thứ chọn tay. HR/CEO đổi được tên, màu của loại này nhưng không xóa được.
9. Mỗi lần lặp ứng với báo cáo cùng loại của kỳ **chứa ngày check-in**. Người tham dự (trừ người đã từ chối) viết từ sự kiện hoặc từ màn Báo cáo; người tạo check-in được điền sẵn làm người nhận và vẫn bỏ ra hoặc thêm người khác được.
10. **"Đã gửi"** nghĩa là người tạo check-in đọc được báo cáo của kỳ đó (chia sẻ đích danh, cho Team của họ hoặc công khai). Một báo cáo dùng chung cho mọi check-in cùng loại trong kỳ. Không lưu trạng thái riêng.
11. Người tạo check-in thấy ai đã gửi, ai chưa và mở báo cáo đã gửi. Người tham dự chỉ thấy trạng thái của mình. Báo cáo còn riêng tư thì người tạo chỉ thấy "Chưa gửi", không biết là đã viết.

## Trade-offs và giới hạn

- Nhắc lịch theo giờ của sự kiện như mọi sự kiện khác; không nhắc riêng người chưa báo cáo. Hằng ngày tính cả Chủ nhật.
- Xóa là xóa hẳn cả tệp, không có thùng rác.
- "Báo cáo chi phí" và "Báo cáo" của CRM là màn khác, không liên quan.
