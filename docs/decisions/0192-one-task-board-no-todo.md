# ADR-0192: Quản lý Task còn một bảng, bỏ To do; menu ERP mới

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/taskboard_domain/views.ts`, `apps/node-backend/schema/erp-task-links.sql`, `apps/mrerp/frontend/src/taskboard`, `apps/mrerp/frontend/src/App.tsx`
- Related open decision: `Không có`
- Supersedes: `ADR-0173 (màn To do, luật chỉ người làm được tích); câu "thêm việc trong Báo cáo là thêm vào To do" của ADR-0172`
- Superseded by: `Không có`
- Status rationale: `Người dùng 24/12/2026: bỏ To do, Quản lý Task gọn và ít chữ hơn, sửa cách thu/mở menu và menu điện thoại, bộ lọc hợp lý hơn, form tạo task có người được giao, tài liệu và link như Lịch. Duyệt mockup cùng ngày.`

## Context

- To do và Task là hai danh sách cho cùng một loại việc. Trên web thật có 10 việc To do, 3 việc chưa xong, không việc nào đang chờ nhắc hay lặp lại.
- "Của tôi / Được giao" chia theo người tạo nên lẫn nhau: người tạo luôn tự thành người làm.
- Task chỉ đính kèm được tệp tải lên.

## Decision

1. Bỏ màn To do. Việc To do cũ hiện ở bảng như Task thường, theo luật của Task (người tạo và người làm sửa, đổi trạng thái; người giao được báo khi đổi trạng thái). Không sửa dữ liệu cũ. Leader vẫn đọc được việc To do cũ của người mình phụ trách.
2. Thêm việc trong Báo cáo là tạo Task cho chính mình.
3. Lọc: **Tôi làm**, **Tôi giao** (tôi tạo và có người khác làm), **Chờ duyệt** (nhóm tôi làm chủ, hoặc việc tôi giao ngoài nhóm); kèm **Quá hạn**, **Hôm nay**, **7 ngày tới**. Số đếm chỉ tính việc chưa xong. Máy chủ trả thêm việc chờ duyệt của nhóm mình làm chủ dù không tham gia.
4. Task đính kèm được tệp, tài liệu trong mục Tài liệu và link `http/https`. Chỉ gắn được tài liệu mình mở được; gắn vào Task không chia sẻ tài liệu đó cho người khác.
5. Menu ERP: nút thu/mở ở mép menu, menu đã thu thì bung ra khi rê chuột. Trên điện thoại có thanh dưới (Bảng tin, Task, Chấm công, Nghỉ, Menu). CRM giữ nguyên.

## Consequences

- Chạy `erp-task-links.sql` trước khi lên máy chủ mới. Chỉ thêm cột, bản cũ vẫn chạy được.
- Không còn chỗ đặt giờ nhắc cho từng việc; Task vẫn báo trước hạn khoảng 1 tiếng.
- Đường dẫn `todos/` của máy chủ giữ lại một bản cho trang đang mở từ trước, xóa ở lần sau.
- Rollback: đổi lại image. Link và tài liệu đã gắn khi đó hiện như tệp không mở được; việc To do cũ hiện lại ở To do.
