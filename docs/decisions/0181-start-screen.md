# ADR-0181: Mỗi người chọn màn hình khi mở app

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/schema/erp-start-screen.sql`, `apps/node-backend/packages/erp/src/preferences_domain/views.ts`, `apps/mrerp/frontend/src/profile/startScreens.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 22/12/2026: "ở hồ sơ của tôi, có thể chọn màn hình starter khi vào app ( hiện tại đang là bảng tin, có thể chọn là màn chấm công luôn cho tiện )". Danh sách màn và cách lưu do agent đề xuất, người dùng xem ảnh và duyệt lên prod 22/12/2026.`

## Context

- App luôn mở ở Bảng tin; người chỉ cần chấm công phải bấm thêm.

## Decision

1. **Hồ sơ của tôi** có ô "Màn hình khi mở app". Chọn là lưu ngay; mặc định Bảng tin.
2. Chọn được: Bảng tin, Chấm công, Quản lý Task, Lịch, Báo cáo, Ghi chú, Yêu cầu, Nghỉ & Công, Nhân sự, Tài liệu. Đây là các màn ai cũng có; màn theo quyền không có trong danh sách.
3. Lưu theo tài khoản, áp dụng cho mọi thiết bị từ lần mở app hoặc tải lại trang kế tiếp.
   - Cập nhật 25/12/2026: tải lại trang thì ở nguyên màn đang đứng, chỉ mở mới mới vào màn này ([ADR-0213](0213-keep-screen-after-reload.md)).
4. Vẫn ưu tiên: đổi mật khẩu tạm, xác nhận hồ sơ lần đầu và link mở thẳng một màn.

## Alternatives considered

- Lưu theo trình duyệt như phần Giao diện: không chọn, vì phải đặt lại trên từng máy.

## Consequences

- Thêm cột `start_screen` vào bảng cài đặt cá nhân; phiên đăng nhập trả thêm `start_screen`. SQL phải chạy trước khi đổi backend.
- API: `PUT /api/v1/settings/me/start-screen/`.
