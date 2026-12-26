# Identity và phân quyền

Tài liệu này là source of truth chịu trách nhiệm chính cho Identity ownership, SSO target và authorization model. Bản đọc ngắn nằm tại [03 — Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md).

## 1. Ownership

**Đã chốt.**

- Identity Provider sở hữu credential, login flow, subject và phiên SSO.
- MRERP sở hữu Employee profile, organization mapping, employment status và capability cấp hệ sinh thái.
- Product đích sở hữu authorization nghiệp vụ chi tiết đối với dữ liệu của mình.

**Chưa quyết định.** Identity Provider cụ thể và mô hình vận hành/backup.

## 2. Luồng SSO mục tiêu

**Đề xuất mục tiêu cần ADR.**

1. Người dùng mở MRERP.
2. MRERP chuyển tới IdP bằng OIDC Authorization Code flow.
3. Sau xác thực, server tạo phiên bằng cookie `HttpOnly`, `Secure` và `SameSite` phù hợp.
4. MRERP ánh xạ IdP subject với `employee_uuid` và kiểm tra employment status.
5. Khi mở CRM/ASSETCONTROL/MREKANBAN, product đích chạy OIDC flow riêng; phiên IdP giúp không phải nhập lại mật khẩu.
6. Product đích tự kiểm product capability, action, scope, object rule và field policy.

**Không làm.** Không truyền token qua URL, không chia sẻ cookie tùy tiện và không lưu access token dài hạn trong `localStorage`.

## 3. Sáu lớp authorization

**Đã chốt.**

1. Account/employment gate: account và employment còn hiệu lực.
2. Product capability: có quyền vào product hay không.
3. Action capability: xem, tạo, sửa, duyệt, export hoặc quản trị.
4. Data scope: bản thân, team, phòng ban, scope được giao hoặc toàn công ty.
5. Object rule: state/ownership của record có cho phép hành động không.
6. Field policy: query/serializer chỉ trả field được phép.

Frontend có thể ẩn menu/nút để giảm nhầm lẫn nhưng không phải hàng rào bảo mật. Endpoint nhạy cảm phải fail-closed ở server.

## 4. Nguồn dữ liệu tin cậy

**Đã chốt.** Không tin `role`, `team_id`, `owner_id`, `price_access` hoặc capability do client gửi. Server lấy identity, organization, capability và scope từ session/claim đã xác thực cùng dữ liệu server.

## 5. Test authorization tối thiểu

**Đã chốt.** Mỗi endpoint nhạy cảm phải có:

- Allowed.
- Denied do thiếu capability.
- Denied do ngoài scope.
- Field redaction/absence.
- Denied khi account khóa hoặc employment kết thúc.

Thêm test object state/ownership khi endpoint có object rule.

## 6. Field-level authorization CRM

**Đã chốt về nguyên tắc.** Kế toán, Marketing/Ads và Sales không mặc nhiên nhận cùng payload. Field policy phải được thực thi ở server CRM.

**Chưa quyết định.** Ma trận field cụ thể theo chức năng, channel, shop, team và scope.

## 7. Phạm vi truy cập ASSETCONTROL

**Đã chốt.** Chỉ CEO, Leader và Admin hệ thống (`is_superuser`) được cấp quyền truy cập ASSETCONTROL ([ADR 20261226](../decisions/20261226-trello-tai-san-chung-dang-nhap.md)). Product vẫn phải kiểm tra authorization tại server; tên cấp bậc không phải lý do để bỏ qua account/employment, action, scope, object hoặc field check.

MRERP chỉ hiển thị lối chuyển sang ASSETCONTROL khi session có product entitlement `assetcontrol` do backend cấp qua capability `people_domain.access_assetcontrol`. Đây chỉ là điều kiện hiển thị/điều hướng; ASSETCONTROL vẫn phải tự xác thực và kiểm tra quyền ở server của product đích.

**Đã chốt.** Không mở cho đối tượng khác. Admin hệ thống có toàn quyền trong ASSETCONTROL, kể cả Vault. Vai trò và Team ở ASSETCONTROL và MREKANBAN theo ERP; product đích áp và tự kiểm ở server.

## 8. IdP outage và break-glass

**Đã chốt về giới hạn:**

- Không tự phát minh backdoor.
- ASSETCONTROL migration phải có dual-run, UUID mapping, rollback và emergency access trước khi tắt login cũ.
- Không dùng shared static token trong production.

