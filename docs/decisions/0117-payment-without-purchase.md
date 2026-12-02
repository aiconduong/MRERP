# ADR-0117: Đề nghị thanh toán không bắt buộc chủ trương

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng, 28/11/2026, xem form Đề nghị thanh toán báo "Bạn chưa có chủ trương nào đã duyệt mà chưa thanh toán…": "không hợp lí, xóa cái lỗi này đi và để người dùng tự do hơn".
- Related source of truth: [ADR-0100](0100-purchase-approval-and-payment-flow.md), [ADR-0104](0104-payment-flow-purchase-head-and-assistant.md), [ADR-0110](0110-request-stand-in-handler.md)
- Supersedes: luật "Đề nghị thanh toán phải theo một chủ trương đã duyệt" của ADR-0100
- Superseded by: `Không có`

## Decision

- **Đề nghị thanh toán gửi được mà không cần chủ trương.** Form bỏ dòng báo lỗi đỏ. Nút loại yêu cầu đổi dòng phụ thành "Xin chi tiền".
- Nếu người tạo có chủ trương đã duyệt chưa thanh toán, form hiện ô **"Theo chủ trương · không bắt buộc"**. Mặc định là "Không theo chủ trương".
  - Khi chọn một chủ trương, các luật của ADR-0100 vẫn áp dụng: chủ trương phải của chính người tạo, đã duyệt, mỗi chủ trương chỉ thanh toán một lần, và số tiền không vượt số đã duyệt.
  - Khi không chọn, không có giới hạn số tiền theo chủ trương.
- Vẫn bắt buộc: số tiền, hóa đơn/chứng từ, ngày cần thanh toán, mức độ, nội dung.
- Đường duyệt không đổi (ADR-0104): Leader → Trưởng bộ phận mua → KT thanh toán → KT tổng hợp → Kế toán trưởng → Trợ lý → CEO → Thủ quỹ chi → Kế toán trưởng khoá. Bước nào chưa có người thì vẫn chọn người xử lý thay (ADR-0110).

## Consequences

- Migration `approval_domain.0007_payment_without_purchase`: ràng buộc tiền đổi sang `official_request_money_fields_v4`. Đề nghị thanh toán vẫn phải có số tiền > 0, nhưng không bắt buộc có chủ trương.
- Khoản chi không qua Duyệt chủ trương không có bước "CEO duyệt chủ trương" trước đó. CEO vẫn duyệt ở đường thanh toán.

## Kiểm chứng

- `approval_domain/test_payment_free.py`:
  - gửi không có chủ trương;
  - ô chủ trương để trống được coi như không chọn;
  - vẫn bắt buộc số tiền và hóa đơn;
  - nếu đã chọn chủ trương thì vẫn kiểm như ADR-0100.
- Các test cũ trong `approval_domain/tests.py` về Đề nghị thanh toán theo chủ trương vẫn qua.
- `apps/mrerp/frontend/e2e/official-request-payment-free.spec.ts`: ở 1280px và 375px, không còn dòng lỗi, nút Gửi bật, và nội dung gửi đi không có `parent`.
