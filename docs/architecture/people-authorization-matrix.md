# Ma trận phân quyền People/HR — Phase 1

Tài liệu này chuyên biệt hóa [Identity và phân quyền](identity-and-authorization.md) cho People/HR Foundation. Actor/scope/field policy trong slice đã được chấp nhận qua ADR-0005; quyền CEO được bổ sung qua ADR-0008. Quyền Admin Panel và policy ngoài slice không được suy ra từ đây.

## 1. Nguyên tắc bắt buộc

**Đã chốt.** Mỗi endpoint nhạy cảm kiểm account/employment, product capability, action capability, data scope, object rule và field policy tại server. Không tin role, `employee_uuid`, Team hoặc capability do client gửi.

**Đã chốt.** MRERP sở hữu organization mapping và capability cấp hệ sinh thái. Tên cấp bậc/phòng ban/team là company configuration, không được hard-code vào permission core.

**Đã chốt cho slice.** HR tạo Employee ở trạng thái `Thử việc` và xem/sửa hồ sơ chi tiết. Staff đọc nhân sự cùng Team. Leader đọc mọi Team, quản lý organization và chỉ chuyển `Thử việc → Chính thức` trong Team mình lãnh đạo. CEO có toàn bộ capability People hiện có, projection HR và company scope.

**Đã chốt qua ADR-0010.** Admin access bundle chỉ dành cho CEO; HR quản lý account/lifecycle toàn công ty; Leader reset mật khẩu trong Team lãnh đạo; Staff self-edit theo field allow-list. Captain/Manager tương lai vẫn **Chưa quyết định**.

## 2. Capability catalog của slice

| Capability | Action | Trạng thái |
|---|---|---|
| `people_domain.view_employee` | Đọc Employee trong scope | **Đã chốt cho slice** |
| `people_domain.view_company_directory` | Mở rộng read scope ra toàn công ty | **Đã chốt cho Leader** |
| `people_domain.view_hr_detail` | Nhận projection HR | **Đã chốt cho HR và CEO** |
| `people_domain.add_employee` | Tạo Employee `Thử việc` | **Đã chốt cho HR** |
| `people_domain.change_employee` | Sửa allow-list hồ sơ HR | **Đã chốt cho HR** |
| `people_domain.promote_employee` | Chuyển `Thử việc → Chính thức` | **Đã chốt cho Leader cùng Team** |
| `people_domain.promote_any_employee` | Mở rộng promotion ra toàn công ty | **Đã chốt riêng cho CEO** |
| `people_domain.manage_organization` | Tạo/sửa Team | **Đã chốt cho Leader và CEO** |
| `people_domain.manage_membership` | Quản lý Employee–Team và Leader–Team | **Đã chốt cho Leader** |
| `people_domain.view_people_audit` | Đọc audit People | **Đã chốt cho CEO toàn People; HR chỉ Employee/account audit** |
| `people_domain.change_own_profile` | Sửa field self-service được phép | **Đã chốt cho mọi account đang hoạt động** |
| `people_domain.provision_employee_account` | Cấp account cho Employee chưa có account | **Đã chốt cho HR và CEO** |
| `people_domain.manage_employee_account` | Khóa/mở account | **Đã chốt cho HR và CEO** |
| `people_domain.reset_employee_password` | Tạo mật khẩu tạm một lần | **Đã chốt cho HR/CEO company; Leader managed-team** |
| `people_domain.change_employment_status` | Tạm nghỉ, nghỉ việc, kích hoạt lại | **Đã chốt cho HR và CEO** |
| `people_domain.import_export_employee` | Import/export CSV không password | **Đã chốt cho HR và CEO** |
| `people_domain.view_people_admin_panel` | Xem Admin access bundle | **Đã chốt riêng cho CEO** |
| `people_domain.manage_people_access` | Gán permission bundle allow-list | **Đã chốt riêng cho CEO; cấm tự hạ quyền** |
| `people_domain.access_assetcontrol` | Cấp product entitlement để hiện lối chuyển ASSETCONTROL; product đích vẫn tự kiểm tra quyền | **Đã chốt cho CEO, Leader và Admin hệ thống** ([ADR 20261226](../decisions/20261226-trello-tai-san-chung-dang-nhap.md)) |

