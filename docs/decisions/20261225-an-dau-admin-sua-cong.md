# ADR 20261225: Chỉ Admin thấy dấu Admin sửa Bảng công

Admin sửa giờ, ký hiệu hoặc số tổng ở Bảng công thì người khác chỉ thấy kết quả, không thấy dấu đã sửa, lý do, giờ máy hay dòng Nhật ký.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/mrerp/frontend/src/leave/AttendanceSheet.tsx`
- Related open decision: `Không có`
- Supersedes: `Phần ai xem được dấu sửa và Nhật ký của ADR 20261225 "Admin sửa giờ vào/ra ở Bảng công"`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu "khi admin sửa bảng công thì không hiện trong nhật ký, không hiện thông tin admin sửa" và chọn "Ẩn, chỉ Admin thấy" ngày 25/12/2026, khi đã biết HCNS và CEO cũng không thấy.`

## Decision

1. Máy chủ không gửi các dấu đó cho ai ngoài tài khoản Admin (superuser), kể cả CEO, HCNS, Leader và chính nhân sự.
2. Phần HCNS và CEO sửa vẫn hiện như trước.
3. Không xóa gì: `clock_domain_audit` vẫn ghi đủ ai sửa, giờ cũ, giờ mới, lý do. Giờ máy vẫn giữ để "Về giờ máy".

## Consequences

- HCNS thấy giờ hoặc số khác máy chấm mà không biết vì sao thì phải hỏi Admin.
- Không đổi bảng dữ liệu.
