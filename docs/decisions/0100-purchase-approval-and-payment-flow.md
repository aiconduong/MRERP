# ADR-0100: Duyệt chủ trương và Đề nghị thanh toán trong module Yêu cầu

- Status: `Accepted`
- Date: `2026-11-20`
- Deciders: Người dùng chốt ngày 20/11/2026, theo thứ tự:
  - gửi mô tả hai luồng của kế toán trưởng: "chủ trương là có cho mua hay ko", "nếu ko duyệt chủ trương sẽ ko đc mua, mà ko đc mua sẽ ko đc thanh toán";
  - "kế toán khóa là kế toán trưởng", "chỉ trả về ở luồng chị ấy nói", tính cả trường hợp Leader hoặc Thủ quỹ tự đề xuất;
  - Thủ quỹ tự đề xuất: "tạm thời không tự ý quyết vấn đề này, tính sau";
  - "chỉ sửa luồng và 1 chút giao diện, cấu tạo vẫn y nguyên của bản VPS";
  - chọn "Theo mặc định" cho các điểm còn mở (xem phần Decision, mục 5).
- Related source of truth: [Yêu cầu nghiệp vụ Approval](../product/approval-requirements.md), [Approval contract](../architecture/approval-contract.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0093](0093-official-request-approval.md). Thay hai loại "Đề nghị chi tiền" và "Phê duyệt thanh toán" bằng Duyệt chủ trương và Đề nghị thanh toán.
- Superseded by: [ADR-0104](0104-payment-flow-purchase-head-and-assistant.md), phần các bước Đề nghị thanh toán.
- Status rationale: Kế toán trưởng mô tả hai luồng nối nhau: xin phép mua, rồi mới thanh toán. Người dùng duyệt mockup `prototype/official-request-v2` và yêu cầu giữ nguyên màn hình Yêu cầu đang chạy, chỉ thay luồng.

## Decision

**1. Hai loại mới, cùng màn hình cũ.** Menu, tab, danh sách, khung chi tiết, Lưu trữ, Cài đặt, tệp bằng chứng, nhắc hạn và quyền xoá của Admin giữ nguyên. Form tạo yêu cầu có 4 loại:
- Duyệt chủ trương;
- Đề nghị thanh toán;
- Trình ký;
- Khác.

Trình ký và Khác giữ luồng cũ: Leader → Thủ quỹ → CEO → Kế toán trưởng. Hai loại tiền cũ không tạo mới được. Yêu cầu cũ vẫn xem được và chạy tiếp theo luồng cũ.

**2. Duyệt chủ trương: có cho mua không.**
1. Leader nhận xét. Muốn đổi loại hàng thì ghi vào nhận xét.
2. Người mua của nhóm hàng gửi 1–3 báo giá, mỗi báo giá có thể kèm tệp.
3. Leader xác nhận một báo giá. Số tiền của chủ trương lấy theo báo giá này.
4. Trưởng bộ phận mua xác nhận.
5. CEO duyệt hoặc **không duyệt**. Không duyệt thì yêu cầu đóng, bắt buộc ghi lý do.
6. Kế toán thanh toán xác nhận đã nhận để chuẩn bị nguồn tiền.

Luồng này không có bước trả về. Tệp khi gửi là tuỳ chọn.

**3. Đề nghị thanh toán: chi tiền cho thứ đã duyệt.**
- Chỉ người tạo chủ trương mới tạo được đề nghị thanh toán, và chỉ khi chủ trương đã được duyệt.
- Mỗi chủ trương thanh toán một lần. Số tiền không vượt số đã duyệt. Bắt buộc có hoá đơn hoặc chứng từ.

Các bước:
1. Leader bộ phận.
2. KT thanh toán.
3. KT tổng hợp.
4. Kế toán trưởng.
5. CEO.
6. Thủ quỹ chi tiền, bắt buộc ghi số phiếu chi.
7. Kế toán trưởng **khoá hoàn tất** sau khi đối chiếu 3 mục: hoá đơn, phiếu chi có chữ ký, đã hạch toán.

Đã chi mà chưa khoá thì việc nằm trong "Cần tôi xử lý" của Kế toán trưởng. Kế toán trưởng thấy cảnh báo đỏ.

Chỉ **Leader** và **KT thanh toán** được "Yêu cầu bổ sung". Đề nghị quay về người tạo; trình lại thì về đúng người đã trả về.

**4. Người tạo đặc biệt.**
- Leader của Team, người không thuộc Team, CEO và Admin: bỏ bước Leader. Ở bước xác nhận báo giá, chính người tạo chọn báo giá, vì đó là chọn hàng chứ không phải duyệt.
- CEO và Admin: bỏ bước CEO.
- Các bước Bộ phận mua, xác nhận báo giá, Thủ quỹ chi và Kế toán trưởng khoá không bao giờ bị bỏ qua. Nếu không có người khác người tạo để làm thì không gửi được, và ERP báo rõ vị trí còn thiếu. Vì vậy Thủ quỹ tự đề xuất trong khi chỉ có một Thủ quỹ thì chưa gửi được; cách xử lý sẽ quyết sau.

**5. Mặc định người dùng chọn ngày 20/11/2026.**
- Trình ký và Khác giữ luồng cũ.
- Mỗi chủ trương thanh toán một lần, không vượt số đã duyệt.
- Hạn 8 giờ làm việc và nhắc mỗi 2 giờ áp cho từng bước.
- CEO tự tạo thì bỏ bước CEO.
- Uỷ quyền CEO trong ngày và Trợ lý vẫn áp ở bước CEO.
- CEO hoặc Admin nhập nhóm hàng và người mua trong Cài đặt. Nhóm chưa có người mua thì không gửi chủ trương được.

**6. Vị trí mới trong Cài đặt.**
- Kế toán tổng hợp: một người, phải có chức danh "Kế toán".
- Trưởng bộ phận mua: một người.
- Nhóm hàng: tên, người mua, bật hoặc tắt.

Kế toán tổng hợp được xem Lưu trữ.

## Consequences

- Migration `approval_domain.0004`:
  - bảng `PurchaseCategory` và `RequestQuote`;
  - các cột `category`, `parent`, `chosen_quote`, `voucher_no` trên `OfficialRequest`;
  - trạng thái `refused` và hành động `refuse`;
  - hai vị trí mới;
  - ràng buộc bước 0–6.
- API thêm:
  - `POST requests/<uuid>/quotes/` và `quotes/<uuid>/delete/`;
  - `settings/categories/`;
  - `decide` nhận `quote`, `voucher_no`, `confirm_lock` và quyết định `refuse`;
  - `form-options` trả `routes`, `missing_by_kind`, `categories`, `payable`, `pending_lock`.
- Người xem theo bước:
  - người mua thấy chủ trương từ bước báo giá;
  - mỗi vị trí kế toán thấy yêu cầu từ bước đầu tiên của vị trí đó.
- Admin không xoá được chủ trương đã có đề nghị thanh toán. Phải xoá đề nghị thanh toán trước.
- Test `approval_domain.tests.PurchasePaymentTests` kiểm tra:
  - luồng chủ trương và báo giá;
  - không trả về, CEO không duyệt;
  - thanh toán: trả về, phiếu chi, khoá;
  - Leader và CEO tự tạo;
  - nhóm hàng thiếu người mua;
  - quyền xem;
  - Cài đặt;
  - xoá.
