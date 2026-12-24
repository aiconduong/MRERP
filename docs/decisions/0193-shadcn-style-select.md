# ADR-0193: Ô chọn kiểu shadcn (Radix Select)

- Status: `Accepted`
- Date: `2026-12-24`
- Deciders: `User`
- Related source of truth: `apps/mrerp/frontend/src/ui/select.tsx`, `apps/mrerp/frontend/src/feedback/FeedbackWorkspace.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `User chốt mẫu ô chọn kiểu shadcn (Radix Select) ngày 24/12/2026, triển khai theo đợt từ component dùng chung và màn Góp ý.`

## Context

- Ô `<select>` gốc do trình duyệt tự vẽ (trên điện thoại hiện bảng chọn của máy), không đồng bộ với giao diện và token màu sáng/tối của MRERP.

## Decision

1. Thêm component `Dropdown` dùng `@radix-ui/react-select` tại `apps/mrerp/frontend/src/ui/select.tsx`, dùng token màu (`surface`, `ink`, `line`, `primary`) và kích thước cảm ứng (`pointer-coarse:`).
2. Thay dần `<select>` theo từng đợt; đợt 1 áp dụng cho hai ô lọc ("Loại góp ý", "Sắp xếp và lọc") ở màn Góp ý. Các ô chưa đổi giữ `<select>` và `Select` trong `ui/kit.tsx`.
3. Trên điện thoại, danh sách xổ xuống hiển thị ngay dưới nút bấm thay cho bảng chọn gốc của máy.

## Security and authorization impact

- Chỉ thay đổi thành phần giao diện chọn giá trị, không thay đổi logic quyền hay API.

## Validation

- `npx tsc -b`, `npm run lint`, `npm run build` ở `apps/mrerp/frontend`, và `e2e/feedback-select.spec.ts`.
