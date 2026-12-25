# ADR 20261225: Nhập Excel nhận bảng công của tháng đang chạy

Nhập Excel đọc được file bảng công HR khi tháng chưa hết: giờ vào/ra của tuần có trong file, ký hiệu công từ đầu tháng tới ngày "Chấm đến".

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/leave_domain/hr_month_parser.ts`, `apps/node-backend/packages/erp/src/leave_domain/actual_attendance.ts`
- Related open decision: `Không có`
- Supersedes: `Không có (bổ sung ADR-0019)`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu "nhập excel cần là nhận dạng được file excel hiện tại, cập nhật số công và thời gian cho đúng file", xem bảng so sánh rồi trả lời "Duyệt, lên dev" ngày 25/12/2026.`

## Decision

1. Ô "Chấm đến" (B5 của tab Bảng công) nằm trước ngày cuối tháng thì file là một phần của tháng. Không có ô đó hoặc là ngày cuối tháng thì kiểm đủ cả tháng như trước.
2. Ngày có ký hiệu mà không có giờ vẫn được nhập. Ngày không giờ, không ký hiệu thì bỏ qua, không đè dữ liệu đang có.
3. Một người có nhiều khối giờ thì gộp lại; cùng một ngày có hai dòng giờ thì báo lỗi. Người không giờ, không công thì bỏ qua và ghi trong phần xem trước.
4. Tên hai tab viết lệch nhau (dấu, "- HCNS", số cuối) vẫn nối được khi chỉ có một khả năng, và được liệt kê trong phần xem trước.
5. Lần chấm duy nhất trong ngày từ 15:00 trở đi là giờ ra.
6. Ngày từ Excel có ký hiệu HR: số công, muộn và sớm theo ký hiệu đó, kể cả khi tính tiền phạt đi muộn (ADR-0171) và Bảng lương.
7. Khi nhập, ký hiệu lấy từ bản Sheet cũ trong khoảng của file được thay; ký hiệu HR sửa tay trên web giữ nguyên. Giờ chấm bằng điện thoại sau ngày "Chấm đến" không bị động tới và không làm lần nhập báo xung đột.

## Consequences

- Không đổi bảng dữ liệu, không đổi màn Nhập Excel.
