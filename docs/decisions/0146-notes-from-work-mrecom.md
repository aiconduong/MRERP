# ADR-0146: Ghi chú chép từ work.mrecom.vn

- Status: `Accepted`
- Date: `2026-12-08`
- Deciders: Người dùng, 08/12/2026: "làm thêm tính năng ghi chú y hệt bên work lên prod".
- Related source of truth: [02 — Yêu cầu sản phẩm](../02-yeu-cau-san-pham.md), [03 — Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md)
- Related open decision: `Không có`
- Supersedes: phần "Ghi chú" của bản nháp ADR-0141 (worktree Dreams, chưa duyệt).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp, cùng cách làm với [ADR-0145](0145-calendar-and-taskboard-from-work-mrecom.md): chép tính năng, không chép dữ liệu.

## Context

work.mrecom.vn có màn Ghi chú (`routes/notes.js`, `pages/Notes.jsx`). ERP chưa có. Người dùng muốn có y hệt trong ERP (mrecom.vn).

## Decision

1. **Màn "Ghi chú"** trong nhóm menu "Làm việc", sau "Lịch", mở cho mọi nhân sự đang làm việc. Domain `notes_domain`, API `/api/v1/notes/`, bảng ở `apps/node-backend/schema/erp-notes.sql`.
2. **Giao diện và hành vi chép theo work.mrecom.vn**, vẽ bằng kit giao diện của ERP:
   - 3 cột: danh mục (Tất cả, Đã ghim, Được chia sẻ, Lưu trữ, thư mục Cá nhân và Công việc), danh sách, trình soạn thảo.
   - Trình soạn thảo Tiptap như work: tiêu đề, chữ đậm/nghiêng/gạch, màu chữ, tô sáng, danh sách nhiều cấp, checklist, căn lề, trích dẫn, code, đường kẻ, liên kết, ảnh, bảng.
   - Màu nền ghi chú, ghim, lưu trữ, tự lưu sau 1,5 giây.
   - Thư mục có tên, icon, màu, loại Cá nhân/Công việc.
3. **Quyền như work.mrecom:**
   - Ghi chú và thư mục là của riêng người tạo. CEO và HR cũng không xem được ghi chú của người khác.
   - Chủ ghi chú chia sẻ ghi chú cho từng người, quyền Xem hoặc Sửa. Chủ thư mục chia sẻ cả thư mục; người được chia sẻ thấy các ghi chú trong đó theo quyền của thư mục.
   - Chỉ chủ xóa ghi chú, xóa hoặc sửa thư mục, thêm hoặc gỡ người được chia sẻ.
   - Người có quyền Sửa sửa được nội dung, màu, ghim, lưu trữ.
   - Thông báo trong app khi được chia sẻ ghi chú hoặc thư mục; bấm vào mở đúng ghi chú.
   - Link ghi chú (`?workspace=notes&note=<id>`) chỉ mở được với người có quyền.

## Chỗ không chép y nguyên

Theo AGENTS.md "fail-closed ở server", không phải thêm tính năng:

1. Chỉ chia sẻ được cho nhân sự đang làm việc, không phải tài khoản quản trị, không phải chính mình. Người nghỉ việc mất quyền xem ngay.
2. Ghi chú chỉ nằm trong thư mục của chính chủ ghi chú (hoặc, khi tạo, thư mục được chia sẻ cho người tạo với quyền Sửa). Như vậy người được chia sẻ không chuyển được ghi chú của người khác vào thư mục của mình rồi chia tiếp.
3. Nội dung HTML được làm sạch khi lưu (bỏ script, thuộc tính `on*`, link `javascript:`). Danh sách đọc chữ bằng DOMParser, không chạy HTML.
4. Hỏi liên kết và xác nhận xóa bằng hộp trong app thay cho `window.prompt`/`window.confirm` (như ADR-0132).
5. Không có đồng bộ trực tiếp (SSE) khi người khác đang sửa; mở lại ghi chú sẽ thấy bản mới.
6. **Chưa làm "Chia sẻ công khai"** (link cho người ngoài công ty xem không cần đăng nhập). Việc này cần tên miền công khai riêng và một đường API không đăng nhập, nên chờ người dùng quyết riêng.

## Consequences

- Thêm 4 bảng mới, không đụng bảng cũ. Migration là `erp-notes.sql`, chạy một lần trên `mrerp_node`.
- Frontend thêm thư viện Tiptap 3 (cùng bộ work.mrecom dùng).
- Quay lui: đổi lại image backend và frontend cũ; bảng mới để nguyên.
