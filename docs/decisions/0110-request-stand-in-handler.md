# ADR-0110: Bước chưa có người thì người tạo chọn người xử lý

- Status: `Accepted`
- Date: `2026-11-27`
- Deciders: Người dùng, 27/11/2026:
  - "thay vì hiện ra thông báo này thì sẽ có một ô box chọn (cho tất cả mọi người đưa ra request) để coi như người đó sẽ giải quyết vấn đề đó cho mình, sau đó thì mới đi theo quy trình như y trong cài đặt";
  - chọn "Bất kỳ ai";
  - "quy trình phải ngắn gọn bớt phức tạp nhất có thể": chỉ một ô cho mọi bước trống.
- Related source of truth: [ADR-0093](0093-official-request-approval.md), [ADR-0100](0100-purchase-approval-and-payment-flow.md), [ADR-0104](0104-payment-flow-purchase-head-and-assistant.md)
- Supersedes: luật "thiếu người ở một bước thì chặn gửi, Liên hệ CEO hoặc Admin để gán" của ADR-0093/0100
- Superseded by: `Không có`
- Status rationale: Mô phỏng 13 vai trò × 4 loại yêu cầu với cấu hình đang có (thiếu Trưởng bộ phận mua, Kế toán thanh toán, nhóm hàng) cho thấy 28/52 trường hợp bị chặn gửi. Ngay cả khi đủ người ở mọi vị trí, vẫn còn 7/52 trường hợp bị chặn. Đó là lúc người tạo chính là người duy nhất giữ một bước không được bỏ qua, ví dụ Thủ quỹ tự đề nghị thanh toán, hay người mua tạo chủ trương cho chính nhóm hàng của mình.

## Decision

- Khi tạo yêu cầu có **bước không ai quyết được** cho người tạo này (chưa ai giữ vị trí, hoặc chỉ người tạo giữ vị trí mà bước không được bỏ qua), form hiện **một ô duy nhất "Người xử lý thay"**, thay cho dòng báo lỗi đỏ. Cạnh ô là tên các bước đó. Người được chọn lo **tất cả** các bước đó.
- **Chọn được bất kỳ nhân sự nào đang làm việc và có tài khoản, trừ chính người tạo.** Áp cho mọi người tạo và mọi loại yêu cầu, kể cả bước tiền như Thủ quỹ chi tiền hay Kế toán trưởng khoá.
- Người được chọn chỉ xử lý **đúng bước đó của đúng yêu cầu đó**. Họ được thông báo, xem được yêu cầu, và duyệt hoặc trả về như người giữ vị trí. Các bước còn lại đi theo Cài đặt: tự bỏ qua, thông báo và chuyển người như trước.
- **Có bước trống mà chưa chọn người** thì không gửi được; server báo tên các bước. Server cũng từ chối khi:
  - chọn chính mình;
  - chọn người đã nghỉ hoặc chưa có tài khoản;
  - chọn người khi yêu cầu đã đủ người.
- **Chưa có nhóm hàng nào** thì Duyệt chủ trương gửi được mà không cần nhóm hàng; bước "Bộ phận mua gửi báo giá" dùng người được chọn. Nhóm hàng chưa có người mua thì cũng chọn người như vậy.
- API nhận `stand_in` (một nhân sự). Lưu ở bảng `RequestStandIn`: một dòng cho mỗi bước trống, cùng một người. Lựa chọn được ghi vào Audit lúc tạo.

## Consequences

- Không còn yêu cầu nào bị chặn vì thiếu người. Việc gán vị trí trong Cài đặt vẫn nên làm để người tạo khỏi phải chọn mỗi lần.
- Bước tiền có thể do người được chọn xử lý. Đây là lựa chọn của người dùng: linh hoạt hơn, đổi lại giảm phần tách biệt nhiệm vụ. Mọi lần chọn đều có trong Audit và trong đường duyệt của yêu cầu.
- Migration `approval_domain.0006_request_stand_in`:
  - thêm bảng `RequestStandIn`;
  - đổi ràng buộc `official_request_money_fields` sang v3, cho Duyệt chủ trương không có nhóm hàng.

## Kiểm chứng

- `approval_domain/test_stand_ins.py`:
  - form liệt kê bước còn trống và người chọn được;
  - không chọn thì bị chặn;
  - người được chọn thấy, duyệt, rồi yêu cầu đi tiếp đúng Cài đặt;
  - chọn chính mình, chọn người đã nghỉ, chọn thừa đều bị từ chối;
  - Duyệt chủ trương khi chưa có nhóm hàng.
- `approval_domain/sim_request_flows.py`: 27 luồng khi đủ người, 24 luồng khi thiếu như màn hình. Gửi thật 39/39 yêu cầu Duyệt chủ trương, Trình ký và Khác với các ô chọn người.
- `apps/mrerp/frontend/e2e/official-request-stand-ins.spec.ts`: ở 1280px và 375px, không còn dòng "Liên hệ CEO hoặc Admin", nút Gửi khóa tới khi chọn đủ, và nội dung gửi đi có `stand_ins`.
