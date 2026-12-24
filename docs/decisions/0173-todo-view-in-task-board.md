# ADR-0173: To do trong Quản lý Task

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/taskboard_domain/todos.ts`, `apps/node-backend/schema/erp-todo.sql`, `apps/node-backend/schema/erp-todo-detail.sql`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `ADR-0192 (bỏ màn To do, 24/12/2026)`
- Status rationale: `Người dùng 19/12/2026: "làm quản lý task có thêm 1 view nữa giống to do list … leader có thể xem các task đã hoàn thành, ở đây sẽ chỉ có những việc rất đơn giản"; "nếu nhân sự tích box thì sẽ hoàn thành"; duyệt mockup "Duyệt, làm thật". Bổ sung cùng ngày: "những task này không bấm được vào chi tiết để xem à, nâng cấp nó chi tiết như kiểu TO DO MICROSOFT"; nút chuyển kiểu xem "không hợp lí và dễ hiểu nhầm, hãy design lại"; duyệt mockup "Duyệt, làm thật".`

## Context

- Trello và Danh sách của Quản lý Task hợp với việc lớn (mô tả, nhóm, tệp, duyệt). Việc nhỏ hằng ngày cần chỗ gõ một dòng và tích là xong, và Leader cần đọc được ai đã làm gì.

## Decision

1. Quản lý Task có hai tab: **To do** và **Task**. Trello và Danh sách là hai cách xem bên trong Task. Việc To do ở danh sách chỉ là một dòng và ô tích; mỗi việc một người làm.
2. Việc To do là Task có `todo_for`, không phải bảng thứ hai. Nó **không hiện** ở Trello và Danh sách, nhưng **có trong Báo cáo** (ADR-0172); tích ở một bên thì bên kia đổi theo. Thêm việc trong Báo cáo là thêm vào To do.
3. Chỉ người làm tích được. Chỉ người viết ra việc sửa tên, ngày, lặp lại hoặc xóa; việc đã xong phải bỏ tích rồi mới sửa.
4. Người xem được danh sách của một nhân sự là người nhận báo cáo của nhân sự đó: Leader của Team chính, hoặc CEO với Leader và người chưa có Leader. Họ thấy mọi việc To do của người đó, kể cả việc tự thêm, và giao được việc.
5. Được giao việc thì có thông báo, bấm vào mở To do. Tích việc không báo cho ai. Việc To do không có lời nhắc sắp đến hạn; nhân sự tự đặt giờ nhắc (mục 7).
6. Việc đã hoàn thành hiện theo ngày, 30 ngày gần nhất. Việc cũ hơn vẫn được giữ.

### Bổ sung 19/12/2026: mở việc ra chi tiết

7. Bấm vào một việc, kể cả việc đã xong, mở khung chi tiết: các bước (tối đa 50), giờ nhắc, hạn, lặp lại, tệp, ghi chú, đánh dấu quan trọng. Việc quan trọng đứng đầu danh sách.

| | Người làm | Người viết ra việc | Người chỉ xem |
|---|---|---|---|
| Tích xong, tích bước, đánh dấu quan trọng, đặt giờ nhắc | Có | Không | Không |
| Thêm, sửa, xóa bước; tệp; ghi chú | Có | Có | Không |
| Tên, hạn, lặp lại, xóa việc | Không | Có | Không |

   Tự tạo việc cho mình thì là cả hai. Người đọc được danh sách thì mở được tệp.

8. Mỗi lần sửa bước chỉ gửi một bước, nên nhân sự và Leader cùng mở một việc không xóa mất phần của nhau.
9. Đến giờ nhắc, người làm nhận một thông báo, bấm vào mở đúng việc. Việc đã xong thì không nhắc. Trễ quá một ngày (máy chủ tắt) thì bỏ qua.
10. Việc lặp lại: lượt sau giữ ghi chú, dấu quan trọng và các bước (chưa tích), giờ nhắc dời theo số ngày của hạn. Tệp ở lại lượt cũ.

## Consequences

- Task đang có không chuyển sang To do.
- CEO không đọc To do của nhân sự có Leader ở màn này, giống Báo cáo. Quyền quản trị Task của CEO (ADR-0145) giữ nguyên.
- Báo cáo ghi **Chưa tính** cho ngày trước khi bắt đầu tính báo cáo; trước đây ghi nhầm là Nghỉ.

## Verification

- `npx vitest run packages/erp/src/taskboard_domain packages/erp/src/report_domain`.
- Bấm thử trên máy chủ thật với dữ liệu giả, máy tính 1360 px và điện thoại 390 px.
