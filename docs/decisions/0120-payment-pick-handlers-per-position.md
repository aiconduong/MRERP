# ADR-0120: Đề nghị thanh toán chọn người cho từng vị trí như Cài đặt

- Status: `Accepted`
- Date: `2026-12-01`
- Deciders: Người dùng, 01/12/2026: "ở yêu cầu đề nghị thanh toán thay vì chỉ chọn 1 người để xử lý, hãy cho chọn y hệt như trong phần cài đặt này; leader thì là leader của người đó (trường hợp leader là người tạo yêu cầu thì bỏ qua); cho chọn hết tất cả y như trong ảnh và y như ô trống thể hiện ngoại trừ leader và CEO".
- Related source of truth: [ADR-0104](0104-payment-flow-purchase-head-and-assistant.md), [ADR-0110](0110-request-stand-in-handler.md), [ADR-0117](0117-payment-without-purchase.md)
- Supersedes: ô duy nhất "Người xử lý thay" của ADR-0110, **chỉ cho Đề nghị thanh toán**. Duyệt chủ trương, Trình ký và Khác giữ nguyên ADR-0110.
- Superseded by: `Không có`

## Decision

- **Các dòng trong form Đề nghị thanh toán:** form có khối "Người xử lý", xếp như màn Cài đặt:
  - Leader;
  - Trưởng bộ phận mua;
  - Kế toán thanh toán;
  - Kế toán tổng hợp;
  - Kế toán trưởng: lo cả bước duyệt lẫn bước khoá hoàn tất;
  - Trợ lý: tối đa 5 người;
  - CEO;
  - Thủ quỹ: tối đa 2 người.
- **Ô điền sẵn:** mỗi ô điền sẵn người đang giữ vị trí trong Cài đặt, trừ chính người tạo. Vị trí chưa ai giữ thì ô trống.
- **Leader và CEO không chọn được:**
  - Leader là Leader của Team người tạo. Người tạo là Leader thì bước Leader bỏ qua.
  - Team chưa có Leader thì dòng Leader thành ô chọn, như ADR-0110.
  - CEO cố định.
- **Người chọn được:** bất kỳ nhân sự nào đang làm việc và có tài khoản, trừ người tạo (giống ADR-0110).
- **Ô bắt buộc:** ô trống ở bước không bỏ qua được thì phải chọn mới gửi được; form ghi "Chọn người cho: …". Riêng vị trí mà người tạo đang giữ và bước được bỏ qua thì để trống là bỏ qua, như trước.
- **Đổi người chỉ có hiệu lực cho yêu cầu đó:**
  - Ô để nguyên người của Cài đặt thì yêu cầu đi theo Cài đặt như trước, không lưu gì thêm.
  - Ô đổi người thì lưu ở `RequestStandIn` cho riêng yêu cầu đó, mỗi người một dòng; một bước có thể có nhiều người (Trợ lý, Thủ quỹ). Ai trong số đó cũng duyệt được bước ấy.
  - Lựa chọn được ghi vào Audit lúc tạo.
- **API:** `POST /api/v1/approvals/requests/` nhận `handlers` (JSON `{vị trí: [nhân sự]}`, các vị trí `purchase_head`, `payment_acc`, `general_acc`, `chief`, `assistant`, `cashier`, và `leader` khi Team chưa có Leader). `GET …/form-options/` trả `payment_rows`.
- **Server từ chối khi:**
  - chọn chính mình;
  - chọn người đã nghỉ;
  - chọn quá số người cho phép;
  - chọn vị trí lạ, hoặc chọn cho CEO;
  - chọn Leader khi Team đã có Leader;
  - còn ô bắt buộc chưa chọn.

## Consequences

- Người tạo thấy trước toàn bộ người sẽ xử lý và đổi được cho từng yêu cầu. Cài đặt vẫn là mặc định.
- Bước tiền (Thủ quỹ chi, Kế toán trưởng khoá) có thể do người khác Cài đặt xử lý; mọi lựa chọn có trong Audit (như ADR-0110).
- Migration `approval_domain.0008_stand_in_several_per_step`: ràng buộc `RequestStandIn` đổi từ "một người mỗi bước" sang "không trùng người trong một bước".

## Kiểm chứng

- `approval_domain/test_payment_handlers.py` (6 test):
  - form có đủ vị trí, điền sẵn theo Cài đặt;
  - người được chọn duyệt đúng bước đến khi khoá hoàn tất, người của Cài đặt không duyệt được yêu cầu đó;
  - giữ nguyên thì không lưu gì;
  - các lựa chọn sai bị từ chối;
  - Leader tạo thì bỏ qua Leader, Team chưa có Leader thì phải chọn;
  - vị trí trống phải chọn.
- Toàn bộ `approval_domain`: 71 test qua.
- `apps/mrerp/frontend/e2e/payment-handlers.spec.ts` ở 1280px và 375px:
  - đúng thứ tự dòng như Cài đặt;
  - Leader và CEO cố định;
  - ô trống khoá nút Gửi;
  - nội dung gửi đi có `handlers`.
