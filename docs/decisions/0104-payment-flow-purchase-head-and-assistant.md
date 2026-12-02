# ADR-0104: Đề nghị thanh toán thêm bước Trưởng bộ phận mua và bước Trợ lý

- Status: `Accepted`
- Date: `2026-11-21`
- Deciders: Người dùng chốt ngày 21/11/2026:
  - gửi ảnh màn hình Cài đặt với thứ tự Leader → Trưởng bộ phận mua → Kế toán thanh toán → Kế toán tổng hợp → Kế toán trưởng → Trợ lý → CEO → Thủ quỹ, và yêu cầu "sửa đổi giao diện y như trên + các bước duyệt đúng như thứ tự trên";
  - chọn "Thành bước riêng": Trưởng bộ phận mua là một bước ngay sau Leader, Trợ lý là một bước riêng trước CEO và không duyệt thay CEO, áp dụng cho Đề nghị thanh toán.
- Related source of truth: [Yêu cầu chính thức](../product/approval-requirements.md), [Hợp đồng approval](../architecture/approval-contract.md)
- Related open decision: `Không có`
- Supersedes: phần các bước Đề nghị thanh toán của [ADR-0100](0100-purchase-approval-and-payment-flow.md).
- Superseded by: `Không có`
- Status rationale: Bộ phận kế toán xác nhận thứ tự duyệt thực tế của Đề nghị thanh toán khác thứ tự đã làm theo ADR-0100.

## Decision

- Đề nghị thanh toán có 9 bước:
  1. Leader bộ phận: đồng ý, hoặc yêu cầu bổ sung.
  2. **Trưởng bộ phận mua** xác nhận.
  3. Kế toán thanh toán kiểm chứng từ: đồng ý, hoặc yêu cầu bổ sung.
  4. Kế toán tổng hợp.
  5. Kế toán trưởng.
  6. **Trợ lý** kiểm tra.
  7. CEO duyệt, hoặc người nhận uỷ quyền CEO trong ngày.
  8. Thủ quỹ chi tiền, ghi số phiếu chi.
  9. Kế toán trưởng khoá hoàn tất.
- Ở Đề nghị thanh toán, Trợ lý không còn duyệt thay CEO. Ở Trình ký, Khác và Duyệt chủ trương, Trợ lý vẫn duyệt thay được bước CEO như trước.
- Vẫn chỉ Leader và Kế toán thanh toán được yêu cầu bổ sung. Hai bước mới không trả về.
- Thiếu Trưởng bộ phận mua hoặc Trợ lý thì không gửi được Đề nghị thanh toán, và màn hình báo vị trí còn thiếu. Người tạo giữ đúng vị trí của bước nào thì bước đó được bỏ qua như các bước khác.
- Màn hình Cài đặt xếp người duyệt theo đúng thứ tự trên.
- Duyệt chủ trương giữ nguyên các bước của ADR-0100.

## Consequences

- Migration `approval_domain.0005` đổi số bước của các Đề nghị thanh toán đã có sang chỗ mới. Đề nghị đã qua chỗ của bước mới thì không quay lại bước đó.
- Test `approval_domain.tests.PurchasePaymentTests` kiểm tra:
  - thứ tự mới;
  - Trưởng bộ phận mua và Trợ lý không trả về được;
  - CEO không duyệt được ở bước Trợ lý;
  - Trợ lý không duyệt được ở bước CEO.
