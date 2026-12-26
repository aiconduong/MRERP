# Roadmap MRERP

**Đã chốt 06/10/2026:** [ADR-0026](../decisions/0026-weekly-images-monthly-excel.md) mở Bảng công theo kỳ: ảnh Đầu tháng/tuần, Excel cả tháng; bỏ tab lịch nghỉ. Implementation và kiểm chứng kỹ thuật hoàn tất trên Docker local, finish reviewer trả `ship`; bằng chứng theo [Leave/Attendance acceptance](../testing/leave-attendance-acceptance.md). Chờ nghiệm thu nghiệp vụ HR/Leader; chưa deploy VPS.

**Bổ sung đã hiện thực local 06/10:** [ADR-0027](../decisions/0027-attendance-source-retention-and-image-replacement.md) giữ file ảnh/Excel ba tháng lịch từ ngày đăng, dọn hàng ngày nhưng giữ số công và lịch sử. Khôi phục Thay ảnh cho HR trên ảnh Cả tháng cũ; nhập Excel toàn công ty chưa triển khai trong bước này. 74 backend tests và hai E2E đạt; migration 0010 đã áp dụng sau backup, chưa có nguồn quá hạn. Nghiệm thu sản phẩm vẫn riêng tại [tiêu chí retention](../testing/leave-attendance-acceptance.md#file-ba-tháng-và-thay-ảnh-tháng-cũ--adr-0027).

**Đã chốt 03/10/2026:** [ADR-0022](../decisions/0022-short-recruitment-pipeline.md) rút gọn pipeline tuyển dụng và thêm kế hoạch sử dụng nhân sự nội bộ, giữ duyệt tin. Implementation hoàn tất local / Chờ nghiệm thu sản phẩm theo [HR acceptance](../testing/hr-expansion-acceptance.md).

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Roadmap này là **Đề xuất mục tiêu**. Mỗi phase cần được xác nhận phạm vi, có vertical slice chạy đúng và có ADR cho quyết định kiến trúc liên quan. Không triển khai toàn bộ module chỉ để làm nhiều menu hoạt động.

Đây là source of truth chịu trách nhiệm chính cho thứ tự phase. Bản trạng thái ngắn nằm tại [06 — Kế hoạch triển khai](../06-ke-hoach-trien-khai.md).

## Phase 0 — Khóa context và nền kỹ thuật

- Tạo repository mới và baseline Git.
- Chuyển context thành source of truth và đường đọc `01–06`.
- Tạo cơ chế ADR và open-decision register.
- Chốt conventions, CI, secret handling và Definition of Done.
- Chỉ scaffold React/Vite và Django/DRF sau khi Phase 0 tài liệu được duyệt và có yêu cầu chuyển phase.

**Trạng thái:** hoàn tất. Source of truth, ADR, glossary, test strategy và repository governance baseline đã được duyệt; CI baseline đã chạy thành công trên GitHub. ADR-0003 đến ADR-0009 đã đóng các quyết định chặn People slice mà không chọn Identity Provider production.

## Phase 1 — Vertical slice nền tảng

- Identity integration giả lập có contract rõ; không tự chọn IdP.
- Employee, Team và employment status theo cơ cấu phẳng dưới CEO.
- Capability, data scope và guard fail-closed.
- MRERP shell và Dashboard tối thiểu.
- Một luồng Task end-to-end: UI → API → database → authorization → audit → test.

**Thứ tự đã thực hiện:** People/HR Foundation là slice đầu; sau baseline Leave/Attendance, Task được mở lại cùng Tổng quan và Bảng tin khi organization/Identity foundation đã sẵn sàng.

**Trạng thái hiện tại:** People/HR Foundation được nghiệm thu `Accepted` ngày 29/08/2026. People account/employment lifecycle, Leave/Attendance và Tổng quan–Bảng tin–Công việc đã được hiện thực, đang `In progress / Chờ nghiệm thu`.

## Phase 2 — Nghiệp vụ nội bộ thiết yếu

- Nghỉ phép/chấm công.
- Phê duyệt theo loại.
- Task/List/Kanban cơ bản.
- Dashboard snapshot/fallback.

**Trạng thái hiện tại:** `In progress` cho foundation Leave/Attendance theo ADR-0012. Phạm vi hiện tại chỉ gồm edit đơn pending, Leader duyệt một cấp, holiday calendar và HR adjustment; Approval tổng quát, máy chấm công, Kanban và Dashboard snapshot chưa được mở.

## Phase 3 — Văn hóa và vận hành nhân sự

- Recognition, sao và đổi thưởng.
- Recruitment.
- Documents.
- Personal Settings.

**Trạng thái hiện tại:** `Implementation hoàn tất / Chờ nghiệm thu` theo ADR-0013. Phase 3 được ưu tiên trước phần còn lại của Phase 2. Baseline đã có Personal Settings, Recruitment, Documents, Recognition, Star ledger/balance/leaderboard xuyên UI/API/database; catalog/redemption đã được duyệt qua [ADR-0020](../decisions/0020-stars-redemption-and-recognition.md), `Implementation hoàn tất / Chờ nghiệm thu sản phẩm`. Ngân sách tiền mặt CEO còn hoãn.

## Phase 4 — Tích hợp product hiện hữu

- Audit tài khoản và Task hiện tại.
- Map UUID.
- ASSETCONTROL OIDC dual-run và rollback.
- Liên kết resource ASSETCONTROL với resource thật trong MKTLogin qua API; không clone MKTLogin và không đưa MKT City vào scope.
- MREKANBAN dùng Task contract hoặc migration được duyệt.

**Trạng thái hiện tại:** `Refining`. Mục tiêu MKTLogin đã được chốt qua ADR-0014; contract API, mapping, quyền thao tác, security và failure handling vẫn bị chặn bởi OD-27. Chưa được coi là đã tích hợp chỉ vì có deep link hoặc bản ghi trùng tên.

**Chuẩn bị tiếp theo:** tài liệu API trong ứng dụng đã được cung cấp; yêu cầu workspace riêng theo Team đã chốt qua ADR-0015. Hoàn thiện [thông tin API cần kiểm kê](../architecture/ecosystem-integration.md#51-thông-tin-api-cần-người-sở-hữu-sản-phẩm-cung-cấp) về workspace thực tế, định danh/liên kết, quyền API và kết nối các máy cài MKTLogin riêng, sau đó đối chiếu khả năng thực tế và trình duyệt phạm vi đọc/xác minh liên kết đầu tiên. Cấp phát, bàn giao và thu hồi tự động vẫn chưa được chốt.

**Bản thiết kế đang duyệt:** [máy công ty + API chỉ đọc + cấp phát có bằng chứng](../architecture/mktlogin-company-device-proposal.md), theo ADR-0016 **Proposed**. Đề xuất thử một Team/Gmail Resource/profile trước; quy trình thu hồi ở bước sau phối hợp bàn giao máy và rà soát quyền tại dịch vụ, theo OD-28. Chưa code, chưa chọn agent điều khiển toàn bộ máy hoặc remote desktop; Phase 4 không chuyển Ready/Accepted chỉ vì đã có bản vẽ.

**Cập nhật bản 02:** workflow MRERP → MKTLogin và chặn quyền dùng khi nghỉ việc là phương án họp nội bộ; không phải khả năng nhà cung cấp đã xác nhận. Tài khoản/profile/tài nguyên công ty giữ nguyên. Cần khảo sát nơi thực thi quyền tại MKTLogin hoặc máy công ty, theo OD-27/OD-28. Khảo sát metadata và thực thi quyền là hai phần cần nghiệm thu riêng; không cam kết tự động chặn khi chỉ khóa MRERP.

## Phase 5 — MRECRM

- Customer, Product và Order tối thiểu.
- Field-level permission.
- Adapter từng kênh và worker riêng.
- Reporting read model sang MRERP.
- Load test trước khi quyết định tách VPS.

## Cổng chuyển phase

Trước khi bắt đầu code Phase 1 cần tối thiểu:

- Source of truth Phase 0 được duyệt.
- Có quyết định về phạm vi vertical slice.
- Contract Identity giả lập được chấp nhận mà không lựa chọn IdP thật.
- Permission semantics tối thiểu cho slice được chốt.
- Data ownership không còn mơ hồ trong slice.
- Definition of Done và chiến lược test được xác nhận.

Backlog dùng [Definition of Ready](../testing/definition-of-ready.md) làm cổng đưa story vào triển khai; không dùng phần trăm prototype để chứng minh production đã hoàn thành.

## Nội dung chưa thuộc các phần People hiện tại

- Không chọn Identity Provider production.
- Không mở Payroll hoặc CRM trong các phần People hiện tại. Recruitment, Documents và Recognition/Stars chỉ mở trong baseline ADR-0013; catalog/redemption mở qua ADR-0020; ngân sách tiền mặt CEO còn hoãn.
- MKTLogin–ASSETCONTROL là workstream Phase 4 riêng; không trộn code integration vào module People/HR.
- Không tự chốt policy nghiệp vụ ngoài ADR đã Accepted.

## Tài liệu liên quan

- [Product backlog](backlog.md)
- [Task vertical slice stories](stories/phase-1-task-vertical-slice.md)
- [People/HR Foundation stories](stories/phase-1-people-foundation.md)
- [Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md)
- [Open decisions](../decisions/open-decisions.md)
- [ADR process](../decisions/README.md)

## Nhập công Excel HR — 01/10/2026

**Đã chốt phạm vi / In progress, chờ nghiệm thu:** [nhập kết quả Excel](leave-attendance-requirements.md#6-nhập-bảng-công-hr-từ-excel) theo ADR-0019. Không gồm kết nối máy hoặc payroll. Tuyển dụng/KPI và MKTLogin giữ trạng thái riêng.

## MRECRM local — 02/10/2026

**Mockup được duyệt triển khai 03/10/2026:** [bản mẫu độc lập](../../prototype/crm/README.md) minh họa 60 đơn từ ba nguồn, chi tiết đơn và thống kê. Chỉ phục vụ duyệt trải nghiệm; không thay trạng thái nghiệp vụ CRM, không chốt quy trình, mapping nguồn hay quyền dữ liệu.

**Lịch sử 03/10/2026 (được thay thế bởi ADR-0029 ngày 07/10):** CRM tại `/crm` có giao diện riêng (header/menu MRECRM, Về MRERP), mở từ ERP trong tab mới và dùng phiên local hiện có. Đơn hàng/Thống kê triển khai **demo giao diện** với 60 đơn giả / 72 bản ghi nguồn, bộ lọc và chi tiết; Quảng cáo/Kế toán vẫn là nội dung chuẩn bị, thêm `/crm/review` để duyệt quy trình/nguồn chuẩn/quyền. **Nghiệp vụ CRM thật chưa triển khai:** không có API, database hoặc connector; demo không chốt production deployment/Identity/SSO hay quyền dữ liệu CRM.

## Ưu tiên demo 06/10/2026

**Đã chốt 03/10:** hoàn thiện Đánh giá, Tuyển dụng và Nghỉ & Công theo [ADR-0021](../decisions/0021-hr-demo-half-day-and-workflow.md). Deadline dành cho demo local. Nhập Excel giữ nguyên; máy chấm công, payroll, MKTLogin và production không mở rộng. Implementation có bổ sung; trạng thái nghiệm thu sản phẩm vẫn riêng tại acceptance của HR/Leave.

## Bảng công Team — 05/10/2026

**Đã hiện thực local, chờ nghiệm thu sản phẩm:** [ADR-0023](../decisions/0023-team-attendance-publications.md). HR chọn Team/tháng, tải PNG/JPG/XLSX, xem trước rồi đăng; thành viên Team hiện tại xem file nguồn và lịch sử phiên bản qua API kiểm quyền. Không OCR/tính công hoặc thay luồng nhập công từng người.

Bổ sung 05/10: Bảng công Excel theo Team có bảng xem trước cả tháng và ghép ngay trên dòng theo ADR-0024, đang kiểm thử local. Đọc ảnh OCR vẫn chưa triển khai; không tuyên bố đã tự nhập công từ ảnh.

## Gọn Nghỉ & Công — 06/10/2026

**Đã chốt / đã hiện thực local, chờ HR/Leader nghiệm thu:** [ADR-0025](../decisions/0025-unified-attendance-publication.md) gom một mục Bảng công, HR một form ảnh/Excel, Leader chỉ xem. Mẫu Chi Tiet đăng và nhập công atomic; ảnh chưa OCR. Không thay homepage, payroll hoặc kết nối máy. Bằng chứng nằm tại [Leave acceptance](../testing/leave-attendance-acceptance.md#tiêu-chí-luồng-thống-nhất).

### Bảng công đơn giản — cập nhật 06/10/2026

Theo phản hồi mới, loại Công dự kiến khỏi giao diện và bổ sung Thay ảnh cho HR trên bản hiện tại, dùng lại cơ chế phát hành version theo [ADR-0025](../decisions/0025-unified-attendance-publication.md). Ảnh cũ giữ trong Lịch sử để đối chiếu; không bổ sung OCR, API xóa hoặc chính sách thu hồi. Backend dự kiến/điều chỉnh giữ nguyên. Implementation local cần HR/Leader nghiệm thu nghiệp vụ.

## CRM nghiệp vụ local 07/10/2026

**Đã hiện thực local / Chờ nghiệm thu nghiệp vụ:** theo [ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md), triển khai nền/quyền/nhập đơn → chi phí và báo cáo → đối soát COD. Thay trạng thái chỉ demo của CRM trong phạm vi này. Chưa connector, production hoặc kế toán tổng hợp. Xem [yêu cầu](crm-requirements.md) và [acceptance](../testing/crm-acceptance.md).

## Identity pilot 08/10/2026

Đã hiện thực và kiểm chứng Keycloak local riêng theo [ADR-0030](../decisions/0030-keycloak-local-pilot.md), giữ debug riêng; chờ nghiệm thu người dùng, chưa production. [Acceptance](../testing/identity-pilot-acceptance.md), [vận hành](../archive/operations/identity-pilot.md).

## CRM hiệu suất Team 08/10/2026

**Đã hiện thực và kiểm chứng local / Chờ nghiệm thu nghiệp vụ:** [ADR-0031](../decisions/0031-crm-sales-performance.md) mở hai tab báo cáo, tổng kết XLSX do Leader xác nhận, mục tiêu tháng và Ads đọc tổng hợp Team. Số tự tính giữ nguồn riêng; công thức lợi nhuận/xả tồn chưa có. Không mở quyền chi tiết đồng nghiệp hoặc liên kết KPI/thưởng ERP. [Acceptance](../testing/crm-acceptance.md).

Bằng chứng mở rộng ADR-0031: [báo cáo kiểm thử CRM 08/10/2026](../archive/testing/crm-performance-qa-20261008.md).

## Facebook source local

ADR-0032 mở bộ kết nối nguồn chỉ đọc Facebook, thay giới hạn không connector trong phạm vi local này. Implementation in progress; nghiệm thu riêng. Không thay quy tắc báo cáo/CPQC, Google/Webcake hoặc production.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** ADR-0033 — nhập số liệu Sheet vào Thống kê: In progress, chờ kiểm thử và nghiệm thu; không thay nguồn API Facebook trong đợt này.


## Nhập Sheet theo nhân sự — 13/10/2026

**Đã chốt:** bổ sung chọn Employee ERP, nguồn orders/costs độc lập và file XLSX/CSV/TSV theo cập nhật ADR-0033. Giữ quyền CEO/Kế toán nhập, Leader/Ads đọc tổng hợp Team. Backend kiểm Employee thuộc Team; thay thế chỉ người/nguồn/kỳ được xác nhận. Chờ nghiệm thu local.
