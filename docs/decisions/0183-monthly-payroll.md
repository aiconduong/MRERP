# ADR-0183: Bảng lương tháng tính trên Bảng công

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `Chủ dự án`
- Related source of truth: `apps/node-backend/packages/erp/src/payroll_domain/calc.ts`, `apps/node-backend/packages/erp/src/payroll_domain/views.ts`
- Related open decision: `OD-13`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Chủ dự án đã duyệt mở Bảng lương tháng tính trên Bảng công; HCNS và CEO nhập và chốt, mỗi người chỉ xem phiếu của mình sau khi chốt.`

## Context

Trước đây hệ thống mới có Bảng công tháng (`clock_domain`), chưa có module Bảng lương tháng (`payroll_domain`). Chủ dự án giao triển khai Bảng lương tháng tính trực tiếp trên Bảng công để HCNS và CEO quản lý khoản cố định, nhập thưởng/phạt/tạm ứng theo tháng, chốt kỳ và cho nhân sự xem phiếu lương cá nhân sau khi chốt.

- **Đã chốt:**
  - Dùng lại dữ liệu ngày công từ Bảng công (`sheetRows`) mà không làm thay đổi response của Bảng công.
  - Quản lý bảng lương gồm CEO, superuser hoặc nhân sự có capability `people_domain.view_hr_detail` (HCNS).
  - Mỗi nhân sự chỉ xem được phiếu lương của chính mình và chỉ khi tháng đó đã chốt.
  - Quỹ trà sữa ([ADR-0171](0171-late-fines-into-milk-tea-fund.md)) **giữ nguyên, chưa đổi**; hai cách tính phạt đi muộn đang khác nhau và chờ chủ dự án chốt.
  - Về sớm hiện **không** ảnh hưởng lương (quy tắc sẽ đặt sau); KPI/Win và KPI Ads **nhập tay** (khi CRM xong sẽ tự nối sang).
- **Chưa quyết định:** BHXH khai báo, thuế TNCN, tự tính KPI, quy tắc trừ lương khi về sớm.

## Decision drivers

- Tái sử dụng quy tắc tính công đã nghiệm thu của Bảng công (`sheetTotals`, `firstThree`, `leaveOpenings`), tránh lệch số giữa Bảng công và Bảng lương.
- Bảo mật dữ liệu lương: phân quyền fail-closed ở server, nhân sự thường và Leader không xem được bảng tổng.
- Khi đã chốt tháng, snapshot `rows` được lưu cứng để việc sửa Bảng công hoặc hồ sơ lương về sau không làm đổi số liệu kỳ đã chốt.

## Options considered

### Option A — Lưu bảng lương tách biệt trong `payroll_domain` và tính trên `sheetRows`

- Mô tả: Tạo 3 bảng `payroll_domain_profile`, `payroll_domain_entry`, `payroll_domain_month`; tách `sheetRows` từ `clock_domain/views.ts` để tính công tự động và cho phép HCNS/CEO sửa đè các cột cho phép trước khi chốt.
- Ưu điểm: Ranh giới dữ liệu rõ ràng, Bảng công giữ nguyên hành vi, chốt tháng lưu snapshot JSONB độc lập.
- Nhược điểm: Có hai cách tính phạt đi muộn song song với Quỹ trà sữa ([ADR-0171](0171-late-fines-into-milk-tea-fund.md)) cho tới khi chủ dự án hợp nhất.
- Rủi ro: Cần chạy `schema/erp-payroll.sql` khi triển khai.

### Option B — Lưu trực tiếp vào bảng của `clock_domain`

- Mô tả: Gắn cột lương vào `clock_domain`.
- Nhược điểm: Trộn dữ liệu chấm công (Leader được xem phạm vi Team) với dữ liệu lương nhạy cảm (chỉ HCNS/CEO).

## Decision

Chọn **Option A**: mở module `payroll_domain` (`/api/v1/payroll/`) với các công thức sau:

### Công

- **Danh sách nhân sự trong tháng**: nhân sự `probation`/`official` (không phải tài khoản quản trị), hoặc `terminated`/`paused` mà lần chuyển sang trạng thái đó xảy ra từ ngày đầu tháng trở đi; loại người có `joined_on` sau ngày cuối tháng; người đã `terminated`/`paused` lấy trạng thái `from_status` và không tính công (kể cả lễ) cho các ngày sau ngày chuyển trạng thái.
- **Công chuẩn** = số ngày trong tháng − số Chủ nhật (không trừ lễ).
- **Ngày chính thức `D`** = `profile.official_on`, nếu trống thì lấy lần sớm nhất có `from_status = 'probation' AND to_status = 'official'` từ `people_domain_employmenttransition`, không có thì `null`. Khi `D` sau ngày cuối tháng, Bảng công tháng đó tính theo trạng thái `probation`.
- **Ngày `t3`** = các ngày `firstThree(joined_on, holSet)` nằm trong tháng (đến mốc cắt) có công (mark khác rỗng, `0`, `KP`, `?`) cộng các ô HCNS ghi `t3` ngoài 3 ngày đó; `totals_edit.t3` (nếu có) thay số đếm.
- **Tổng công hưởng lương** = `official + probation + leave + holiday` theo quy tắc `sheetTotals` (mốc cắt `min(ngày cuối tháng, hôm nay)`), trừ công của các ngày `t3` ở mọi trạng thái để không trả hai lần.
- **Phần thử việc (85%)**: có `D <= cuối tháng` → tách 85%/100% theo `D` (kể cả khi hồ sơ còn ghi `probation`); không có `D` hoặc `D > cuối tháng` → `probation` tính toàn bộ 85%, `official` tính các ô `tv`/`tv/2` là 85% và phần còn lại 100%.
- **Phần chính thức** = tổng − phần thử việc.
- `days_official`, `days_probation`, `days_t3` trong `entry` nếu khác `NULL` thì ghi đè số tự động.

### Tiền (đơn vị: đồng, `bigint`)

- `byDays = round(base_salary × (reduce_85 ? 0.85 : 1) × côngChínhThức / côngChuẩn)`
- `trial = round(base_salary × 0.85 × côngThửViệc / côngChuẩn)`
- `first3 = 50000 × ngàyT3` (thay cho lương ngày của các ngày đó)
- `gross = byDays + trial + first3 + responsibility_allowance + other_allowance + kpi_win + kpi_ads + bonus_holiday + bonus_week_month + bonus_quarter + add_other`
- **Số lần muộn** = `entry.late_count`, nếu `NULL` thì `totals_edit.late` của Bảng công, nếu không có thì đếm đến mốc cắt các ô HCNS đã sửa có mark `m`/`mk`/`m/s` hoặc ô khác có `late_minutes > 0` và mark thuộc `m`, `mk`, `m/s`, `tv`, `tv/2` (không đếm ngày lễ/ngày công ty `L`), bỏ qua ngày nghỉ nửa buổi (`off` khác rỗng), ngày `t3` và ngày có giờ chấm đầu tiên của người vào làm trong tháng đó. Về sớm hiện **không** ảnh hưởng lương.
- **Phạt muộn** (`n` = số lần): `n < 3 → 0`; `n >= 3 → 80000 × 2^(n - 3)` (không cộng dồn, không trần).
- **BHXH** = `bhxh_enabled ? round(bhxh_salary × 10.5%) : 0`
- `net = gross - bhxh - late_fine - minus_other`; `due = net - paid`
- **TK CTY** (`company_transfer`): `entry.company_transfer` nếu khác `NULL`; nếu không và `bhxh_enabled` thì `clamp(round(bhxh_salary × côngTổng / côngChuẩn + phone_allowance + 730000 × côngTổng / côngChuẩn - bhxh), 0, max(net, 0))` với `côngTổng = côngChínhThức + côngThửViệc`; không đóng BHXH thì `0` (`phone_allowance` chỉ dùng cho phép tính này).
- **Tiền mặt** = `payment_method === 'cash' ? net - company_transfer : 0`; **CK** = `net - company_transfer - cash`.

**Lưu ý giữ nguyên Quỹ trà sữa:** Quỹ trà sữa ([ADR-0171](0171-late-fines-into-milk-tea-fund.md)) **giữ nguyên, chưa đổi**; hai cách tính phạt đi muộn đang khác nhau và chờ chủ dự án chốt.

## Remaining open questions

- Phần còn mở của `OD-13`: BHXH khai báo, thuế TNCN, tự tính KPI, và thống nhất cách tính phạt đi muộn với Quỹ trà sữa ([ADR-0171](0171-late-fines-into-milk-tea-fund.md)).

## Consequences

### Positive

- Tính công và lương thống nhất với Bảng công, có cơ chế chốt kỳ bất biến và mở chốt khi cần điều chỉnh.

### Negative / trade-offs

- Hai quy tắc phạt đi muộn (Quỹ trà sữa vs. trừ lương) tồn tại song song tạm thời.

### Risks and mitigations

- Rủi ro sai số làm tròn hoặc thiếu snapshot khi đổi hồ sơ: đã khóa `PATCH` trả `409` khi tháng đã chốt và lưu `rows` jsonb.

## Security and authorization impact

- Chỉ CEO, superuser hoặc nhân sự có quyền riêng `people_domain.manage_payroll` ("Quản lý bảng lương", mặc định cấp cho các nhóm có `hr_operations`, `People CEO` và role `rank:ceo`) được truy cập `month`, `PATCH`, `lock`, `unlock`. Người chỉ có `people_domain.view_hr_detail` bị từ chối (`403`).
- Sau khi tháng đã chốt, `PATCH month/<employee>/` chỉ cho phép cập nhật `paid` ("Đã trả") và/hoặc `note` ("Ghi chú") (cập nhật đồng thời `entry` và dòng tương ứng trong `payroll_domain_month.rows` với `due = net - paid`, không tính lại các số khác); mọi trường khác trả `409`.
- Nhân sự thường và Leader chỉ gọi được `mine/` và chỉ nhận dòng của chính mình khi tháng đã chốt.
- Tài khoản nghỉ việc/tạm nghỉ/chưa liên kết bị từ chối (`403`).
- Mọi thao tác sửa hồ sơ lương, sửa entry tháng, chốt và mở chốt đều ghi `people_domain_auditevent`.

## Data and contract impact

- Sở hữu dữ liệu: `payroll_domain` trong MRERP Core (`apps/node-backend/schema/erp-payroll.sql`).
- Không thay đổi contract của `clock_domain`.

## Rollout and rollback

- Chạy `apps/node-backend/schema/erp-payroll.sql` trước khi bật API.
- Rollback: gỡ mount `payroll_domain` khỏi `config/urls.ts`.

## Validation

- Unit test cho `calc.ts` (công chuẩn, tách thử việc/chính thức, 3 ngày đầu, phạt muộn, BHXH/TK CTY) và integration test cho phân quyền, chốt/mở chốt, audit, validation.

## Documentation updates

- Cập nhật `docs/decisions/open-decisions.md` (`OD-13`) và `AGENTS.md`.

## Approval record

- Người chấp nhận: Chủ dự án
- Ngày chấp nhận: 2026-12-23
- Bằng chứng/xác nhận: Giao task `TASK-024` trong `justdoit.md`.
