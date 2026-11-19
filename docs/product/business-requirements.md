# Yêu cầu nghiệp vụ MRERP

Tài liệu này là source of truth chịu trách nhiệm chính cho miền nghiệp vụ và ranh giới module. Bản đọc ngắn nằm tại [02 — Yêu cầu sản phẩm](../02-yeu-cau-san-pham.md).

## 1. Mô hình người dùng

**Đã chốt.** Không gộp mọi thuộc tính người dùng vào một cột `role`. Mô hình phải tách tối thiểu:

1. Cấp bậc: Staff, Captain, Leader, Manager, CEO.
2. Employment status: thử việc, chính thức, tạm khóa, nghỉ việc hoặc trạng thái được duyệt khác.
3. Đơn vị tổ chức: phòng ban, team và quan hệ quản lý.
4. Chức năng nghề nghiệp: HR, Sales, Marketing/Ads, Kế toán và nhóm khác.
5. Capability cụ thể.
6. Data scope: bản thân, team, phòng ban, scope được giao hoặc toàn công ty.

**Đã chốt.** Thử việc là trạng thái làm việc, không phải cấp bậc.

## 2. Module MRERP Core

**Đã chốt về miền nghiệp vụ; workflow/policy chi tiết triển khai theo phase.** Ranh giới module phải dựa trên workflow và dữ liệu, không chỉ theo menu.

1. Dashboard: thông báo, Task, trạng thái đơn, recognition và số liệu cá nhân hóa.
2. People/HR: Employee, Team, hồ sơ, employment status và quan hệ quản lý theo cấu trúc `CEO → Team → Employee`.
3. Attendance/Leave: đơn nghỉ, số công, lịch và dữ liệu cá nhân được phép.
4. Approvals: workflow theo từng loại yêu cầu; không mặc định một quyền duyệt cho mọi loại.
5. Tasks: giao/nhận việc, List, Calendar và view cơ bản.
6. Recognition/Rewards: thành tích, sao, bảng xếp hạng và đổi quyền lợi theo policy.
7. Recruitment: yêu cầu tuyển, JD/link nội bộ, ứng viên và pipeline.
8. Documents: thư viện, phân loại, upload, import/export và quyền xem.
9. Personal Payroll: chỉ đúng chủ thể/người có capability; policy nghiệp vụ chưa chốt.
10. Reporting: đọc read model được phép, không join trực tiếp DB product khác.
11. Admin Panel: account, cơ cấu tổ chức, capability, scope, feature flag, audit và integration health.
12. Personal Settings: hồ sơ hiển thị, notification, security và preference.

People/HR Foundation Phase 1 được refinement tại [People stories](stories/phase-1-people-foundation.md). Field, workflow và quyền chi tiết vẫn giữ đúng trạng thái trong [People data contract](../architecture/people-data-contract.md) và [People authorization matrix](../architecture/people-authorization-matrix.md).

**Đã chốt ngày 29/08/2026 cho phạm vi Leave/Attendance hiện tại:** nhân sự gửi đơn nghỉ trên app; đơn là ticket để Leader của Team duyệt; HR xem bảng công nhân sự. Chi tiết và các giới hạn chưa quyết định nằm tại [Yêu cầu Leave/Attendance](leave-attendance-requirements.md).

**Đã chốt theo ADR-0011:** Tổng quan, Bảng tin, Task/Goal/Recurrence và attachment áp dụng [yêu cầu ba module](dashboard-feed-task-requirements.md). Implementation chờ nghiệm thu; không tự mở các workflow bị ghi `Không làm`.

**Đã chốt cho People slice đầu tiên:**

- Form thêm nhân sự yêu cầu mã nhân sự và cho HR chọn có tạo tài khoản đăng nhập hay không. Username chỉ bắt buộc khi checkbox tạo tài khoản được bật; server sinh mật khẩu tạm và trả đúng một lần.
- HR được thêm Employee với trạng thái ban đầu là `Thử việc`; server không cho HR dùng luồng này để tạo thẳng trạng thái `Chính thức`.
- Khi có chọn tạo tài khoản, account và Employee phải được tạo/liên kết trong cùng một thao tác nghiệp vụ; nếu một bước lỗi thì không tạo Employee. Khi không chọn, chỉ Employee được tạo và account có thể cấp sau.
- Mã nhân sự được nhập tự do, không rỗng và không trùng không phân biệt hoa/thường.
- Leader quyết định chuyển một Employee từ `Thử việc` sang `Chính thức`.

