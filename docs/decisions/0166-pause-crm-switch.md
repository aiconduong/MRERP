# ADR-0166: Nút Tạm dừng CRM trong Quản trị hệ thống

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/people_domain/crm_pause.ts`, [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng 18/12/2026: "thêm một nút trong quản trị hệ thống là có tạm dừng CRM không … tất cả nhân sự … sẽ thấy CRM bị mờ đi, nếu cố bấm vào sẽ có thông báo: CRM tạm khóa"; "tất nhiên CEO/ADMIN vẫn vào được như bình thường"`

## Context

- Có lúc cần đóng CRM với cả công ty mà không gỡ quyền từng người.

## Decision

1. Quản trị hệ thống có thẻ **CRM** với nút **Tạm dừng CRM** / **Mở lại CRM**. Người bấm được là người có quyền quản lý quyền truy cập (`manage_people_access`). Mỗi lần đổi có một dòng nhật ký.
2. Đang tạm dừng thì mọi người, kể cả Leader, HR và Kế toán, thấy ô CRM mờ ở ô chuyển sản phẩm. Bấm vào thì báo "CRM tạm khóa". **CEO và tài khoản Admin vẫn vào bình thường.**
3. Máy chủ ERP là nơi chặn: cấp phiên CRM trả 403 `crm_paused`. Mở thẳng đường dẫn CRM, hay đang ở sẵn trong CRM, đều ra màn "CRM tạm khóa" ở lần tải kế tiếp.
4. Việc chạy nền (đọc đơn, chi phí, Sheet) và phần ERP lấy số từ CRM (bảng xếp hạng, Top doanh số) **không** dừng, nên mở lại là có đủ số.

## Trade-offs và giới hạn

- Admin đang "xem như" một nhân sự thì thấy đúng như nhân sự đó, tức là cũng bị khóa.
- Trang CRM đang mở vẫn giữ số đã tải trên màn hình cho tới lần tải kế tiếp.
- Không có hẹn giờ tự mở lại.
