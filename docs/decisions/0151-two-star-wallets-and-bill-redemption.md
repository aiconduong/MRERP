# ADR-0151: Hai ví sao và đổi quà bằng bill

- Status: `Accepted`
- Date: `2026-12-15`
- Deciders: Người dùng, 15/12/2026. Người dùng mô tả cơ chế sao đang chạy ở work.mrecom.vn và chọn: làm ở mrecom.vn; thay hẳn hạn mức sao Team bằng ví tặng; Kế toán xác nhận chuyển tiền; không chép số dư từ work.mrecom.vn. Người dùng duyệt kế hoạch.
- Related source of truth: [Phase 3](../product/phase-3-requirements.md)
- Related open decisions: `OD-13 (giải quyết một phần)`
- Supersedes: Phần hạn mức sao Team và phần "chưa có tỷ lệ sao/tiền" của [ADR-0020](0020-stars-redemption-and-recognition.md). Phần còn lại của ADR-0020 giữ nguyên.
- Superseded by: `Không có`

## Context

- Ở mrecom.vn chỉ Leader/HR/CEO cấp sao; Leader cấp trong hạn mức Team mỗi tháng. Nhân sự không tặng sao cho nhau được.
- Đổi quà đi `pending → approved → fulfilled` do HR/CEO duyệt, không có bill và không có tiền.
- Công ty đang dùng cách khác ở work.mrecom.vn: ai cũng tặng sao từ ví tặng hằng tháng, sao nhận được đổi quà, nhân sự tự mua rồi gửi bill để Kế toán chuyển tiền.

## Decision

**Đã chốt:**

1. **1 sao = 1.000đ.** HR/CEO đổi được tỷ lệ này ở Cài đặt sao.
2. **Ví tặng:** mỗi nhân sự đang làm việc được `monthly_give` sao mỗi tháng (mặc định 50) để tặng người khác. Sang tháng mới, ví trở về đủ, không cộng dồn. Mỗi lần tặng từ 1 tới `max_per_gift` sao (mặc định 5). HR/CEO chỉnh hai con số này.
   - Không tự tặng mình; người nhận phải đang làm việc; không vượt ví tặng còn lại (khóa theo người tặng).
   - Tặng sao báo cho người nhận và có Audit.
3. **Ví nhận** là sổ sao hiện có (`star_balance`): sao được tặng, sao HR/CEO điều chỉnh, trừ sao đang giữ khi đổi quà. Số dư hiện có trên mrecom.vn giữ nguyên; không chép từ work.mrecom.vn.
4. **Bỏ hạn mức sao Team.** Leader không cấp sao theo hạn mức Team nữa; Leader tặng từ ví tặng như mọi người. HR/CEO vẫn điều chỉnh ví nhận (cộng/trừ, có lý do). Bảng hạn mức cũ giữ dữ liệu, không đọc/ghi nữa.
5. **Đổi quà bằng bill:**
   - `pending`: nhân sự chọn quà không quá ví nhận; sao bị giữ như ADR-0020.
   - `bill_submitted`: nhân sự tự mua, gửi ảnh bill, số tiền trên bill, ngân hàng, số tài khoản, người thụ hưởng, ảnh QR (không bắt buộc). Gửi lại được khi chưa chuyển tiền.
   - `paid`: **Kế toán thanh toán** (vị trí ở Cài đặt của Yêu cầu chính thức, ADR-0093) chuyển khoản rồi xác nhận. Không xác nhận đơn của chính mình.
   - Nhân sự hủy được khi chưa `paid`; Kế toán thanh toán từ chối được khi `bill_submitted`. Hủy/từ chối bắt buộc lý do, hoàn sao và tồn đúng một lần như ADR-0020.
   - Đơn `approved`/`fulfilled` cũ giữ nguyên trạng thái; HR/CEO vẫn hủy được đơn `approved`.
6. **Quyền xem:** ngân hàng, số tài khoản, bill và QR chỉ người tạo đơn, Kế toán thanh toán, Kế toán trưởng và HR/CEO thấy.

## Deliberately unresolved

- Ngân sách tiền mặt tổng của CEO vẫn hoãn.
- Hạch toán/payroll của khoản chuyển tiền không thuộc ADR này.

## Consequences and validation

- Thêm bảng cài đặt sao, bảng lần tặng sao và cột bill/chuyển tiền ở đơn đổi quà (`schema/erp-star-wallets.sql`). Không xóa bảng cũ.
- Test: tặng đúng, vượt ví tặng, vượt mức mỗi lần, tự tặng, người đã nghỉ, sang tháng mới, tặng cùng lúc; đổi quà quá ví nhận; bill → paid; hủy/từ chối hoàn một lần; người không phải Kế toán thanh toán không xác nhận được; người ngoài không thấy thông tin ngân hàng; Leader không còn cấp theo Team.
- Giao diện cần mockup một file HTML được duyệt trước khi lên prod.
