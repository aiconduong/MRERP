# ADR-0171: Tiền phạt đi muộn tự cộng vào Quỹ trà sữa

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/rewards_domain/late_fines.ts`, [ADR-0169](0169-reward-funds.md), [ADR-0154](0154-phone-clock-in-from-work-mrecom.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (bổ sung ADR-0169: Quỹ trà sữa có thêm một nguồn tiền tự cộng)
- Superseded by: `Không có`
- Status rationale: `Người dùng 19/12/2026: "mỗi tháng, danh sách những người đi muộn và bị phạt tiền sẽ được cộng thẳng vào quỹ trà sữa"; "muộn lần 1 lần 2 không sao, lần thứ 3 trong tháng là 80k, lần thứ 4 là gấp đôi lần 3 là 160k, cứ thế lần sau bằng gấp đôi lần trước max là 10 lần"; chọn "Mọi lần muộn", "Tự cộng ngày 1", "Chỉ đi muộn"; "tiền đi muộn chỉ vào quỹ trà sữa thôi"; duyệt mockup ("làm thật, cả quỹ du lịch lẫn sinh nhật kia cũng đưa lên").`

## Context

- ERP đã đếm số lần đi muộn mỗi tháng ở Bảng công nhưng chưa có mức tiền phạt nào.
- Quỹ trà sữa (ADR-0169) chỉ có một số "Còn lại" do người quản lý quỹ tự điền.

## Decision

1. **Mức phạt trong một tháng:** lần muộn 1 và 2 không phạt; lần 3 là 80.000đ; mỗi lần sau gấp đôi lần trước, tới lần 10 là 10.240.000đ. Tiền phạt của một người là tổng các lần (muộn 5 lần = 80 + 160 + 320 = 560.000đ).
2. **Lần muộn** là ngày mà Bảng công tính đi muộn: vào ca quá số phút cho phép muộn chung. Có đơn Đến muộn đã duyệt vẫn tính. Về sớm và quên chấm công không phạt.
3. **Người bị tính** là người có trong Bảng công: nhân sự đang làm việc từ "Chấm từ mã" trở lên, không gồm CEO và tài khoản Admin.
4. **Tự cộng ngày 1:** tiền phạt của một tháng được cộng vào "Còn lại" của Quỹ trà sữa vào ngày 1 tháng sau, không ai phải bấm. Mỗi tháng cộng đúng một lần, có dòng nhật ký. Tháng đầu tiên là 12/2026 (cộng ngày 01/01/2027); các tháng trước không tính.
5. **Chỉ Quỹ trà sữa** nhận tiền phạt (quỹ được đánh dấu `takes_late_fines`). Quỹ này đang bị xóa thì tháng đó chờ, có quỹ lại mới cộng.
6. **Danh sách lúc cộng được giữ nguyên:** sửa công sau ngày cộng không đổi số tiền đã vào quỹ.
7. **Màn hình:** thẻ Quỹ trà sữa có dòng "Phạt đi muộn tháng N"; bấm vào mở danh sách người bị phạt, số lần muộn, tiền phạt, tổng, và xem lại được tháng trước. Chỉ người thấy tab Quỹ mới xem được (máy chủ trả 403 với người khác).
8. Thêm sẵn **Quỹ sinh nhật** và **Quỹ du lịch** với 0đ, chưa có người giữ, để người quản lý quỹ điền.

## Bổ sung 19/12/2026: nhân sự xem tiền phạt của mình

Người dùng: "cho nhân sự xem được tiền phạt của mình".

1. Chấm công → Lịch sử của mỗi người có dòng **Phạt đi muộn** của tháng đang xem và "Lần muộn tới" sẽ phạt bao nhiêu. Tháng trước 12/2026 không hiện dòng này.
2. Ai xem được Lịch sử của một người thì thấy dòng đó (chính người đó, Leader của Team, HCNS, CEO); không mở thêm quyền mới.

## Trade-offs và giới hạn

- Từ lần muộn thứ 11 trong tháng, mỗi lần phạt bằng lần 10 (người dùng chốt 19/12/2026: "Bằng lần 10").
- Hệ thống chỉ cộng một con số vào quỹ. Không trừ lương, không thu hộ; payroll vẫn ngoài phạm vi.
- Mức phạt là hằng số trong mã, chưa có ô chỉnh trên màn hình.

## Kiểm chứng

- `rewards_domain/test_late_fines.test.ts`: bậc phạt, danh sách tháng, quyền xem (403), cộng đúng một lần từ ngày 1, giữ danh sách lúc cộng, không tính tháng trước 12/2026, chờ khi quỹ bị xóa.
