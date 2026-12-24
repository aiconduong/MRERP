# ADR-0201: Quỹ thiếu tiền thì tự tạo Đề nghị tạm ứng

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), `apps/node-backend/packages/erp/src/approval_domain/services.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Sơ đồ luồng Yêu cầu (phần 2) giao trong TASK-CT-006 ngày 24/12/2026: tới bước chi mà quỹ thiếu thì app tự tạo Đề nghị tạm ứng gửi thẳng Sếp duyệt; duyệt xong khoản chi chạy tiếp.`

## Context

- Theo [ADR-0199](0199-fund-roles-and-director-rights.md) quỹ con không được âm, và theo [ADR-0200](0200-fund-per-request-kind.md) mỗi đơn mua trừ đúng một quỹ. Quỹ thiếu tiền thì đơn đứng ở bước chi cho tới khi có người nạp tiền.

## Decision

1. **Khi nào**: đơn mua vừa vào bước chi (lúc tạo, lúc duyệt hoặc lúc trình lại) mà quỹ thiếu tiền thì app tự tạo một Đề nghị tạm ứng đứng tên người giữ quỹ, gửi thẳng Sếp duyệt, gắn với đơn đó (`advance_for_id`).
2. **Bao nhiêu**: `min(số tiền đơn, tổng chờ chi − số dư − tạm ứng đang mở)`. Tổng chờ chi là mọi đơn mua cùng quỹ đang ở bước chi. Tạm ứng đang mở gồm cả loại tạo tay, đang duyệt hoặc bị trả về. Không thiếu thì không tạo. Quỹ gốc được âm nên không bao giờ tạo.
3. **Quyết**: Sếp duyệt chọn quỹ cấp rồi đồng ý, hoặc từ chối hẳn; không trả về. Người đứng tên không tự huỷ được. Sếp duyệt đang giữ quỹ đó vẫn phải tự bấm quyết; app không tự duyệt. Đây là ngoại lệ duy nhất của luật không duyệt yêu cầu đứng tên mình ở bước Sếp duyệt, và chỉ áp cho tạm ứng do app tạo.
4. **Sau khi quyết**: đồng ý thì tiền vào quỹ và người chi được báo trên đơn chờ. Từ chối thì đơn vẫn chờ ở bước chi; người chi được báo và xin lại được khi quỹ còn thiếu.
5. **Đóng theo đơn chờ**: đơn chờ bị trả về, huỷ hoặc Admin xoá thì tạm ứng tự tạo đang mở chuyển sang đã huỷ. Đơn chờ chi xong thì không, vì quỹ có thể vẫn cần tiền. Mỗi đơn chỉ có một tạm ứng tự tạo đang mở.
6. **Thông báo "Yêu cầu mới"** không gửi cho người ở bước chi của đơn mua, vì họ chưa mở được đơn. Họ được báo khi đơn tới bước chi.

## Trade-offs và giới hạn

- Số thiếu tính một lần lúc tạo. Về sau quỹ có thêm tiền hoặc đơn khác bị huỷ thì tạm ứng không tự giảm; Sếp duyệt từ chối nếu không cần nữa.
- Người giữ quỹ đổi trong lúc chờ thì tạm ứng tự tạo vẫn duyệt được, vì tiền vào quỹ chứ không vào người. Tạm ứng tạo tay giữ luật cũ.

## Security and authorization impact

- Chỉ người chi của đơn đang ở bước chi được xin lại; máy chủ kiểm và tính lại số thiếu sau khi khoá quỹ. Người dùng không gửi được `advance_for_id`.

## Data and contract impact

- `apps/node-backend/schema/erp-request-advance.sql`: cột `advance_for_id`, một CHECK và một unique index. Chạy lại được nhiều lần.
- API thêm `POST requests/<uuid>/advance/`; chi tiết yêu cầu thêm `advance`, `advance_for`, `can_request_advance`.

## Validation

- `approval_domain/test_auto_advance.test.ts`, cùng bộ test `approval_domain`, `rewards_domain` và typecheck backend.

## Documentation updates

- Cập nhật [approval-requirements.md](../product/approval-requirements.md), [approval-contract.md](../architecture/approval-contract.md), [README.md](README.md) và [AGENTS.md](../../AGENTS.md).

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-24
- Bằng chứng/xác nhận: đặc tả TASK-CT-006 ở trạng thái `APPROVED`.