**Đã chốt về ranh giới:** mật khẩu là credential do Identity Provider sở hữu; MRERP không được lưu mật khẩu trong Employee, database, audit hoặc log.

**Đã chốt cục bộ qua ADR-0010:** HR/CEO quản lý account và employment toàn công ty; Leader reset mật khẩu trong Team lãnh đạo; Staff tự sửa allow-list trong `Hồ sơ của tôi`. `Tạm nghỉ` khóa account nhưng giữ bundle; `Nghỉ việc` khóa account và thu hồi bundle; `Kích hoạt lại` khôi phục trạng thái/bundle đã lưu. Admin access bundle của People chỉ dành cho CEO.

**Chưa quyết định:** Identity Provider và workflow provisioning/deprovisioning production; chính sách này không được suy ra từ mock adapter development/test.

**Đã chốt riêng cho pilot local, 08/10/2026:** [ADR-0030](../decisions/0030-keycloak-local-pilot.md) chọn Keycloak cho môi trường độc lập. Tài khoản công ty cấp, đổi password lần đầu tại Identity, khóa/reset/nghỉ việc và lỗi đồng bộ theo [contract pilot](../architecture/identity-pilot-contract.md). Bản debug giữ tài khoản demo/chuyển vai trò. Không mở Internet, chưa thay quyết định production ở trên.

**Đã chốt cục bộ qua ADR-0013.** Recruitment nằm dưới navigation Nhân sự nhưng là code module riêng; workflow, scope và retention baseline nằm tại [Yêu cầu Phase 3](phase-3-requirements.md).

## 3. Dashboard và khả năng chịu lỗi

**Đã chốt.** Dashboard không gọi trực tiếp CRM hoặc ASSETCONTROL trong request tải trang. Dashboard đọc snapshot/read model cục bộ.

Khi source product lỗi:

- Dashboard vẫn tải.
- Hiển thị dữ liệu gần nhất và thời điểm cập nhật.
- Hiển thị trạng thái dữ liệu cũ hoặc chưa đồng bộ.
- HR, Task và nghỉ phép không bị treo.

**Chưa quyết định.** Ngưỡng stale, timeout, retry và SLA.

## 4. CRM và dữ liệu theo field

**Đã chốt về nguyên tắc.**

- Kế toán nhận giá, phí, thanh toán, đối soát và trường đơn hàng cần thiết.
- Marketing nhận thông tin khách hàng/dữ liệu chiến dịch cần thiết.
- Dùng chung một bảng UI không có nghĩa nhận cùng payload.
- Server phải áp dụng field policy và data minimization.

**Chưa quyết định.** Ma trận field-level cụ thể cho Sales, Marketing/Ads, Kế toán và nhóm liên quan.

## 5. Task và Kanban

**Đã chốt.** MRERP sở hữu Task nghiệp vụ dài hạn: UUID, người giao, người nhận, trạng thái, deadline và liên kết đối tượng.

MREKANBAN hiện tại chỉ tham chiếu Task và có thể sở hữu bố cục/view chuyên sâu. Không được tạo nguồn Task cạnh tranh.

**Đã chốt trong phạm vi Task Phase 1.** Capability, scope, trách nhiệm theo field, luồng gửi xác nhận và quy tắc self-task được ghi tại [ADR-0002](../decisions/0002-task-authorization-baseline.md) và [ma trận phân quyền Task](../architecture/task-authorization-matrix.md).

**Đã chốt qua ADR-0011.** Staff/HR đọc Task mình tạo hoặc được giao; Leader thêm Team lãnh đạo; CEO company scope. **Không làm trong phạm vi hiện tại:** hủy/xóa/reopen Task và workflow nâng cao chưa được yêu cầu.

**Chưa quyết định.** Retire MREKANBAN hay giữ làm client/view chuyên sâu dài hạn.

## 6. Recognition và Rewards

**Đã chốt về ownership.** MRERP Rewards sở hữu recognition, sao và đổi thưởng. CRM chỉ phát sự kiện thành tích; không tự cộng sao.

**Đã chốt cục bộ qua ADR-0013.** Recognition không tự cộng sao; Leader cấp sao trong Team lãnh đạo, HR/CEO có company scope; ledger append-only, sao không hết hạn trong baseline và leaderboard tháng/quý/năm không lộ giao dịch người khác.

