# ADR-0207: Ô chọn có tìm kiếm dùng chung (Combobox)

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `User (Product Owner)`
- Related source of truth: `apps/mrerp/frontend/src/ui/combobox.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User chốt chuyển ô chọn danh sách dài sang một component Combobox dùng chung trên @base-ui/react, gõ tìm trực tiếp tại ô và tìm không dấu.`

## Context

Các ô chọn danh sách dài (nhân sự, Team) trước đây mỗi màn tự viết một nút bấm mở popup kèm ô tìm thứ hai bên trong, dễ giật bố cục khi chọn nhiều và thiếu đồng bộ về phím tắt, bộ gõ tiếng Việt và cuộn.

- **Đã chốt:** Danh sách ngắn (vài lựa chọn cố định) vẫn dùng `Dropdown` (`src/ui/select.tsx`, ADR-0193). Ô nhắc tên `@` (`interactions.tsx`) giữ nguyên.
- **Mục tiêu:** Một component `Combobox` dùng chung cho danh sách dài, bấm vào là gõ tìm ngay tại ô đó, hỗ trợ tìm không dấu qua `fold()`.

## Decision drivers

- Trải nghiệm gõ tìm trực tiếp tại ô (không mở popup rồi mới tìm ô nhập thứ hai).
- Tìm không dấu tiếng Việt (`thai` → `Thái Lan`, `hue` → `Huế`, `duc` → `Đức`), tìm theo từ khoá (mã nhân viên, tên Team).
- Không đổi chiều cao ô (không dùng chip), không giật trang hoặc mất vị trí cuộn khi chọn liên tiếp nhiều mục.
- Xử lý đúng `isComposing` khi dùng bộ gõ tiếng Việt và Escape/portal bên trong `<dialog>`.

## Decision

1. Tạo `src/ui/search.ts` với `fold(text)` chuẩn hoá NFD, bỏ dấu, chuyển `đ`/`Đ` thành `d`, chữ thường, gộp khoảng trắng.
2. Tạo `src/ui/combobox.tsx` trên `@base-ui/react` (`Combobox`), hỗ trợ chọn một và chọn nhiều (`multiple`), danh sách mở qua portal, giữ nguyên vị trí cuộn khi chọn nhiều, không dùng chip.
3. Áp dụng trước cho ô người nhận ở Bảng tin (`FeedWorkspace.tsx`), các màn khác thay dần khi làm tới từng màn.
4. Bổ sung ADR-0193: danh sách ngắn tiếp tục dùng `Dropdown`, danh sách dài dùng `Combobox`.

## Consequences

### Positive

- Thống nhất một component tìm kiếm danh sách dài trên toàn frontend MRERP.
- Gõ tìm không dấu nhanh hơn, giữ nguyên vị trí cuộn và không làm nhảy bố cục.

### Negative / trade-offs

- Thêm phụ thuộc `@base-ui/react` vào `apps/mrerp/frontend`.

## Approval record

- Người chấp nhận: User
- Ngày chấp nhận: 2026-12-25
- Bằng chứng/xác nhận: Đặc tả `TASK-045` trong `justdoit.md`.
