# ADR 20261225: Admin sửa giờ vào/ra ở Bảng công

Tài khoản Admin sửa được giờ vào và giờ ra của một ngày ngay trong ô của Bảng công; giờ máy ghi vẫn giữ.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/node-backend/schema/erp-clock-sheet-time.sql`, `apps/mrerp/frontend/src/leave/AttendanceSheet.tsx`
- Related open decision: `Không có`
- Supersedes: `Không có (bổ sung ADR-0154)`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu "admin có quyền sửa thời gian vào/ra của chấm công", xem mockup rồi trả lời "Duyệt, lên dev" ngày 25/12/2026.`

## Decision

1. Chỉ tài khoản Admin (superuser) sửa được giờ, chặn ở máy chủ. HCNS và CEO vẫn chỉ đổi ký hiệu công như trước. Không ai tự sửa giờ của chính mình, không sửa ngày chưa tới.
2. Giờ sửa thắng giờ chấm bằng điện thoại, giờ từ Excel và giải trình đã duyệt. Công, muộn, sớm, tiền phạt và Lịch sử chấm công tính theo giờ sửa. Ký hiệu công tự theo giờ, trừ khi Admin chọn tay.
3. Phải ghi lý do (từ 3 ký tự). Nhật ký ghi người sửa, giờ cũ và giờ mới.
4. Giờ máy ghi không bị đè: "Về giờ máy" trả lại đúng giờ và ký hiệu trước khi sửa.

## Consequences

- Chạy `schema/erp-clock-sheet-time.sql` (chỉ thêm một bảng) trước khi đổi bản máy chủ.
- Bấm "Lưu" ở ô ký hiệu của HCNS sau đó vẫn đổi được ký hiệu của ngày, không đổi giờ.
