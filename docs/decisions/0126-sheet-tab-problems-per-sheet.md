# ADR-0126: Tab Sheet của Team liệt kê vấn đề theo từng Sheet

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "từ dropdown của sheet đơn hàng hoặc chi phí thì mở ra sẽ thấy các vấn đề tương ứng"; "phải liệt kê ra tài khoản quảng cáo đang thiếu so với sheet / liệt kê đơn hàng mà sheet đã nhận nhưng crm không và ngược lại / liệt kê lí do doanh số đang lệch có phải do tỉ giá không, nếu không thì vì lí do gì"; duyệt mẫu `output/mockups/sheet-van-de.html` bằng "Chốt, code đi".
- Related source of truth: [Hợp đồng CRM](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (mở rộng [ADR-0119](0119-company-sheet-backfill.md) và [ADR-0125](0125-team-blacklist-from-sheet.md); giữ nguyên cách bù đơn và danh sách đen)
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt mẫu giao diện và yêu cầu hiện thực ngày 03/12/2026.

## Context

Người dùng chốt mục đích của Sheet kế toán: đối chiếu số liệu và xem đơn bị thiếu hoặc chưa gửi. ERP vẫn quyết danh sách nhân sự. Phần phát hiện lệch phải chạy được cả khi công ty thôi dùng Sheet. Hai mẫu trước đó bị chê vì phức tạp và không cho biết Team đang có vấn đề gì.

## Decision

1. **Mỗi loại Sheet là một mục mở/đóng** trong tab Sheet của Team: Sheet đơn hàng, Sheet chi phí, Danh sách đen. Mỗi mục có ô dán link và nút Lưu. Tiêu đề mục ghi luôn mức lệch và số việc, hoặc "Ổn".
2. **Việc cần làm lấy từ dữ liệu CRM, không cần Sheet:**
   - **Đơn hàng:**
     - mã Ads chưa có nhân sự: đơn đã cộng dưới "Nhân sự mới · MÃ" theo ADR-0122, cộng đơn còn chờ với lý do mã chưa khớp;
     - người giữ mã đã nghỉ: lý do `employee_left_before_order`;
     - đơn lệch mã.
   - **Chi phí:**
     - token Facebook lỗi;
     - tài khoản mất quyền, bị khóa hoặc tạm dừng;
     - MCC Google không đọc được, lần đọc Google gần nhất bị lỗi;
     - mã trên tên chiến dịch Google chưa có người (chỉ tính tháng hiện tại).
   - Mỗi việc có các bước làm và một nút dẫn tới chỗ sửa: hồ sơ ERP, Cần kiểm tra, hoặc tab CPQC.
3. **Đối chiếu Sheet đơn hàng.**
   - **Cách ghép:** một dòng Sheet và một đơn CRM là cùng đơn khi cùng số điện thoại (khóa số của Team, ADR-0125) và giờ đặt lệch không quá 2 phút. Đây là quy tắc ADR-0119 đang dùng.
   - **Cách tính tiền:** Sheet không có cột tiền, nên dòng Sheet được tính giá theo đúng lựa chọn trên form, giống cách CRM tính. Hai bên quy đổi bằng cùng tỷ giá CRM của tháng. Vì vậy dòng **Tỷ giá** luôn ghi rõ tỷ giá không phải lý do lệch.
   - **Bảng "vì sao lệch"** chia khoản lệch thành:
     - đơn Sheet có mà CRM không có;
     - đơn CRM có nhưng đang chờ kiểm tra;
     - đơn CRM đã loại;
     - đơn CRM có mà Sheet không có;
     - đơn cùng đơn nhưng khác tiền;
     - phí ship (CRM cộng, Sheet không có);
     - dòng Sheet không đọc được giá.
   - Các lý do luôn cộng lại đúng bằng tổng lệch.
   - **Hai danh sách:** "Sheet có, CRM chưa cộng" (kèm lý do) và "CRM có, Sheet không". Số điện thoại che giữa, không trả tên khách.
4. **Sheet chi phí.** Liệt kê mã tài khoản quảng cáo ghi trong Sheet mà CRM chưa đọc: Facebook dạng `act_…` hoặc 14–17 chữ số, Google dạng `123-456-7890`. Lý do có thể là chưa thêm, đã gỡ, hoặc MCC không thấy. Chưa so tổng CPQC cho tới khi có mẫu cột Sheet chi phí.
5. **Chỉ đọc.**
   - API là `GET /api/v1/crm/webcake/manage/sheets/health/?team=&month=YYYY-MM`, dùng cùng quyền với màn Cấu hình kết nối.
   - API không ghi đơn, chi phí hay số báo cáo.
   - Mỗi Sheet được đọc tối đa một lần mỗi 10 phút; lượt bù đơn ADR-0119 dùng chung bản đọc này qua cache. Kết quả của mỗi Team và tháng được giữ 2 phút.
   - Sheet đọc lỗi (ví dụ Sheets API chưa bật) chỉ hiện thông báo; việc cần làm vẫn hiện.

## Consequences

- Không thêm bảng và không có migration.
- Khi Google Sheets API chưa bật, tab chỉ hiện việc cần làm và lời báo chưa đọc được Sheet.
- Phần so tổng CPQC cần file mẫu Sheet chi phí. Đó là một bước sau, không phải quyết định mới.
