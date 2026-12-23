# ADR-0183: Task có các bước, tiến độ tự tính

- Status: `Proposed`
- Date: `2026-12-23`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/taskboard_domain/views.ts`, `apps/mrerp/frontend/src/taskboard/steps.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 23/12/2026: "theo check list sẽ có thêm bước 1, bước 2, bước 3; hoàn thiện tới đâu tick done tới đó; tiến độ tự động cập nhật, ví dụ 4 bước, xong bước 1 tự hiện tiến độ 25%". Chuyển Accepted khi người dùng duyệt lên web.`

## Context

- To do đã có các bước (ADR-0173) nhưng không hiện phần trăm. Task ở Trello / Danh sách chưa có bước.

## Decision

1. Task có các bước đánh số Bước 1, Bước 2, … (tối đa 50), thêm được ngay lúc tạo Task hoặc trong chi tiết.
2. Tiến độ = số bước đã tick / tổng số bước, mỗi bước bằng nhau, làm tròn (1/4 = 25%). Không lưu số phần trăm nên không lệch với các tick. Mỗi dòng bước ghi rõ phần trăm của bước đó (4 bước: 25% mỗi bước). Task không có bước thì không hiện tiến độ.
3. Tiến độ hiện ở chi tiết, thẻ Trello, Danh sách và To do.
4. Người tạo, người thực hiện và admin Task thêm, sửa, xóa, tick bước. Người khác trong nhóm chỉ xem. Luật tick của To do giữ nguyên (chỉ người làm).
5. Đủ 100% **không** tự đổi trạng thái Task: loại cần duyệt vẫn phải qua Chờ duyệt. Tick bước không gửi thông báo.

## Consequences

- Dùng cột `steps` có sẵn (`erp-todo-detail.sql`), không có SQL mới. Rollback: đổi lại image; các bước đã nhập vẫn còn trong CSDL.
