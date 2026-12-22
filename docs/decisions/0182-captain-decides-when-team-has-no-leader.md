# ADR-0182: Team không có Leader thì Trưởng nhóm duyệt đơn

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/people_domain/access.ts` (`TEAM_HEADS_SQL`), `apps/node-backend/packages/erp/src/leave_domain/routing.ts`
- Related open decision: `OD-04 (chỉ giải quyết phần duyệt đơn)`
- Supersedes: `Phần "Team không có Leader gửi thẳng CEO" của ADR-0162`
- Superseded by: `Không có`
- Status rationale: `Người dùng 22/12/2026: "sửa team trend ads + trend test khi xin nghỉ, xin mọi thứ thì xin trưởng nhóm của họ thay vì xin CEO".`

## Context

- Trend Ads và Trend Test không có Leader từ 09/12/2026, chỉ có Trưởng nhóm (cấp bậc `captain`). Đơn của họ đang đi thẳng lên CEO.

## Decision

1. Team đang hoạt động mà **không có Leader** thì **Trưởng nhóm** của Team đó nhận và duyệt: Nghỉ, Đến muộn, Về sớm, Ra ngoài; mở ngày Làm remote; và bước Leader của Yêu cầu chính thức.
2. Đơn của chính Trưởng nhóm gửi CEO. Team không có Trưởng nhóm nào đang dùng được tài khoản thì đơn nghỉ vẫn gửi CEO.
3. Team có Leader không đổi: Trưởng nhóm ở đó không duyệt gì.
4. Trưởng nhóm **không** được thêm quyền nào khác của Leader (CRM, hồ sơ nhân sự, đặt lại mật khẩu, bảng công của Team).
5. Đơn đã gửi CEO trước đó vẫn ở CEO; người gửi mở đơn ra sửa thì chuyển sang Trưởng nhóm.
6. Giải trình quên chấm vẫn do HR và CEO duyệt, như mọi Team.

Luật đọc theo dữ liệu nhân sự, không ghi cứng tên Team. Đặt Leader cho Team thì đơn mới tự về Leader.

## Consequences

- Không đổi CSDL. Rollback: đổi lại image; đơn đang chờ Trưởng nhóm khi đó phải sửa lại người duyệt.