**Đã chốt cho ASSETCONTROL và MREKANBAN** ([ADR 20261226](../decisions/20261226-trello-tai-san-chung-dang-nhap.md)): đăng nhập bằng ERP qua mã dùng một lần; ERP lỗi thì phiên ASSETCONTROL đóng sau 5 phút, MREKANBAN dùng tiếp tối đa 30 phút; đường khẩn cấp do CEO giữ; đăng nhập cũ giữ 2 tuần sau khi mọi người vào được bằng ERP. Mặc định tắt, chưa bật trên production.

**Chưa quyết định cho các product khác:**

- Phiên hiện hữu sống thế nào khi IdP lỗi.
- Grace period/fail-closed rule cho từng product.
- IdP recovery/backup model.

## 9. Admin Panel và Identity Provider

**Đã chốt về ownership.** Admin Panel nằm trong MRERP để quản lý account/employee/access cấp cao; IdP vẫn sở hữu credential, login và phiên.

**Chưa quyết định.** Provisioning/deprovisioning flow, thao tác nào Admin Panel được phép gửi sang IdP, cơ chế phê duyệt và audit cụ thể (OD-19).

## 10. Service-to-service authentication

**Chưa quyết định.** Cần chọn service account/token rotation hoặc cơ chế tương đương. Token tĩnh dùng chung chỉ được phép trong demo cục bộ, không phải production.

## 11. Chuyên biệt hóa cho Task Phase 1

**Đã chốt trong phạm vi Task Phase 1.** [ADR-0002](../decisions/0002-task-authorization-baseline.md) và [ma trận phân quyền Task](task-authorization-matrix.md) áp dụng sáu lớp kiểm tra trên vào capability, scope, field responsibility và state transition của Task.

Các điểm đã chốt gồm Captain có permission nền như Staff; Leader quản lý trong team; Manager tương lai quản lý trong phòng ban nhưng ban đầu không có user Manager; CEO có scope toàn công ty nhưng không bỏ qua capability. Người tạo quản lý trường định nghĩa, người nhận quản lý trường thực thi và hoàn thành cần bước xác nhận riêng.

**Chưa quyết định.** Quyền đọc Task nền của Staff/Captain, hủy/xóa Task và ranh giới cấp bậc ngoài module Task. Không suy rộng ma trận Task sang product/module khác.

## 12. Chuyên biệt hóa cho People/HR Phase 1

**Đề xuất mục tiêu.** [Ma trận phân quyền People](people-authorization-matrix.md) định nghĩa capability, scope, object và field dimensions cho slice. Không capability nào được gán mặc định cho persona cho tới khi ADR-0005 được chấp nhận.

**Chưa quyết định.** Write authority, directory read scope, field projection, employment workflow và mock Identity trust boundary.

## 13. Persona switcher development/test

**Đã chốt trong phạm vi Mock Identity Phase 1.** Theo [ADR-0004](../decisions/0004-mock-identity-context.md), development/test có thể đổi giữa các persona fixture bằng endpoint phía server. Endpoint chỉ chấp nhận allow-list được cấu hình trong backend, tạo một session mới cho account demo hợp lệ và trả normalized actor context. Client không được gửi role, capability hoặc scope để tự nâng quyền.

**Không làm.** Không bật endpoint hoặc hiển thị bộ chọn này trong production; không coi persona demo là quyết định về cơ cấu tổ chức thật; không tự bổ sung Captain/Manager khi capability và dữ liệu mẫu chưa được duyệt.

## 14. Tài liệu liên quan

- [Data ownership](data-ownership.md)
- [Tích hợp hệ sinh thái](ecosystem-integration.md)
- [Ma trận phân quyền Task](task-authorization-matrix.md)
- [Ma trận phân quyền People](people-authorization-matrix.md)
- [Test strategy](../testing/test-strategy.md)
- [Open decisions](../decisions/open-decisions.md)

## Ngoại lệ local MRECRM 07/10/2026

[ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md) chốt cầu nối phiên qua API MRERP cho development/test; không dùng OIDC production chưa được chọn. [Ma trận CRM](crm-authorization-matrix.md) và [contract](crm-contract.md) xác định scope và field redaction cho các chức năng đã hiện thực.

## Identity pilot local 08/10/2026

[ADR-0030](../decisions/0030-keycloak-local-pilot.md) chốt Keycloak local riêng, giữ mock/debug riêng. [Contract pilot](identity-pilot-contract.md) mở rộng baseline; production topology và SSO ngoài pilot chưa chốt.

## Yêu cầu chính thức — 19/11/2026

[ADR-0093](../decisions/0093-official-request-approval.md) thêm **vị trí phê duyệt** (Thủ quỹ, Trợ lý, Kế toán trưởng, Kế toán), gắn với tài khoản ERP. Vị trí này độc lập với gói quyền Nhân sự/Leader/HR/CEO và với role Kế toán của CRM.