**Đã chốt qua [ADR-0020](../decisions/0020-stars-redemption-and-recognition.md):** HR/CEO quản trị catalog/duyệt đổi, hạn mức sao Team/tháng và giữ/hoàn sao. Ghi nhận chuyển vào Đánh giá nhân sự. Chi tiết tại [Yêu cầu Phase 3](phase-3-requirements.md); ngân sách tiền mặt CEO còn hoãn.

## 7. Yêu cầu authorization cho nghiệp vụ

**Đã chốt.** Mọi endpoint nhạy cảm phải kiểm tra account/employment, product capability, action capability, data scope, object rule và field policy tại server.

Không tin `role`, `team_id`, `owner_id`, `price_access` hoặc capability do client gửi.

## 8. Tích hợp MKTLogin

**Đã chốt qua ADR-0014.** Công ty sử dụng MKTLogin, không dùng MKT City trong phạm vi dự án hiện tại và không yêu cầu clone đầy đủ MKTLogin. Đích nghiệp vụ là người quản lý nhìn thấy resource trong ASSETCONTROL và biết resource đó đang liên kết với đối tượng thật nào trong MKTLogin.

Liên kết phải có định danh ổn định, trạng thái kiểm chứng được và audit phù hợp; một URL tự do hoặc tên nhập tay giống nhau không đủ chứng minh hai resource là một.

**Đã chốt qua [ADR-0015](../decisions/0015-mktlogin-workspace-per-team.md):** các Team sẽ có workspace MKTLogin riêng. Đây là yêu cầu tổ chức mục tiêu, chưa xác nhận mọi workspace đã tồn tại; không đồng nghĩa mỗi máy là một workspace hoặc đã có API tự động cấp/thu hồi quyền.

**Yêu cầu người dùng làm rõ ngày 03/09/2026:** đây là phương án công ty họp bàn, chưa được MKT xác nhận khả năng hỗ trợ. Công ty dự kiến mua gói MKTLogin, cấp quyền dùng tài khoản con cho nhân viên; nhân viên vào MRERP nhận thông tin rồi dùng MKTLogin có sẵn mà không tự nhập credential. Mục tiêu khi nghỉ việc là chấm dứt quyền sử dụng của nhân viên, giữ nguyên tài khoản con, Gmail, profile và tài nguyên công ty. Cần thiết kế liên kết Employee–quyền sử dụng và cơ chế thực thi; không dùng xóa tài khoản/profile để thay cho thu hồi. Khả năng API/SSO/kiểm soát máy và hiệu lực với phiên đang mở vẫn chưa chốt tại [tài liệu tích hợp](../architecture/ecosystem-integration.md#56-bổ-sung-từ-người-dùng-gói-công-ty-và-tài-khoản-thành-viên), OD-27/OD-28 và ADR-0016 Proposed.

**Chưa quyết định.** Resource MKTLogin nào nằm trong scope, ai có quyền link/unlink/sync, thao tác nào được gửi qua API, dữ liệu nào được sao chép và hành vi khi API lỗi.

## 9. Definition of Done

Điều kiện đạt/không đạt không được duy trì lặp lại trong tài liệu nghiệp vụ này. Source of truth chịu trách nhiệm chính là [04 — Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md); chiến lược test chi tiết nằm tại [Test strategy](../testing/test-strategy.md).

## 10. Policy nghiệp vụ chưa chốt

- Công thức lương.
- Chính sách chấm công và phép ngoài baseline tạm thời tại [Yêu cầu Leave/Attendance](leave-attendance-requirements.md).
- Quy trình/phạm vi phê duyệt chi tiết ngoài [Yêu cầu chính thức](approval-requirements.md) (ADR-0093).
- Policy đổi thưởng ngoài ADR-0020, gồm ngân sách tiền mặt tổng của CEO.
- Field matrix CRM.
- Ranh giới Captain/Leader/Manager ngoài policy Task Phase 1.
- Danh sách phòng ban, team, cấp bậc và capability chính thức.
- Contract và policy chi tiết cho liên kết MKTLogin theo OD-27.

## 11. Tài liệu liên quan

- [Tổng quan sản phẩm](product-overview.md)
- [Identity và phân quyền](../architecture/identity-and-authorization.md)
- [Product backlog](backlog.md)
- [Task stories Phase 1](stories/phase-1-task-vertical-slice.md)
- [Dashboard, Feed và Task requirements](dashboard-feed-task-requirements.md)
- [People stories Phase 1](stories/phase-1-people-foundation.md)
- [Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md)
- [Open decisions](../decisions/open-decisions.md)
- [Tích hợp hệ sinh thái](../architecture/ecosystem-integration.md)