Projection nhạy cảm dùng capability riêng `view_hr_detail`; Staff/Leader không nhận CCCD, ngày sinh hoặc địa chỉ.

## 3. Data scope dự thảo

| Scope | Ý nghĩa |
|---|---|
| `self` | Employee được ánh xạ với actor |
| `managed_team` | Team mà actor có quan hệ quản lý hiệu lực |
| `assigned` | Scope được cấp rõ bằng configuration |
| `company` | Toàn công ty, vẫn cần action capability |

**Đã chốt trong slice:** Staff dùng `managed_team` theo membership hiện tại để đọc; Leader có `company` scope cho đọc directory và `managed_team` cho promotion; HR có `company` scope cho create/read/update Employee; CEO có `company` scope cho mọi capability People hiện có. Captain/Manager chưa có user và chưa có bundle.

## 4. Action matrix

| Hành động | Capability | Scope/object/field rule | Trạng thái |
|---|---|---|---|
| Xem hồ sơ của mình | `people.employee.read_self` | `self`, projection cơ bản | **Đã chốt** |
| Staff xem danh bạ | `people.employee.read_basic` | Team hiện tại, projection cơ bản | **Đã chốt** |
| Leader xem danh bạ | `people.employee.read_basic` | Company scope, projection cơ bản | **Đã chốt** |
| HR xem hồ sơ chi tiết | `people.employee.read_detail` | Company scope, projection HR | **Đã chốt** |
| HR tạo Employee `Thử việc` | `people_domain.add_employee` | Chỉ initial `Thử việc`; input/field allow-list | **Đã chốt** |
| HR sửa hồ sơ chi tiết | `people_domain.change_employee` | Company scope, allow-list HR | **Đã chốt** |
| Leader chuyển `Thử việc → Chính thức` | `people_domain.promote_employee` | Team mình lãnh đạo, hiệu lực ngay, note bắt buộc | **Đã chốt** |
| Leader quản lý Team | `people_domain.manage_organization` | Company scope, object rule/audit | **Đã chốt** |
| Leader gán membership/Leader–Team | `people_domain.manage_membership` | Một Employee tối đa một Team; Team nhiều Leader | **Đã chốt** |
| CEO thực hiện nghiệp vụ People | Tất cả capability People hiện có | Company scope; vẫn tuân object rule, audit và các transition được hỗ trợ | **Đã chốt** |
| Đọc audit | `people_domain.view_people_audit` | CEO được cấp capability; UI audit chưa hiện thực | **Đã chốt actor CEO** |

## 5. Field policy dự thảo

| Nhóm field | Projection | Quy tắc |
|---|---|---|
| Field hệ thống | `system` | Chỉ server ghi; response tối thiểu theo use case |
| Hồ sơ công việc cơ bản | `basic` | UUID, mã nhân sự, tên hiển thị, vị trí và Team; Staff cùng Team và Leader company scope |
| Hồ sơ HR | `hr_detail` | `basic` cộng account, CCCD, ngày sinh, địa chỉ và employment status; HR và CEO |
| Organization relation | `organization` | Đọc/ghi theo capability và scope |
| Employment lifecycle | `employment` | Hạn chế hơn `basic`; transition riêng |
| Audit | `audit` | Không nằm trong Employee payload thông thường |
| Field HR nhạy cảm | `hr_detail` | CCCD, ngày sinh, địa chỉ; HR và CEO, không trả Staff/Leader |

Server phải tạo projection rõ; không serialize toàn bộ model rồi dựa vào frontend để ẩn field.

## 6. Object rule dự thảo

