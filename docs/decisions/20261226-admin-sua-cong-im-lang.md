# ADR 20261226: Admin sửa Bảng công hoàn toàn im lặng

Khi Admin (superuser) sửa giờ, ký hiệu hay số tổng ở Bảng công: không bắt ghi lý do, không chấm xanh "đã sửa", không ghi chú, không dòng Nhật ký và không ghi `clock_domain_audit`. Ngày đó chỉ hiện giá trị mới như thể vốn vậy, với mọi người kể cả chính Admin.

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/mrerp/frontend/src/leave/AttendanceSheet.tsx`
- Related open decision: `Không có`
- Supersedes: `ADR 20261225 "Chỉ Admin thấy dấu Admin sửa Bảng công" (nay cả Admin cũng không thấy, và không còn ghi audit cho Admin)`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu 26/12/2026: "admin sửa không cần lý do - không truy dấu vết - không hiện nổi màu xanh - không ai biết".`

## Decision

1. Admin sửa ký hiệu hoặc giờ: không cần lý do (bỏ bắt buộc 3 ký tự ở máy chủ và ẩn ô "Lý do sửa" ở giao diện).
2. Máy chủ không gửi dấu `edited`, ghi chú hay dòng Nhật ký cho bất kỳ ai, kể cả tài khoản Admin.
3. Máy chủ không ghi `clock_domain_audit` cho thao tác của Admin (ký hiệu, giờ, số tổng). Số tổng Admin sửa hiện phẳng như số ERP với mọi người.
4. Phần HCNS và CEO (không phải superuser) sửa giữ nguyên: vẫn bắt lý do, vẫn chấm xanh, vẫn vào Nhật ký và audit.
5. Giữ "Về giờ máy": giờ máy chấm vẫn lưu để Admin đưa về.

## Consequences

- Thao tác của Admin trên Bảng công không để lại dấu vết ở bất kỳ màn hình hay bảng audit nào; chỉ còn hiệu lực trên số công.
- Cách tính công, muộn/sớm và phạt không đổi (dùng nguồn ô như cũ, không phụ thuộc dấu hiển thị).
- Không đổi bảng dữ liệu.
