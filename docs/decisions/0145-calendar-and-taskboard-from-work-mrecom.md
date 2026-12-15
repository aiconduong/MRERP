# ADR-0145: Lịch và Quản lý Task chép từ work.mrecom.vn

- Status: `Accepted`
- Date: `2026-12-07`
- Deciders: Người dùng, 07/12/2026: "copy y nguyên ( từ giao diện, phân quyền ) lịch và tạo task của work.mrecom.vn sang prod của chúng ta".
- Related source of truth: [02 — Yêu cầu sản phẩm](../02-yeu-cau-san-pham.md), [03 — Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md), [Ma trận phân quyền Task](../architecture/task-authorization-matrix.md)
- Related open decision: `Không có`
- Supersedes: luật giao việc của ADR-0002/ADR-0011, nhưng chỉ cho màn Quản lý Task mới. Màn "Giao việc & Tiến độ" cũ giữ nguyên luật cũ.
- Superseded by: `Không có`
- Status rationale: Người dùng chốt 07/12/2026 qua 4 câu hỏi và duyệt kế hoạch:
  - Quyền task: "Y nguyên work.mrecom".
  - Phạm vi: "Cả màn Quản lý Task".
  - Quyền lịch: "Đúng như work.mrecom".
  - Dữ liệu: "Không, chỉ tính năng".

## Context

work.mrecom.vn là app HR riêng của công ty (React + Node + SQLite) trên VPS prod. App này có Lịch và Quản lý Task mà người dùng muốn có trong ERP (mrecom.vn).

ERP Node đã có `task_domain` theo luật cũ:
- mỗi task 1 người thực hiện;
- chỉ giao trong Team mình lãnh đạo;
- task có goal và lặp lại.

ERP Node chưa có Lịch.

Bản nháp ADR-0141 (worktree Dreams, chưa duyệt) có Lịch và Nhóm tác vụ theo quyền Team/công ty, không giống work.mrecom. ADR này thay phần Lịch và Nhóm tác vụ của bản nháp đó.

## Decision

1. **Hai màn mới trong nhóm menu "Làm việc"**, mở cho mọi nhân sự đang làm việc:
   - **"Lịch"**: domain `calendar_domain`, API `/api/v1/calendar/`.
   - **"Quản lý Task"**: domain `taskboard_domain`, API `/api/v1/taskboard/`. Màn này gồm Kanban, danh sách và Nhóm tác vụ.

   `task_domain` và màn "Giao việc & Tiến độ" giữ nguyên. Ẩn hay bỏ màn cũ là việc bàn sau.
2. **Giao diện và hành vi chép theo work.mrecom.vn**, vẽ bằng kit giao diện của ERP:
   - **Lịch** có 4 chế độ xem: Ngày, Tuần (mặc định), Tháng, Lịch của tôi. Sự kiện có:
     - loại lịch;
     - người tham dự;
     - địa điểm, link họp, mô tả;
     - đính kèm: file, tài liệu hoặc URL;
     - nhắc trước giờ.

     Không có sự kiện lặp lại.
   - **Task** có:
     - nhiều người thực hiện;
     - ưu tiên và hạn hoàn thành;
     - 6 trạng thái;
     - bình luận có @nhắc tên, file, theo dõi;
     - Nhóm tác vụ với thành viên;
     - Phân loại, mỗi loại có ô tùy chỉnh, cờ "chỉ chủ nhóm tạo" và cờ "cần duyệt".
3. **Quyền, đổi vai trò work.mrecom sang ERP:**
   - "admin" của Lịch là:
     - nhân sự cấp `ceo`;
     - tài khoản quản trị;
     - người có quyền HR `people_domain.view_hr_detail`.
   - "admin" của Task là:
     - nhân sự cấp `ceo`;
     - tài khoản quản trị.

     HR chỉ có quyền như nhân viên thường, đúng như work.mrecom.
   - **Lịch:**
     - Ai cũng tạo sự kiện và mời bất kỳ nhân sự nào.
     - Mỗi người chỉ thấy sự kiện mình tạo hoặc được mời.
     - Người tạo và admin được sửa, xóa và đính kèm.
     - Chỉ người được mời mới trả lời Tham gia / Chưa chắc / Từ chối.
     - Chỉ admin quản lý Loại lịch.
   - **Task:**
     - Ai cũng tạo task và giao cho bất kỳ nhân sự nào. Người tạo tự được thêm vào người thực hiện.
     - Thấy task khi là người tạo hoặc người thực hiện. Thành viên nhóm thấy task của nhóm.
     - Người tạo, admin và mọi người thực hiện sửa được.
     - Người tạo và admin xóa task, thêm hoặc gỡ người thực hiện.
     - Phân loại "cần duyệt": người thường bấm Hoàn thành thì task sang Chờ duyệt. Chủ nhóm hoặc admin duyệt hay từ chối.
     - Ai cũng tạo được nhóm và thành chủ nhóm.
   - **Người được mời hoặc giao:** nhân sự đang thử việc hoặc chính thức. Tài khoản quản trị (Administrator) không bao giờ hiện.
   - Người đăng nhập mà không có hồ sơ nhân sự đang làm việc bị từ chối ở mọi đường dẫn (fail-closed).
4. **Ba chỗ không chép y nguyên** (AGENTS.md: endpoint nhạy cảm phải fail-closed ở server):
   1. Bình luận và file của task: chỉ người xem được task mới đọc, gửi, tải hay xóa được. work.mrecom không kiểm chỗ này.
   2. File không để công khai. File chỉ tải qua đường dẫn có kiểm quyền.
   3. Thông báo chỉ trong app (chuông ERP). Không có thông báo đẩy.

   Bỏ các phần riêng của work.mrecom: Thu-Chi/Tài chính (`special_type`) và liên kết ứng viên tuyển dụng trong lịch.
5. **Nhắc giờ.** erp-api chạy mỗi 60 giây một lượt, có khóa advisory để không nhắc trùng:
   - nhắc sự kiện trước N phút;
   - nhắc task sắp đến hạn trước khoảng 1 giờ.
6. **Dữ liệu.**
   - Bảng mới nằm trong `apps/node-backend/schema/erp-work.sql`, chỉ tạo mới và không đụng bảng cũ.
   - Gieo sẵn 6 loại lịch như work.mrecom.
   - Không chép dữ liệu từ work.mrecom.vn.

## Consequences

- Thêm 12 bảng, 2 domain Node và 2 màn frontend.
- Deploy cần:
  - backend ERP Node;
  - frontend;
  - chạy `erp-work.sql` một lần trên `mrerp_node`.
- Quay lui:
  - đổi frontend và erp-api về tag cũ;
  - bảng mới để nguyên, không ảnh hưởng bảng cũ.
- Hai luật giao việc cùng tồn tại: màn cũ (theo Team) và màn mới (theo work.mrecom). Người dùng sẽ quyết định giữ màn nào.

## Test

Vitest cho từng quy tắc quyền:
- được phép;
- thiếu quyền;
- ngoài phạm vi (người không được mời hoặc người ngoài task);
- dữ liệu sai;
- nhân sự đã nghỉ hoặc không có hồ sơ;
- Administrator không có trong danh sách người;
- HR không có quyền admin ở Task;
- luồng duyệt;
- nhắc giờ chỉ gửi một lần.
