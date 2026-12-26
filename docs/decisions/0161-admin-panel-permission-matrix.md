# ADR-0161: Trang Quản trị hệ thống và Ma trận phân quyền

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `docs/archive/superpowers/specs/2026-12-16-admin-panel-permission-matrix-design.md`, `apps/node-backend/packages/erp/src/people_domain/permission_catalog.ts`
- Related open decision: `Không có`
- Supersedes: `Phần chọn access bundle từng người ở màn Quản trị (Staff/Leader/HR/CEO)`
- Superseded by: `Một phần bởi ADR-0178 (cho phép cấp thêm quyền riêng từng người)`
- Status rationale: `Người dùng 16/12/2026: "làm thêm admin panel dựa trên work.mrecom.vn nhưng làm thêm ma trận phân quyền (tất cả chức danh vị trí + các quyền hạn của hệ thống)"; chọn "Sửa được, đổi thật", "Cách 1: ô tích"; "CEO, Quản trị và HR"; duyệt bản thiết kế.`

## Context

- **Hiện trạng trước ADR:**
  - Mỗi tài khoản ERP nhận quyền qua một trong 4 nhóm: `People Staff`, `People Leader`, `People HR`, `People CEO`.
  - Đổi nhóm làm ở màn "Quản trị", mỗi người một ô chọn.
  - Chức danh (Ads, Kế toán, HCNS, Mua hàng…) không mang quyền.
  - Muốn biết vị trí nào làm được gì phải đọc mã.
- **Đã chốt:**
  - Quyền kiểm ở máy chủ và fail-closed.
  - Không ghi cứng phòng ban, Team hay cấp bậc MRE vào lõi kiểm quyền.
  - Phạm vi dữ liệu theo Team giữ như ADR-0084.

## Decision

1. **Trang "Quản trị hệ thống"** (theo bố cục admin của work.mrecom.vn) có Tổng quan, Ma trận phân quyền và Nhật ký thay đổi.
   - Xem trang cần `view_people_admin_panel`.
   - Sửa ma trận cần `manage_people_access`.
   - Ban đầu hai quyền này thuộc cột CEO và vai trò thêm "Quản trị hệ thống".
2. **Ma trận:**
   - Cột là vai trò: 4 cấp bậc (Nhân viên, Đội trưởng, Leader, CEO), mỗi chức danh, và vai trò thêm "Quản trị hệ thống".
   - Hàng là các quyền trong danh mục, xếp theo module.
   - Bấm ô là đổi quyền thật, có hiệu lực ở request kế tiếp và ghi nhật ký `people.access.matrix_changed`.
3. **Quyền của một người** = vai trò cấp bậc + vai trò chức danh + vai trò kiêm nhiệm.
   - Mỗi vai trò là một nhóm quyền riêng (`people_domain_role`).
   - Đổi cấp bậc, chức danh hoặc trạng thái thì nhóm của tài khoản được tính lại.
   - Superuser luôn có mọi quyền.
4. **Chống tự khóa:**
   - Ô "Quản lý phân quyền" và "Xem trang quản trị" ở cột CEO bị khóa.
   - Không bỏ được người cuối cùng (đang làm, không phải superuser) có quyền quản lý phân quyền.
   - Khi hai người cùng sửa, người lưu sau nhận "Bảng vừa được người khác đổi, tải lại."
5. **Đưa người vào vai trò có quyền nhạy cảm** (người dùng: "CEO, Quản trị và HR"):
   - Cần quyền mới `assign_sensitive_role`. Ban đầu quyền này thuộc cột CEO, Quản trị hệ thống và HCNS, và là một hàng của ma trận.
   - Nâng lên Leader/CEO làm trong hồ sơ, cùng luật này.
   - Không ai tự cấp thêm quyền cho mình.
