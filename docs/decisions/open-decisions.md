# Open decisions

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](../product/hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Mọi mục trong phần **Đang mở** có trạng thái **Chưa quyết định**. AI và developer không được tự lựa chọn. Mỗi quyết định ảnh hưởng production phải đi qua ADR và cập nhật source of truth liên quan.

## Đang mở

| ID | Quyết định cần chốt | Tài liệu bị ảnh hưởng |
|---|---|---|
| OD-01 | Identity Provider cụ thể và mô hình vận hành/backup | Identity, deployment |
| OD-02 | Hành vi của phiên đang hoạt động khi IdP ngừng | Identity, operations |
| OD-03 | Break-glass ASSETCONTROL và thời gian giữ login cũ | Identity, integration, operations |
| OD-04 | Ranh giới Captain, Leader và Manager | Product requirements, authorization |
| OD-05 | Quyền Admin Panel ngoài phạm vi đã duyệt; quản trị Rewards đã chốt cục bộ qua ADR-0020 | Product requirements, authorization |
| OD-06 | CRM field-level matrix cho Sales, Marketing/Ads, Kế toán và nhóm liên quan | CRM requirements, authorization |
| OD-07 | Mapping Ads với Marketing trong cơ cấu MRE | Organization configuration |
| OD-08 | Retire MREKANBAN hay giữ làm client/view chuyên sâu dài hạn | Product boundary, integration, roadmap |
| OD-09 | Database riêng hay schema riêng cho MRERP/CRM trên cùng PostgreSQL instance | Data ownership, deployment |
| OD-10 | Stale threshold, timeout, retry và SLA cho Dashboard snapshot | Integration, operations |
| OD-11 | Service-to-service authentication và rotation | Identity, integration, operations |
| OD-12 | Ngưỡng tải, SLA và ngân sách để tách CRM sang VPS riêng | Deployment |
| OD-13 | Công thức lương, chấm công, phép và reward policy còn lại, gồm ngân sách tiền mặt CEO; catalog/hold/refund/hạn mức sao đã chốt qua ADR-0020 | Business requirements |
| OD-14 | Object storage production dài hạn cho attachment/Documents; local-media Feed/Task hiện chỉ là baseline VPS | Data ownership, deployment |
| OD-15 | Reverse proxy, error tracking và monitoring product cụ thể | Deployment |
| OD-16 | Danh sách Team, cấp bậc và capability chính thức; MRE hiện không dùng Phòng ban | Company configuration, authorization |
| OD-17 | Quan hệ codebase ASSETCONTROL Nhà ZUZU với ASSETCONTROL MRE | Product boundary, migration, security |
| OD-19 | Ranh giới thao tác giữa Admin Panel MRERP và IdP: provisioning, deprovisioning, approval và audit | Identity, Admin Panel, operations |
| OD-21 | Secret manager, config delivery, certificate automation và rotation cho production | Security, deployment, operations |
| OD-27 | Contract ASSETCONTROL–MKTLogin: resource mapping, API authentication, permission, sync/reconciliation, failure handling và rollback | Product boundary, data ownership, integration, security, operations, testing |
| OD-28 | Policy bàn giao máy công ty và xử lý thu hồi: actor, quyền Windows/remote, bằng chứng, tài nguyên dùng chung, ngoại lệ và tiêu chí hoàn tất | Integration, authorization, operations, testing |
| OD-29 | Tích hợp chi phí quảng cáo Google Ads, TikTok Ads và Shopee Ads: thứ tự, chủ sở hữu credential, Reader cô lập, kiểm soát chỉ đọc, xoay vòng token và quy tắc chuyển đổi | CRM requirements, Facebook Reader contract, integration, security, operations |
| OD-30 | Kênh WhatsApp (bắt buộc) cho thông báo và nhắc Yêu cầu chính thức: tài khoản WhatsApp Business/nhà cung cấp, số gửi, mẫu tin Meta duyệt, chi phí, nơi lưu số điện thoại và token | Approval requirements, integration, security, privacy, operations |
| OD-33 | Thông báo tự động cho HR và Leader khi có mã Ads lạ đang tiêu tiền hoặc camp của người đã nghỉ còn chạy: kênh, người nhận, tần suất ([ADR-0102](0102-new-and-former-staff-in-reports.md) chỉ nhắc trong báo cáo) | CRM requirements, integration, operations |
| OD-32 | Đọc kho tài nguyên theo Team từ ASSETCONTROL cho Yêu cầu chính thức: API chỉ đọc phía ASSETCONTROL, xác thực service ERP→ASSETCONTROL, ghép mã loại tài nguyên, tần suất ảnh chụp, hiển thị khi cũ hoặc lỗi | Approval requirements, ecosystem integration, security, operations |
| OD-35 | Mã workspace Webcake thật của từng khóa Team: Webcake không gửi mã workspace trong đơn, nên khóa Team Trend đang ghi chung 144218 với EDU. Ai nhập mã, kiểm thế nào, và có sửa lại dữ liệu đã ghi không | CRM data, integration, operations ([ADR-0105](0105-webcake-delivery-rejection-log.md)) |
| OD-37 | API chung cho cả hệ sinh thái (ERP, CRM, MRE Trello…): một cổng chung hay từng cặp ký khóa như ADR-0048; ai cấp khóa, xoay khóa thế nào; cách ghi chi phí trên thẻ Trello cho bảng Test ([ADR-0157](0157-test-ranking-cost-tie-break-and-trello-name.md)) | Integration, identity, operations |

## Chi tiết các nhóm cần duyệt sớm

**OD-30 và OD-32 Chưa quyết định** (mở ngày 18–19/11/2026 cùng [ADR-0093](0093-official-request-approval.md)):
- OD-30: ngày 19/11 người dùng yêu cầu WhatsApp phải báo ngay khi gửi và nhắc mỗi 2 tiếng, nhưng chưa biết công ty có WhatsApp Business API hay chưa. Trước khi chốt kênh, ERP chỉ gửi thông báo trong ERP. Không gửi số điện thoại hay nội dung yêu cầu ra ngoài khi chưa chọn nhà cung cấp.
- OD-36 **đã đóng ngày 28/11/2026** qua [ADR-0111](0111-ladipage-orders-from-pancake-pos.md): doanh số đơn LadiPage qua POS tính **lúc tạo đơn**, giá đọc từ lựa chọn mua trong ghi chú (người dùng: "Lúc tạo đơn"). Trạng thái hủy/hoàn của POS chỉ dùng cho phần Kế toán ở giai đoạn 3.
- OD-31 **đã đóng ngày 19/11/2026** qua ADR-0093: thứ 2 đến thứ 7, 08:00–12:00 và 13:30–17:30, bỏ ngày lễ trong lịch nghỉ của ERP. Việc duyệt thay cũng đã chốt: Trợ lý thay Thủ quỹ, CEO uỷ quyền trong ngày, không ai duyệt liền hai bước.
- OD-32: người dùng chọn làm 2 giai đoạn ngày 19/11. Giai đoạn 1 chỉ có danh mục loại tài nguyên trong ERP. Giai đoạn 2 cần ASSETCONTROL mở API chỉ đọc số lượng theo Team và loại, cùng cách xác thực service riêng cho ERP→ASSETCONTROL; [ADR-0069](0069-native-identity-vps-crm-access.md) mới chốt cho ERP–CRM. Model Resource thật của ASSETCONTROL chưa được audit. Ràng buộc đã có: không đọc database chéo, không gửi secret, ERP không gọi ASSETCONTROL đồng bộ khi tải trang mà dùng ảnh chụp có thời điểm cập nhật.

### Identity và khẩn cấp

OD-01, OD-02 và OD-03 cần được giải quyết trước khi migration login thật hoặc tắt cơ chế đăng nhập cũ. Không tự thiết kế backdoor.

**Xác nhận trực tiếp ngày 03/10/2026:** người dùng chọn hoàn thiện/kiểm tra local trước và tài khoản do công ty cấp riêng. Điều này chốt trải nghiệm cấp tài khoản, chưa chọn IdP hoặc contract provisioning/reset/revoke; OD-01/02/19 vẫn mở. Hướng hosting sau là dùng chung VPS ASSETCONTROL, cần kiểm kê tải và ADR topology trước triển khai; không tự đóng OD-09/12/15/21. [Runbook pilot local](../operations/local-pilot.md) chỉ hiện thực kiểm tra và backup/restore thử trên development.

### Permission và dữ liệu nhạy cảm

OD-04 đến OD-07, OD-16 và OD-19 cần được chốt đủ cho vertical slice bị ảnh hưởng trước khi hiện thực endpoint nghiệp vụ. Không hard-code giả định vào lõi platform.

**Đã chốt cục bộ cho Task Phase 1 qua [ADR-0002](0002-task-authorization-baseline.md):** Captain có permission nền như Staff; Leader có scope các team mình quản lý; Manager tương lai có scope phòng ban nhưng ban đầu không có user Manager; CEO có scope toàn công ty nhưng từng hành động vẫn cần capability. Các quyết định này không tự áp dụng sang CRM, HR, Rewards, Admin Panel hoặc product khác.

**Đã chốt bổ sung qua [ADR-0011](0011-dashboard-feed-task-operational-baseline.md):** Staff/HR đọc Task mình tạo hoặc được giao; Leader thêm Team lãnh đạo; CEO company scope. **Chưa quyết định:** OD-04 vẫn mở cho ranh giới Captain/Leader/Manager ngoài Task; policy Task ngoài phạm vi hiện tại chưa được chốt.

### Topology và vận hành

OD-09 đến OD-12, OD-14, OD-15 và OD-21 cần ADR trước khi lựa chọn production topology/tool. Có thể thiết kế interface/contract mà chưa chọn product cụ thể.

**Đã chốt cục bộ qua [ADR-0012](0012-phase-2-leave-attendance-foundation.md):** Leave nguyên ngày, Leader duyệt một cấp, holiday calendar Việt Nam và HR adjustment được phép trong foundation Phase 2. OD-13 vẫn mở cho loại phép, entitlement, nửa ngày/theo giờ, máy chấm công và công thức lương.

**Đã chốt cục bộ qua [ADR-0013](0013-phase-3-culture-operations-baseline.md):** Recruitment scope/pipeline, Documents local-media/version/retention, Recognition scope, Star ledger không hết hạn, leaderboard và notification preference. **Bổ sung [ADR-0020](0020-stars-redemption-and-recognition.md):** HR/CEO quản trị catalog/duyệt đổi, hạn mức sao Team/tháng, hold/refund/tồn/snapshot và Recognition trong Đánh giá nhân sự. OD-05 chỉ còn phần Admin chưa duyệt; OD-13 giữ các policy còn lại và ngân sách tiền mặt tổng CEO được hoãn. OD-14 vẫn mở cho object storage production.

### Phase 1 People/HR readiness

OD-22 đến OD-26 đã được giải quyết cho phạm vi People/HR Foundation bằng ADR-0003 đến ADR-0009. ADR-0009 chốt cấu hình MRE phẳng `CEO → Team → Employee`; danh sách Team thực tế trong OD-16 vẫn mở. CEO toàn quyền People không tự áp dụng sang module/product khác. Mock Identity không chọn IdP production và không đóng OD-01/OD-19.

**Đã chốt cục bộ qua [ADR-0010](0010-people-account-and-employment-lifecycle.md):** chỉ CEO vào phần Admin access bundle của People; HR quản lý account/employment toàn công ty; Leader reset mật khẩu trong Team lãnh đạo; Staff tự sửa allow-list của hồ sơ. Quyết định này không chốt IdP production, Rewards hoặc quyền Admin của module khác nên OD-01, OD-05 và OD-19 vẫn mở ở các phần còn lại.

**Đã chốt cục bộ ngày 28/08/2026:** HR tạo Employee với initial status `Thử việc`; Leader quyết định `Thử việc → Chính thức` trong Team mình lãnh đạo; CEO có toàn bộ capability People và company scope. HR nhập tự do mã nhân sự duy nhất và chọn có tạo account hay không. Khi chọn tạo account, account và Employee phải cùng thành công; khi không chọn, Employee được phép chưa có account. Credential và workflow cấp account production về sau vẫn thuộc IdP/OD-19.

### Migration product hiện hữu

OD-08 và OD-17 yêu cầu audit code, workflow, dữ liệu và deployment thực tế. Không import hoặc di chuyển dữ liệu chỉ vì codebase có sẵn. OD-18 đã đóng bằng [ADR 20261226](20261226-trello-tai-san-chung-dang-nhap.md).

**Đã chốt qua [ADR-0014](0014-mktlogin-assetcontrol-integration-goal.md):** công ty dùng MKTLogin, MKT City không thuộc phạm vi hiện tại, không clone đầy đủ MKTLogin và đích cuối là resource ASSETCONTROL liên kết với resource thật trong MKTLogin qua API. OD-27 vẫn mở cho contract/security/permission/failure semantics trước implementation production.

**Bổ sung bằng chứng cho OD-27 ngày 03/09/2026:** đã nhận tài liệu API trong ứng dụng MKTLogin 2.1.3; người dùng xác nhận mỗi máy cài app riêng và phân quyền theo Team. **Đã chốt cục bộ qua [ADR-0015](0015-mktlogin-workspace-per-team.md):** các Team sẽ có workspace riêng. OD-27 vẫn mở cho quy tắc định danh/liên kết Team–workspace cụ thể, quyền API theo tài khoản, định danh giữa nhiều máy và kết nối tới API `localhost:4980` khi máy/ứng dụng bật hoặc tắt. [Kết quả đọc tài liệu](../architecture/ecosystem-integration.md#53-kết-quả-đọc-tài-liệu-mktlogin-được-cung-cấp) chưa chốt kiến trúc kết nối hoặc chứng minh API cấp/thu hồi quyền tồn tại.

**Bằng chứng bổ sung cho OD-27:** nhà cung cấp trả lời qua người dùng rằng gỡ quyền không đóng hồ sơ đang mở; thành viên vẫn dùng được. Khi được hỏi API gỡ quyền/buộc đóng trên máy thành viên, nhà cung cấp trả lời không thực hiện được vì khác máy. [Giới hạn thu hồi](../architecture/ecosystem-integration.md#54-giới-hạn-thu-hồi-được-nhà-cung-cấp-trả-lời) phải được tính vào contract: gỡ quyền không phải bằng chứng chấm dứt phiên. Khả năng mở lại/offline và phạm vi API vẫn chưa kiểm chứng; không hứa remote revoke qua API được hỏi.

**Làm rõ mới nhất từ người dùng:** gói công ty/tài khoản con, MRERP → MKTLogin không nhập lại credential và mất quyền dùng khi nghỉ việc là phương án công ty họp bàn, không phải tính năng MKT xác nhận. Tài khoản/profile/tài nguyên công ty phải được giữ nguyên. [Mục 5.6 tài liệu tích hợp](../architecture/ecosystem-integration.md#56-bổ-sung-từ-người-dùng-gói-công-ty-và-tài-khoản-thành-viên) ghi nguồn và giới hạn. OD-27 bổ sung Employee–quyền sử dụng/thành viên, cơ chế đăng nhập và nơi thực thi chặn. Nếu thực thi tại máy thì cần policy OD-28. Chỉ khóa MRERP, giữ nguyên cả quyền MKTLogin và quyền dùng máy thì chưa đạt; phản hồi trước về profile đang mở vẫn có hiệu lực. ADR-0016 bản 02 giữ Proposed.

### Máy công ty và bằng chứng thu hồi

**OD-28 vẫn Chưa quyết định.** Người dùng muốn giữ MKTLogin trên máy công ty cho khoảng 50–60 nhân sự và tính trước bước thu hồi. Cần chốt ai kiểm soát quyền sử dụng Windows/remote, ai thu và kiểm tra máy, ai xác nhận bằng chứng, thời điểm hiệu lực, trường hợp chưa lấy được máy, tài nguyên dùng chung và người có quyền duyệt ngoại lệ. Sở hữu máy không tự bảo đảm đã ngắt quyền truy cập; bàn giao máy không vô hiệu hóa phiên ở nơi khác hoặc thu lại dữ liệu đã sao chép.

[Bản vẽ và kiến trúc máy công ty](../architecture/mktlogin-company-device-proposal.md) và [ADR-0016](0016-mktlogin-company-device-integration-proposal.md) là **Proposed**, chưa được chấp nhận: kiểm kê API chỉ đọc, liên kết/cấp phát rồi theo dõi từng phần thu hồi. OD-27 giữ contract kỹ thuật; OD-28 giữ policy vận hành/bằng chứng. Không tự mở ASSETCONTROL cho IT/HR/Staff (OD-18), không chọn service authentication (OD-11/OD-21) hoặc codebase ASSETCONTROL MRE (OD-17).

### Quảng cáo ngoài Facebook

**Cập nhật 10/12/2026:** phần Shopee của OD-29 đã giải quyết bằng [ADR-0149](0149-shopee-ads-and-orders-reader.md); Google bằng ADR-0091. TikTok vẫn Chưa quyết định.

**OD-29 vẫn Chưa quyết định.** Ngày 18/11/2026, người dùng cho biết công ty còn kinh doanh trên Google và sàn, và yêu cầu khảo sát Google Ads, TikTok Ads và Shopee Ads. [Ghi chú khảo sát](../architecture/ads-platforms-api-research.md) đối chiếu từng thao tác Facebook Reader với API của ba nền tảng. Ghi chú này không chọn nền tảng làm trước, không cấp credential và không mở rộng [ADR-0035](0035-facebook-reader-isolation.md). Google và Shopee không có quyền chỉ đọc ở mức token, nên cần quyết định kiểm soát thay thế trước khi hiện thực.

Ngày 18/11/2026, người dùng yêu cầu triển khai Google Ads thật, mỗi Team một MCC. [ADR-0096](0096-google-ads-cost-sync.md) (**Accepted** 19/11) thêm đọc theo lịch và khối GG. [ADR-0091](0091-google-ads-reader-per-team-mcc.md) (**Accepted** 18/11, giai đoạn 1) chọn bộ đọc Google riêng và giai đoạn xem thử trước khi tính CPQC. TikTok và Shopee vẫn Chưa quyết định.

### Repository baseline

OD-20 đã được giải quyết bằng ADR-0001. Baseline này không lựa chọn Identity Provider, secret manager production hoặc policy nghiệp vụ.

## Đã giải quyết

| ID | Kết quả | ADR |
|---|---|---|
| OD-20 | Repository conventions, CI tối thiểu và secret-handling baseline được chấp nhận | [ADR-0001](0001-repository-governance-baseline.md) |
| OD-22 | Actor/scope quản trị People và organization trong slice được chốt | [ADR-0005](0005-people-authorization-and-field-policy.md) |
| OD-23 | Projection `basic`/`hr_detail` và scope đọc trong slice được chốt | [ADR-0005](0005-people-authorization-and-field-policy.md) |
| OD-24 | Promotion/cardinality/code rule tối thiểu của slice được chốt | [ADR-0005](0005-people-authorization-and-field-policy.md) |
| OD-25 | Mock Identity dev/test và production guard được chốt | [ADR-0004](0004-mock-identity-context.md) |
| OD-26 | Stack Phase 1 được chấp nhận | [ADR-0003](0003-phase-1-application-stack.md) |
| People account/lifecycle | Policy account, self-service, employment lifecycle và Admin access bundle cục bộ được chấp nhận | [ADR-0010](0010-people-account-and-employment-lifecycle.md) |
| Dashboard/Feed/Task baseline | Audience, moderation, Task read scope, Goal, recurrence, local-media và retention cục bộ được chấp nhận; OD-14 không đóng | [ADR-0011](0011-dashboard-feed-task-operational-baseline.md) |
| Phase 3 baseline | Recruitment, Documents, Recognition/Stars và Personal Settings baseline được chấp nhận; object storage production vẫn mở, catalog/redemption được mở rộng qua ADR-0020 | [ADR-0013](0013-phase-3-culture-operations-baseline.md) |
| Rewards mở rộng (OD-05/OD-13 một phần) | HR/CEO quản trị/duyệt, hạn mức Team/tháng, giữ/hoàn sao và tồn được chốt; ngân sách tiền mặt CEO hoãn | [ADR-0020](0020-stars-redemption-and-recognition.md) |
| MKTLogin integration goal | Chỉ tích hợp MKTLogin; không clone; ASSETCONTROL resource phải liên kết resource thật qua API. Contract chi tiết vẫn mở ở OD-27 | [ADR-0014](0014-mktlogin-assetcontrol-integration-goal.md) |

## Những nội dung không còn mở

Các ràng buộc sau là **Đã chốt**, không được biến thành open decision:

- MRERP là nguồn Employee/Team và Task dài hạn.
- CRM sở hữu Customer/Order/Product/Channel/FFM.
- ASSETCONTROL sở hữu Resource/Grant/Vault.
- Chỉ CEO, Leader và Admin hệ thống được cấp quyền truy cập ASSETCONTROL ([ADR 20261226](20261226-trello-tai-san-chung-dang-nhap.md)).
- Product không đọc database chéo.
- Frontend không phải hàng rào authorization.
- Dashboard không gọi CRM trực tiếp trong request tải trang.
- MRERP không được phát triển trong repo/permanent worktree ASSETCONTROL.
- MKT City không thuộc phạm vi dự án hiện tại và không clone đầy đủ MKTLogin.

## Phần OD-13 chốt thêm ngày 01/10/2026

Nhập kết quả Excel HR được chốt theo [ADR-0019](0019-attendance-excel-import.md). OD-13 tiếp tục mở cho công thức ca/công/lương, khóa kỳ, sửa mapping mã chấm công và retention/xóa lịch sử nhập. Không mặc định bảng xuất là công đã duyệt.

## Bổ sung OD-13 ngày 03/10/2026

[ADR-0021](0021-hr-demo-half-day-and-workflow.md) giải quyết nghỉ nửa ngày và công chuẩn thứ Hai–thứ Bảy cả ngày cho demo local. Loại phép/hạn mức/lương/theo giờ/hủy đơn/duyệt thay/khóa kỳ và máy chấm công vẫn Chưa quyết định. Không mở production từ xác nhận demo.

## Bổ sung OD-13 ngày 05/10/2026

[ADR-0023](0023-team-attendance-publications.md) chốt HR phát hành ảnh/XLSX cho Team và toàn Team hiện tại được xem bảng đã đăng. Không thay quyền đọc AttendanceRecord. OCR, diễn giải ký hiệu, khóa kỳ, retention/xóa bản đã đăng và kết nối máy vẫn chưa quyết định; không tự chọn trong delivery này.

ADR-0024 bổ sung Excel theo Team/tháng và UI cả tháng. OCR engine nội bộ/bên ngoài, xử lý dữ liệu ảnh và từ điển ký hiệu vẫn Chưa quyết định; đã hỏi người sở hữu sản phẩm. Không tự gửi ảnh nhân sự ra dịch vụ ngoài.

ADR-0025 thống nhất menu/form ảnh–Excel và phát hành shared monthly snapshot từ mẫu Chi Tiet. Không chốt OCR, diễn giải ký hiệu, sửa mapping, khóa kỳ hoặc retention; các mục chưa quyết định trên giữ nguyên.

[ADR-0026](0026-weekly-images-monthly-excel.md) chốt kỳ ảnh theo lịch và Excel cả tháng cho local, có Đầu tháng và lịch sử riêng mỗi kỳ. Không thay các mục OCR/retention/khóa kỳ/sửa mapping còn mở hoặc quyền AttendanceRecord.

[ADR-0027](0027-attendance-source-retention-and-image-replacement.md) chốt giữ file bảng công và cache xem nguồn ba tháng liên tục; không xóa số công hoặc metadata/version. Retention snapshot công và backup vẫn mở, cùng OCR/khóa kỳ/sửa mapping. Excel toàn công ty đang đề xuất riêng, chưa được xác nhận triển khai.

## Bổ sung OD-13 về tổng kết HR và đi muộn — 06/10/2026

[ADR-0028](0028-attendance-month-summary-and-lateness-policy.md) đang Proposed cho các cột tổng kết HR và phần kết quả riêng thay Công của tôi. Người dùng đã cung cấp workbook tổng kết và chốt 0–2 lần = 0 đồng, 4 lần = tổng 160.000 đồng (không cộng dồn). Còn mở: chia file toàn công ty/Team, xác nhận dòng thiếu mã giữa các sheet, trên 11 lần/miễn trừ/phạm vi/ngày hiệu lực và đối chiếu pháp lý. Không lấy phút làm số lần, không tự thu tiền/trừ lương hoặc mở quyền đọc tiền đồng nghiệp. File thật mới được kiểm tra chỉ đọc, chưa nhập local/Git.

## Bổ sung yêu cầu KPI và công tháng — 17/10/2026

**Xác nhận tiếp theo của người dùng:** mốc đi muộn là 08:03 (giờ vào sau 08:03); mốc về sớm trước 17:30 giữ nguyên. KPI chưa chốt, hướng dự kiến lấy dữ liệu bảng chi phí/Thống kê theo nhân sự; chưa được dùng hướng này làm công thức chấm điểm. Đã tìm lại workbook HR tháng 09/2026 trong Downloads, không cần yêu cầu người dùng gửi lại. Cần kiểm tra ngày nguồn: ô ngày trong sheet chi tiết có kiểu datetime bị đảo tháng/ngày so với thứ và kỳ bảng tổng, không được nhập theo giá trị datetime trực tiếp khi chưa xác minh.

Người dùng yêu cầu đơn giản hóa form Leader, cộng/trừ điểm theo performance/đi muộn và đọc bảng Excel cả tháng để trả số công, ngày đi muộn, ngày về sớm. **Đã chốt:** mốc về sớm trước 17:30. **Chưa quyết định:** giờ bắt đầu/ân hạn đi muộn; xử lý ca, nghỉ đã duyệt và ngày thiếu giờ; bảng điểm cộng/trừ, giới hạn và hiệu lực. Cần workbook mẫu để xác nhận cột giờ và công nguồn; cụm “từ ảnh” cần xác nhận có yêu cầu OCR hay chỉ hiển thị Excel. Chưa chọn OCR hoặc tự suy công từ ảnh. Quy tắc tiền đi muộn ở ADR-0028 không được chuyển thành điểm KPI. Thay đổi giao diện không bật các chính sách này.

## CRM pilot local — 07/10/2026

[ADR-0029](0029-crm-local-orders-ads-cod.md) giải quyết cục bộ OD-06 (field/scope CRM), OD-09 (DB/credential CRM riêng) và OD-11 (xác minh phiên local qua API MRERP). OD-01/02/09/11/12/15/21 vẫn mở cho production. Các mục trên không chặn implementation local đã được người dùng duyệt.

## Identity pilot 08/10/2026

[ADR-0030](0030-keycloak-local-pilot.md) chốt Keycloak, phiên fail-closed và adapter account cho local pilot; OD-01/02/19/11 chỉ được giải quyết trong phạm vi này. Hosting, secret rotation và tích hợp production vẫn mở.


## OD-13 chốt thêm — 21/10/2026

[ADR-0039](0039-hr-month-import.md) chốt nhập Excel công tháng toàn công ty riêng HR, ghép lần đầu/nhớ liên kết, công/nghỉ giữ nguồn và đối chiếu sau 08:03/trước 17:30. Thay phần còn mở về mẫu tháng/giờ bắt đầu trong ghi chú 17/10; KPI, ca/miễn trừ, OCR và chế tài vẫn mở.

## Rename tài khoản Identity — 22/10/2026

**Chưa quyết định cho OIDC/production:** cơ chế rename username đồng bộ provider, retry và compensation khi HR sửa mã theo [ADR-0040](0040-employee-codes-and-local-cleanup.md). Mock local đã hỗ trợ atomic rename; account OIDC hiện fail-closed trước mọi thay đổi local. Không suy ra hỗ trợ production từ kết quả local.

## OD-13 chốt công phép P — 22/10/2026

[ADR-0044](0044-paid-leave-workday-cap.md) chốt P tính 1 công, không cộng trùng vào tổng HR đã gồm phép, tổng hiệu lực không vượt Công chuẩn B2 của file tháng. Công thức lương tháng được chốt một phần qua [ADR-0183](0183-monthly-payroll.md) (tính trên Bảng công, phạt đi muộn trừ vào lương, chốt kỳ); BHXH khai báo, thuế TNCN, tự tính KPI và các phần còn lại của OD-13 giữ mở.

## OD-13 — giao diện đánh giá C, 22/10/2026

Người dùng chọn bố cục C gọn, cộng/trừ điểm đánh giá và thưởng/phạt tiền tách riêng. Mức, điều kiện, giới hạn, quyền và quy trình duyệt chế tài vẫn **Chưa quyết định**; người dùng sẽ chốt sau. UI hiện “Chưa cấu hình”, không dùng số minh họa, không thay công thức KPI hay tạo giao dịch tiền. Xem [yêu cầu giao diện](../product/hr-expansion-requirements.md).

## Người duyệt khi CEO xin nghỉ — 23/10/2026

**Chưa quyết định:** tuyến cho CEO tự xin nghỉ khi không có Leader Team hợp lệ. [ADR-0046](0046-link-only-documents-and-leave-approver.md) chỉ chốt Staff → Leader và Leader → CEO. Không tự duyệt hoặc cấp quyền HR thay thế; UI báo chưa có người duyệt nếu cấu hình không có người hợp lệ.

## Cập nhật 23/10/2026 — Ads trong Đổi thưởng

[ADR-0047](0047-compact-rewards-and-company-ads-ranking.md) chốt projection Ads công ty qua bridge local. Không giải quyết IdP/service authentication/VPS production. Bảng Test theo mã win và mức thưởng/phạt tiền vẫn để đợt sau.

## Bảng Test MREKANBAN — yêu cầu tiếp theo 23/10/2026

**Đã chốt:** mở thực hiện bảng Test, gộp mọi Team theo workspace MREKANBAN, mã win tính cho tác giả bình luận và xếp theo số mã giảm dần. Thay trạng thái hoãn Test ở ghi chú trên; mức thưởng/phạt tiền vẫn chưa chốt. [Yêu cầu sản phẩm](../product/phase-3-requirements.md) chịu trách nhiệm nghiệp vụ.

**Khảo sát đã hoàn tất:** dùng `CardComment.author`, kỳ bảng được cấu hình rõ và liên kết ID nguồn với Employee UUID; bốn tài khoản EDU viết tắt đã được người dùng xác nhận. Tác giả Trello chưa ánh xạ không được suy bằng tên; mã nhân sự Kanban không thay Employee UUID ERP.

**Đã chốt tiếp qua [ADR-0048](0048-kanban-test-ranking.md):** một thẻ một mã, nhiều tác giả chờ xác nhận, kỳ tháng cấu hình theo bảng, liên kết ID tác giả với Employee UUID. Người dùng duyệt projection chỉ đọc HTTPS/Ed25519 với yêu cầu hết hạn sau 30 giây và triển khai VPS sau kiểm thử. Bridge cookie local CRM không áp dụng cho Kanban. Không dùng credential CEO, không đọc chéo database hoặc đưa nội dung comment/attachment vào API bảng hạng. Production SSO và cơ chế xác thực các tích hợp khác vẫn mở. Khóa sổ tự động cuối tháng, sửa kết quả đã khóa và quyền xử lý tranh chấp tác giả chưa được quyết định; bản này tổng kết theo tháng từ nguồn hiện hành, không tự khóa hoặc chia điểm cho nhiều tác giả.

## Đồng bộ xếp hạng nền — 23/10/2026

**Đã chốt nghiệp vụ:** CRM công bố thành công tự cập nhật Ads và Test, giữ Làm mới. CEO xem CRM toàn công ty; Leader xem Team mình. **Đã chốt kỹ thuật:** người dùng duyệt outbox, snapshot, worker và khóa ký riêng trong [ADR-0049](0049-ranking-publication-sync.md), yêu cầu bật local ngày 23/10/2026. Quyết định này không mở rộng cơ chế xác thực production. Nguồn quảng cáo/doanh số của các Team chưa có cấu hình cần xác minh; không tự sao chép nguồn EDU hoặc tạo số 0.
## Lịch lấy dữ liệu CRM — 26/10/2026

**Đã chốt local:** người dùng duyệt [ADR-0055](0055-configurable-crm-daily-collection.md), cấu hình lịch trên Thống kê, xác thực CRM → ERP bằng khóa riêng để kiểm quyền trước lấy/công bố, mặc định 02:00 Việt Nam. Thay trạng thái chưa bật lịch đêm trước đây; không chọn cơ chế xác thực VPS/production trong quyết định này.

## Webcake blacklist local (04/11/2026)

Quyết định file cấu hình/quyền/nghi trùng đã được chốt tại [ADR-0066](0066-webcake-file-blacklist.md). Production endpoint ổn định, đảm bảo giao lại từ Webcake, tải lớn và mapping trang nhiều sản phẩm vẫn cần nghiệm thu/chốt riêng trước mở rộng. Không dùng kết quả local để nâng trạng thái các phần đó.

## Chốt ERP–CRM production — 09/11/2026

[ADR-0069](0069-native-identity-vps-crm-access.md) giải quyết OD-01/02/19 cho ERP–CRM bằng native Django Identity, fail-closed và account lifecycle ERP; OD-11 chốt chữ ký Ed25519 theo mục đích, TTL30 giây và nonce; OD-15 chốt Caddy. OD-09 giữ hai database sở hữu riêng hiện có. OD-21 chốt secret ngoài image/Git và rotation key ID trong gói này; nhà cung cấp kho backup/domain/VPS vẫn chưa có. Các phần ASSETCONTROL/break-glass không thay đổi. Trạng thái triển khai không đồng nghĩa đã nghiệm thu.

## Đăng nhập chung Trello và Tài sản — 26/12/2026

[ADR 20261226](20261226-trello-tai-san-chung-dang-nhap.md) đóng OD-18 và giải quyết OD-01, OD-02, OD-03, OD-11 trong phạm vi ASSETCONTROL và MREKANBAN. Các mục này vẫn mở cho product khác. Bật trên production cần đồng ý riêng.
