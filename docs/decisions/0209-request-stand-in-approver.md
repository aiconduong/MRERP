# ADR-0209: Duyệt thay khi người duyệt nghỉ hoặc đơn chờ quá 24 giờ

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/access.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User chọn cả hai điều kiện (nghỉ, quá 24 giờ) ngày 25/12/2026, theo đặc tả TASK-CT-016 đã duyệt.`

## Context

- Leader hoặc Sếp duyệt nghỉ thì yêu cầu đứng yên tới khi họ đi làm lại.
- [ADR-0110](0110-request-stand-in-handler.md) chỉ giúp khi một bước chưa có ai giữ, và không áp cho loại yêu cầu mới.

## Decision

1. Bước Leader (duyệt, và chọn báo giá ở Duyệt chủ trương): người giữ vị trí Sếp duyệt được duyệt thay. Bước Sếp duyệt và đơn chờ xử bill lệch ([ADR-0208](0208-bill-mismatch-and-duplicate.md)): CEO được duyệt thay. Bước khác không đổi.
2. **Đề nghị tạm ứng không có duyệt thay**: duyệt tạm ứng là chọn quỹ cấp, quyền riêng của Sếp duyệt ([ADR-0202](0202-fund-roles-and-director-rights.md)).
3. Mở khi có một trong hai điều kiện:
   - **Nghỉ**: mọi người đang xử được bước đó đều nghỉ cả ngày hôm nay theo đơn nghỉ đã duyệt. Đơn nghỉ buổi sáng và đơn nghỉ buổi chiều cùng ngày là cả ngày. Nghỉ nửa ngày, đến muộn, về sớm, ra ngoài và remote không tính. Còn một người đi làm thì không mở.
   - **Quá hạn**: đơn đã chờ ở bước đó quá 24 giờ. 24 giờ là giờ đồng hồ, tính cả buổi tối, ngày nghỉ và cuối tuần.
4. Duyệt thay là thêm người. Người duyệt gốc vẫn quyết được; ai quyết trước thì xong. Người duyệt thay có đúng các nút của bước.
5. Người tạo không duyệt thay đơn của mình; người đã chi không duyệt thay bill lệch của mình.
6. Sếp duyệt đã duyệt thay bước Leader vẫn duyệt bước Sếp duyệt sau đó, không gộp bước.
7. Hết điều kiện (đơn nghỉ bị huỷ khi chưa quá 24 giờ) thì hết quyền duyệt thay.
8. Người duyệt thay được báo một lần mỗi khi bước mở cho họ. Nhắc 2 giờ một lần vẫn chỉ gửi người duyệt gốc.

## Consequences

- Đơn gửi chiều thứ Bảy thì sang chiều Chủ nhật đã mở duyệt thay, dù chưa qua giờ làm việc nào.
- Người duyệt thay cũng nghỉ thì đơn vẫn chờ; không có tầng thay thứ hai.

## Security and authorization impact

- Quyền tính lại ở server mỗi lần đọc và mỗi lần quyết, trong một hàm (`access.substitute_ids`) dùng chung cho danh sách, chi tiết, quyết định và thông báo.
- Quyết định ghi `via = stand_in`; trả lại bill lệch ghi `via` trong nhật ký `approval.request.mismatch_returned`.

## Data and contract impact

- Không đổi cấu trúc dữ liệu: cột `via` không có ràng buộc giá trị. Module Yêu cầu đọc thêm bảng `leave_domain_leaverequest`.
- API: xem [approval-contract.md](../architecture/approval-contract.md).

## Rollout and rollback

- Không có file SQL. Lui bản thì quyền duyệt thay mất; quyết định đã ghi giữ nguyên.

## Validation

- `approval_domain/test_substitute.test.ts` và `e2e/official-requests.spec.ts`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Đặc tả TASK-CT-016.
