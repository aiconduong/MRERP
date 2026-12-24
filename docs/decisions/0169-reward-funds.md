# ADR-0169: Tab Quỹ trong Đánh giá & Đổi thưởng

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/funds.ts`, [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `[ADR-0186](0186-fund-ledger.md) (một phần: sổ thu chi, số âm, quyền xem của người giữ quỹ và vị trí Sếp duyệt); thay một phần bởi [ADR-0202](0202-fund-roles-and-director-rights.md) (chỉ Sếp duyệt thay đổi quỹ)`
- Status rationale: `Người dùng 19/12/2026: "làm cái tính năng thêm sửa xóa quỹ trong phần đổi thưởng, chỉ team backoffice ( HR + leader + kế toán nhìn thấy ) + CEO nhìn thấy … tạo mẫu sẵn cái quỹ trà sữa + hình ảnh minh họa trà sữa thật"; duyệt mockup cùng ngày ("Duyệt, làm thật").`

## Context

- Văn phòng có các quỹ chung (ví dụ trà sữa) và cần một chỗ ghi số tiền mà cả công ty không nhìn thấy.

## Decision

1. Đánh giá & Đổi thưởng có thêm tab **Quỹ**. Mỗi quỹ gồm tên, số tiền, ghi chú và ảnh (6 ảnh có sẵn hoặc ảnh tải lên PNG/JPG/WebP, tối đa 5 MB).
2. Người xem được cũng là người thêm, sửa, xóa được: **CEO (cả tài khoản Admin), HCNS và Kế toán thuộc Team BackOffice, và Leader của Team BackOffice**. Vị trí khác trong BackOffice (Mua hàng, Vận hành, Sale), Leader và nhân sự Team khác không thấy tab.
3. Máy chủ là nơi chặn: mọi đường dẫn `rewards/funds/` trả 403 với người không có quyền. `sees_funds` ở `rewards/wallet/` chỉ để màn hình biết có hiện tab hay không. Quyền tính từ Team và vị trí, không phải một ô trong ma trận phân quyền.
4. Có sẵn **Quỹ trà sữa** với số tiền 0đ để HCNS hoặc Kế toán điền.
5. Hai người cùng sửa một quỹ thì người lưu sau được báo tải lại, không đè lên nhau.
6. Thêm, sửa, xóa đều có dòng nhật ký (số tiền ghi trước và sau). Xóa là ẩn khỏi màn hình; dữ liệu và ảnh vẫn giữ.

## Bổ sung 19/12/2026: 7 ô thông tin

Người dùng: "trong ô box sửa và tạo thêm quỹ quá thiếu thông tin"; chọn "Thêm 7 ô" (không làm sổ thu chi lúc này) và duyệt mockup cùng ngày.

1. "Số tiền" đổi tên thành **Còn lại**. Thêm: **Người giữ quỹ**, Ngân sách mỗi kỳ, Kỳ cấp (hằng tháng / hằng quý / một lần), Nguồn tiền (công ty cấp / nhân sự góp / cả hai), Dùng cho (cả công ty hoặc chọn Team), Chi tối đa mỗi lần, Trạng thái (đang dùng / tạm dừng / đã đóng).
2. Bắt buộc: tên, còn lại, người giữ quỹ. Người giữ phải là nhân sự đang làm việc (không phải tài khoản Admin); người giữ đã nghỉ vẫn hiện cho tới khi có người chọn lại. Giữ quỹ **không** cho thêm quyền xem tab.
3. Thẻ quỹ hiện còn lại trên ngân sách, dưới 20% thì thanh màu cam. Quỹ đã đóng nằm cuối và không cộng vào tổng.
4. Sang kỳ mới số còn lại không tự cộng; mức chi tối đa chỉ để nhắc, máy chủ không chặn.
5. Quỹ có từ trước giữ nguyên số liệu; lần sửa đầu tiên phải chọn người giữ.

## Trade-offs và giới hạn

- Quỹ chỉ có một số tiền, không có sổ thu chi. Cần biết tiền vào ra thế nào thì phải có quyết định mới.
- Quỹ không nối với ví Sao, đổi quà hay Đề nghị thanh toán.
