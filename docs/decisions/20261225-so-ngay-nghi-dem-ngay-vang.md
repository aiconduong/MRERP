# ADR 20261225: Số ngày nghỉ là số ngày vắng mặt

Cột "Số ngày nghỉ" ở Bảng công đếm từng ngày nhân sự vắng mặt, không lấy ngày làm việc trừ ngày có công.

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, `apps/mrerp/frontend/src/leave/sheetTotals.ts`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng yêu cầu ngày 25/12/2026: "số ngày nghỉ phải là số ngày nhân sự vắng mặt chứ không được dùng phép trừ" và "người ta mới dùng app từ thứ 3 tuần này thôi".`

## Context

Mọi ngày trống bị tính là một ngày nghỉ. Các ngày 14 đến 17/12 công ty chưa có dữ liệu chấm công, nên hầu hết nhân sự bị cộng thêm 4 ngày nghỉ.

## Decision

1. Tính là vắng: ký hiệu P, 0, KP (1 ngày) và P/2, x/2, tv/2 (nửa ngày); đơn nghỉ đã duyệt dù hết phép; ngày nghỉ chung không có công; ngày để trống trong khoảng HR có chấm (Sheet hoặc Excel) với người có tên trong bảng của HR.
2. Ngày không có dữ liệu nào thì không tính và không tô đỏ.
3. Mốc tự ghi nghỉ không phép (KP) dời từ 18/12 sang 22/12/2026, ngày nhân sự bắt đầu dùng app: ngày trống trước đó không phải KP. Ai đã chấm trước mốc vẫn giữ công.
4. Giữ nguyên: số HR tự gõ, công và lương.

## Consequences

- Trên màn Bảng công, ảnh và file xuất cùng một cách đếm.
- Không đổi bảng dữ liệu.
