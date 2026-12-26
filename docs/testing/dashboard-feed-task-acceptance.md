# Acceptance — Tổng quan, Bảng tin và Công việc

Trạng thái implementation: `In progress / Chờ nghiệm thu`.

## Điều kiện đạt

- Dashboard tách đúng general/private, unread/read-all không tác động recipient khác và không gọi integration ngoài MRERP.
- Feed không rò post ngoài audience; share không mở rộng; official/moderation đúng HR/CEO; comment/reaction/delete và tombstone đúng policy.
- File vượt count/size, sai MIME/signature, HTML/SVG/path traversal bị từ chối; download ngoài ACL trả 403/404 và không lộ storage path.
- Task đúng scope Staff/HR/Leader/CEO; progress/definition/transition/self-task fail-closed; Goal progress tính đúng.
- Recurrence daily/weekly/monthly backfill đủ, idempotent, clamp month-end và pause/stop đúng.
- Notification và soft-deleted file purge sau 30 ngày.
- Migration forward → reverse → forward chạy trên database tạm; OpenAPI, backend test, frontend lint/build và E2E đều qua.

## E2E tối thiểu

1. Staff đăng company post có ảnh; actor khác comment/reaction/share; HR moderation.
2. Leader tạo Goal + recurring Task + attachment; Staff cập nhật/submit; Leader accept; Goal đạt 100%.
3. Hai persona thấy đúng general/private Dashboard và không rò direct/team notification.
4. Notification center hiển thị trên mọi tab, dùng đúng unread count/scope phía server; theme sáng/tối được giữ sau reload và không thay đổi quyền.
5. Giao việc & Tiến độ: Leader giao/sửa definition; Staff chỉ sửa tiến độ và gửi kết quả; Leader yêu cầu làm lại có lý do rồi xác nhận. Completed khóa sửa nội dung. Tab và nút đúng quyền, bộ lọc tìm được việc nằm sau 20 record đầu của API, pagination/count nhất quán.
6. Kiểm tra desktop/mobile, nền tối, tab bằng bàn phím, Escape và trả focus khi đóng chi tiết; empty/search-empty, lỗi tải và thử lại. File/lịch chỉ bị xóa/dừng sau xác nhận cụ thể.
- Backend options: allowed, thiếu capability, ngoài Team, không lộ field HR, account bị khóa/employment không hợp lệ; action flags không mở rộng quyền mutation.

## Điều kiện không đạt

- Frontend ẩn nút nhưng API vẫn cho phép hành động ngoài capability/scope.
- Share mở rộng audience, direct/team item xuất hiện sai persona hoặc file tải bằng URL public.
- Worker sinh occurrence trùng, bỏ kỳ khi phục hồi hoặc Redis outage làm hỏng request Feed/Task.
- Đánh dấu story `Accepted`/100% khi chưa có nghiệm thu của người sở hữu sản phẩm.


## Hồi quy QA ngày 07/10/2026

[Báo cáo kiểm thử toàn diện MRERP](../archive/testing/mrerp-qa-20261007.md) ghi 207 backend và 33 E2E đạt trên môi trường Docker QA riêng, cùng kiểm tra cạnh tranh PostgreSQL, tải 5–10 phiên, worker/Redis và restore DB/media giả. Không seed/reset database local/demo; trạng thái nghiệm thu sản phẩm giữ riêng, không tự chuyển Accepted.


### Giao việc thu gọn — 28/10/2026

- Không còn hàng tab; Xem việc giữ đúng phạm vi theo quyền.
- Giao việc, Bộ lọc, nút Chờ xác nhận và Thêm → Mục tiêu/Lịch lặp/Làm mới truy cập được.
- Staff không thấy phạm vi xác nhận hoặc lịch lặp nếu thiếu capability.
- Test `apps/mrerp/frontend/e2e/tasks-compact.spec.ts` dùng fixture UI và API giả lập trên Vite QA riêng; không tạo dữ liệu thật. Đã đạt ở desktop và mobile 390 px, không tràn ngang; build frontend đạt. Backend và nghiệp vụ lưu dữ liệu không thay đổi trong đợt này.