- Gán vị trí: quyền `approval_domain.manage_approval_settings` (nhóm People CEO) và superuser (Admin).
- Uỷ quyền: chỉ Employee `rank=ceo` được uỷ quyền bước CEO cho một người, trong một ngày.
- Không ai tự duyệt yêu cầu của mình; không ai duyệt hai bước của cùng yêu cầu; một quyết định cho mỗi người, mỗi bước, mỗi lần trình.
- Lưu trữ chỉ mở cho nhóm tài chính, CEO và Admin.
- Theo [ADR-0205](../decisions/0205-request-kinds-and-limits.md), với 4 loại mua máy chủ xếp người tạo vào một vai (Sếp duyệt, HCNS, Leader, nhân sự) để biết bước nào bỏ và hạn mức nào áp dụng. Trong hạn mức thì không qua bước Sếp duyệt; bước HCNS chi không bao giờ bị bỏ và là bước duy nhất người tạo được tự làm (khi giữ vị trí HCNS mua hàng).
- Yêu cầu trình ký do đúng một người được chọn (CEO hoặc Sếp duyệt) quyết, không chọn được chính mình.
- Ma trận đầy đủ: [approval-contract.md](approval-contract.md).

## Admin "xem như" — 19/11/2026

[ADR-0095](../decisions/0095-admin-read-only-view-as.md), [ADR-0101](../decisions/0101-admin-act-as-on-test-vps.md): superuser ERP dùng ERP như một nhân sự khác bằng ô "Xem như" luôn hiện, đổi người hoặc về tài khoản mình bất cứ lúc nào. Từ 20/11/2026 (VPS chỉ để thử) Admin làm được mọi việc như người đó, kể cả mở CRM. Tự hết sau 12 giờ, có audit `identity.view_as.*`, mọi `AuditEvent` trong lúc xem như ghi thêm `acting_admin`, và băng cảnh báo luôn hiện.

## Identity production ERP–CRM — 09/11/2026

**Đã chốt** theo [ADR-0069](../decisions/0069-native-identity-vps-crm-access.md): native Django Identity trong deployable ERP; cùng origin ERP/CRM, phiên server-side giữ 7 ngày từ lần dùng gần nhất trên máy tính ([ADR-0187](../decisions/0187-computer-stays-signed-in-7-days.md)), còn điện thoại giữ tới khi đăng xuất ([ADR-0165](../decisions/0165-phone-stays-signed-in.md)), CSRF và throttle. Từ 18/11/2026 không còn bắt đổi mật khẩu khi đăng nhập lần đầu ([ADR-0089](../decisions/0089-no-forced-password-change.md)); nhân sự tự đổi trong Hồ sơ khi muốn. Thay yêu cầu IdP bên ngoài cho ERP–CRM; Keycloak chỉ pilot riêng. Bridge ký Ed25519, TTL30 giây, ràng buộc phương thức/đường dẫn/cookie/CSRF/body và nonce dùng một lần. Không đọc DB chéo. Tiến độ kỹ thuật xem [readiness](../operations/vps-production-readiness.md).

**Đã chốt** theo [ADR-0166](../decisions/0166-pause-crm-switch.md): khi CRM tạm dừng, ERP từ chối cấp phiên CRM (403 `crm_paused`) cho mọi người trừ CEO và tài khoản Admin.

**Đã chốt** theo [ADR-0167](../decisions/0167-campaign-name-rules.md): Kế toán và Admin sửa được quy tắc tên camp qua danh sách `camp_rule_teams` trong ngữ cảnh CRM. CRM chỉ nhận quyền này ở `campaigns/name-rules/`; mọi endpoint ghi khác vẫn từ chối vai trò chỉ xem.

**Đã chốt** theo [ADR-0168](../decisions/0168-second-team-ads-and-test-career-log.md): chỉ HR/CEO đặt Team thứ hai của người khác. Leader của Team thứ hai thấy người đó nhưng không sửa hồ sơ, không đặt lại mật khẩu. Người Ads + Test có quyền của cả hai chức danh. Nhật ký sự nghiệp: người đó, Leader của họ, HR và CEO xem; HR/CEO nhập và sửa giai đoạn cũ.

**Đã chốt** theo [ADR-0170](../decisions/0170-work-reports.md): báo cáo ngày / tuần / tháng chỉ người viết và người, Team được chia sẻ (hoặc toàn công ty khi công khai) đọc được; Leader, HCNS, CEO và Admin không có quyền tự động, máy chủ trả 404. Chỉ người viết đổi phạm vi và xóa. Người tạo Check-in trong Lịch thấy ai đã gửi báo cáo cho mình, không thấy báo cáo còn riêng tư.