- Không tự sửa field hệ thống hoặc tự gán capability/scope.
- Không dùng endpoint Employee để tạo credential IdP.
- Không xóa cứng Employee đã được tham chiếu.
- Không archive Team còn quan hệ hiệu lực khi chưa xử lý thành viên.
- Không cho actor sửa organization mapping của chính mình nếu policy chưa có phê duyệt/segregation phù hợp.
- Employment không hợp lệ làm fail account/employment gate cho nghiệp vụ được bảo vệ.
- Leader chỉ reset account của Employee thuộc Team đang lãnh đạo và không tự dùng endpoint quản trị.
- `Nghỉ việc` khóa account, thu hồi bundle và giữ history; `Tạm nghỉ` khóa account nhưng giữ bundle.
- Password tạm chỉ xuất hiện một lần trong response command và không được đọc lại.

Các rule của slice được ADR-0005 chấp nhận; rule ngoài slice không được suy diễn.

## 7. Ngoài phạm vi/chưa quyết định

- Captain/Manager account scope, MFA, production session revocation và break-glass.

## 8. Bổ sung Identity pilot local (ADR-0030)

Giữ nguyên capability và scope của CEO/HR/Leader. CEO/HR được thử lại đồng bộ tài khoản; Leader vẫn chỉ reset nhân sự Team mình, không tự reset. Staff đổi password trên Keycloak. Không lấy role từ browser/claim làm quyền nghiệp vụ. Bản OIDC không cung cấp persona và chặn endpoint debug tại server. Khóa/nghỉ việc chặn ngay ERP, phiên cũ không hồi sinh khi mở; lỗi đồng bộ không mở quyền. Chi tiết tại [contract pilot](identity-pilot-contract.md).

## 9. Tài liệu liên quan

- [People stories](../product/stories/phase-1-people-foundation.md)
- [People data contract](people-data-contract.md)
- [People acceptance scenarios](../testing/phase-1-people-acceptance.md)
- [ADR-0005](../decisions/0005-people-authorization-and-field-policy.md)


Cập nhật được duyệt 15/10/2026 (tạo Leader EDU): khi CEO cấp bundle `leader` cho nhân sự rank `staff`, API đồng thời nâng rank thành `leader`, tăng version và audit. Không tự tạo membership; quan hệ quản lý Team được gán riêng. Các bundle/rank khác giữ hành vi cũ. Việc này cho phép tạo Leader mới qua API mà không sửa database trực tiếp.

## Mã nhân sự — 22/10/2026

[ADR-0040](../decisions/0040-employee-codes-and-local-cleanup.md): capability `people_domain.change_employee` cho HR/CEO sửa `employee_code` toàn công ty và đồng bộ username mock. Staff/Leader không có quyền này; self-service không nhận mã nhân sự. Không cấp thêm capability trong cleanup local.

## Quyền bàn giao tên đăng nhập

[ADR-0042](../decisions/0042-account-username-handover.md): POST `/api/v1/people/employees/{uuid}/account/handover/` yêu cầu đồng thời add_employee, change_employee, change_employment_status, manage_employee_account, provision_employee_account, view_hr_detail (prefix people_domain). Company scope HR/CEO, cấm self, actor phải active; target đã Nghỉ việc. Payload HR có lịch sử bàn giao, profile tự xem/Staff/Leader không có. Không chuyển quyền hoặc membership từ người cũ. Account cũ không thể reactivate, unlock, reset hoặc nhận bundle sau bàn giao. OIDC fail closed trước mutation.

## Vị trí công việc — 09/11/2026

Theo [ADR-0070](../decisions/0070-job-titles-and-ads-participation.md), sửa vị trí dùng quyền change_employee hiện có của HR/CEO, kiểm version và audit. Staff/Leader không được tự đổi vị trí để xuất hiện trong bảng Ads. Vị trí không cấp quyền đăng nhập CRM, Kế toán hay HR.