6. **Bỏ kiểm theo tên nhóm "People HR"** ở theo dõi đơn nghỉ, mã chấm công và báo duyệt chấm công. Thay bằng quyền mới `hr_operations` ("Nghiệp vụ HCNS"), gieo vào cột HCNS.
7. **Chuyển một lần** bằng lệnh `adopt_role_matrix`:
   - Mặc định chạy thử và in ai được thêm hoặc mất quyền. Có sao lưu và `--rollback`.
   - Trước khi chạy thật, ô chọn bundle cũ vẫn hoạt động. Sau khi chạy, API bundle trả 410.

## Options considered

- **Ô tích, cột là vai trò (chọn).** Dùng lại lớp kiểm quyền đang chạy. Bảng dài hơn vì "Team mình" và "toàn công ty" là hai hàng riêng.
- **Ô 3 mức (Không / Team mình / Toàn công ty).** Gọn hơn nhưng phải viết lại kiểm quyền ở mọi module. Không chọn.
- **Gán quyền từng người.** Khoảng 87 × 77 ô và đi ngược ý bảng theo chức danh. Không chọn; ngoại lệ dùng kiêm nhiệm.

## Consequences

- Đổi quyền không cần sửa mã.
- Đổi chức danh có thể đổi quyền, nên máy chủ chặn ai không có `assign_sensitive_role` khi việc đó thêm quyền nhạy cảm.
- Chưa làm ở ADR này: Lịch, Quản lý Task, Chấm công, Tài liệu mới, Ghi chú (đang ghi cứng theo cấp bậc), quyền CRM, và tab bật/tắt tính năng theo Team. Các phần này sẽ làm ở đợt sau và cần duyệt riêng.
- Rollback: `adopt_role_matrix --rollback` trả nhóm và quyền cấp riêng về đúng bản chụp.

## Bổ sung 18/12/2026 (rà soát phân quyền, người dùng: "Sửa 3 lỗi")

- Leader chỉ chuyển Team được người chưa có Team hoặc thuộc Team mình lãnh đạo. Trước đó Leader kéo được nhân viên Team khác về rồi đặt lại mật khẩu.
- Đặt lại mật khẩu, khóa/mở tài khoản, tạm nghỉ, cho nghỉ và kích hoạt lại CEO, Admin hoặc người có `manage_people_access`: chỉ người cũng có `manage_people_access` (CEO, Admin). HCNS bị từ chối.
- Sửa tên, mã, Nhóm, cách chia khối của Team: chỉ người có phạm vi công ty hoặc Leader của Team đó.

Người dùng 18/12/2026: "Sửa tiếp".

- Không ai tự sửa công của chính mình qua hai đường cũ (`leave/attendance/adjust/`, `actual-attendance/<uuid>/month-summary/`), trừ CEO; giống luật đã có ở Bảng công.
- Quyền CRM `leader` chỉ có hiệu lực khi cấp bậc ERP là Leader. Người bị hạ cấp bậc còn đọc Team mình nhưng không sửa được gì; cấp quyền này cho người không phải Leader bị từ chối (400).
- Khối FB/GG: xem bổ sung cùng ngày ở [ADR-0094](0094-ads-units-by-platform.md).

Người dùng 18/12/2026 duyệt mockup `phan-quyen-1812` ("Duyệt, làm thật").

- Bỏ khỏi ma trận 5 quyền không có chỗ nào kiểm tra (Xem Team, Thêm Team, Sửa Team, Kiểm duyệt ghi nhận, Cập nhật tiến độ). Quyền vẫn còn trong nhóm, không đổi dữ liệu. Test báo lỗi nếu sau này có module dùng lại một quyền trong số này.
- Dưới ma trận có hộp "Không nằm trong ma trận": MRECRM, Quản lý Task, Bước duyệt Yêu cầu, tài khoản ADMIN.
- Bảng Quyền MRECRM tách "Xem được" (Toàn công ty / Team mình / Không vào được, máy chủ tính theo cùng luật với CRM) và "Quyền sửa". Gói CEO và Leader chỉ chọn được cho người đúng cấp bậc.
