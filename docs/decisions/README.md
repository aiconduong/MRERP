# Architecture Decision Records

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](0017-public-recruitment.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Thư mục này lưu các quyết định kiến trúc có ảnh hưởng đáng kể đến product boundary, dữ liệu, security, integration, deployment hoặc vận hành.

## Khi nào cần ADR

- Hiện thực một mục có nhãn **Đề xuất mục tiêu**.
- Giải quyết một mục **Chưa quyết định**.
- Thay đổi data ownership hoặc contract liên product.
- Chọn Identity Provider, database topology, service authentication hoặc break-glass.
- Thay đổi ranh giới deployable/repository.
- Chấp nhận một trade-off có tác động dài hạn.

## Trạng thái ADR

- `Proposed`: đang đề nghị; chưa được dùng làm quyết định production.
- `Accepted`: đã được người có thẩm quyền chấp nhận.
- `Rejected`: không được chọn.
- `Superseded`: đã được ADR mới thay thế.
- `Deprecated`: không còn nên dùng nhưng chưa bị thay thế hoàn toàn.

## Quy tắc

1. Sao chép [ADR-TEMPLATE.md](ADR-TEMPLATE.md) thành `YYYYMMDD-ten-viec.md`. Không lấy số thứ tự nữa; ADR đã có số giữ nguyên.
2. Không đánh dấu `Accepted` nếu chưa có xác nhận rõ ràng.
3. ADR phải phân biệt facts, constraints, options và decision.
4. Mục **Chưa quyết định** không được lén đặt vào phần Decision.
5. Khi ADR được chấp nhận, cập nhật source of truth liên quan và [open-decisions.md](open-decisions.md).
6. Nếu ADR và source of truth mâu thuẫn, nêu mâu thuẫn và đồng bộ tài liệu trước khi triển khai.

## Vòng đời quyết định

```text
Open decision
    ↓
ADR Proposed
    ↓ người có thẩm quyền duyệt
ADR Accepted / Rejected
    ↓
Cập nhật source of truth và open-decision register
    ↓
Mới được hiện thực nếu các cổng khác đã đạt
```

Một xác nhận trong chat chỉ được dùng khi thực sự xuất hiện trong task hiện tại hoặc được lưu lại bằng ADR/source-of-truth update. Không tạo ADR hồi tố để hợp thức hóa một lựa chọn đã tự triển khai.

## Danh sách ADR

Danh sách này đóng ở các ADR có số. ADR mới không thêm dòng vào đây: xem các file có tên bắt đầu bằng ngày trong thư mục này. Tóm tắt từng quyết định cũ: [tom-tat-den-20261224.md](tom-tat-den-20261224.md).

- [ADR-0001: Repository governance baseline](0001-repository-governance-baseline.md) — `Accepted`.
- [ADR-0002: Task authorization baseline cho Phase 1](0002-task-authorization-baseline.md) — `Accepted`; chỉ chốt policy Task trong vertical slice đầu tiên.
- [ADR-0003: Application stack baseline cho Phase 1](0003-phase-1-application-stack.md) — `Accepted`.
- [ADR-0004: Mock Identity context cho Phase 1](0004-mock-identity-context.md) — `Accepted`; dev/test only.
- [ADR-0005: People authorization và field policy Phase 1](0005-people-authorization-and-field-policy.md) — `Accepted`.
- [ADR-0006: Employee và Identity account provisioning](0006-employee-account-provisioning.md) — `Superseded` một phần bởi ADR-0007.
- [ADR-0007: Tài khoản Employee tùy chọn và mã nhân sự linh hoạt](0007-optional-employee-account-and-flexible-code.md) — `Accepted`.
- [ADR-0008: CEO có toàn quyền trong People/HR Phase 1](0008-ceo-people-full-access.md) — `Accepted`.
- [ADR-0009: Cơ cấu MRE phẳng theo Team](0009-flat-team-organization-for-mre.md) — `Accepted`.
- [ADR-0010: People account và employment lifecycle](0010-people-account-and-employment-lifecycle.md) — `Accepted`; IdP production vẫn chưa quyết định.
- [ADR-0011: Tổng quan, Bảng tin và Công việc operational baseline](0011-dashboard-feed-task-operational-baseline.md) — `Accepted`; implementation vẫn chờ nghiệm thu và OD-14 vẫn mở.
- [ADR-0012: Nền Leave và Attendance đơn giản cho Phase 2](0012-phase-2-leave-attendance-foundation.md) — `Accepted`; OD-13 vẫn mở cho payroll và policy chi tiết.
- [ADR-0013: Phase 3 — Văn hóa và vận hành nhân sự](0013-phase-3-culture-operations-baseline.md) — `Accepted`; catalog/redemption được bổ sung tại ADR-0020; object storage production vẫn mở.
- [ADR-0014: Mục tiêu tích hợp MKTLogin với ASSETCONTROL](0014-mktlogin-assetcontrol-integration-goal.md) — `Accepted`; contract API/security/permission/failure vẫn mở ở OD-27.
- [ADR-0015: Workspace MKTLogin riêng theo Team](0015-mktlogin-workspace-per-team.md) — `Accepted`; chỉ chốt yêu cầu workspace riêng, contract và quyền API vẫn mở ở OD-27.
- [ADR-0016: Tích hợp MKTLogin trên máy công ty](0016-mktlogin-company-device-integration-proposal.md) — `Proposed`; bản vẽ/kiến trúc để duyệt, chưa code; contract và policy bàn giao/thu hồi vẫn mở ở OD-27/OD-28.

- [ADR-0017: Tuyển dụng công khai](0017-public-recruitment.md) — Accepted.
- [ADR-0018: KPI hàng tháng](0018-monthly-performance.md) — Accepted.

- [ADR-0019: Nhập bảng công Excel](0019-attendance-excel-import.md) — Accepted ngày 01/10/2026.

- [ADR-0020: Sao, đổi thưởng và ghi nhận trong đánh giá nhân sự](0020-stars-redemption-and-recognition.md) — Accepted ngày 02/10/2026; ngân sách tiền mặt CEO hoãn.

- [ADR-0021: Hoàn thiện demo HR, nghỉ nửa ngày và thứ Bảy](0021-hr-demo-half-day-and-workflow.md) — Accepted ngày 03/10/2026; demo local 06/10, KPI tự đặt bởi Leader.
- [ADR-0022: Pipeline tuyển dụng gọn và kế hoạch sử dụng nhân sự](0022-short-recruitment-pipeline.md) — Accepted ngày 03/10/2026; bỏ Đề nghị, giữ duyệt tin.

- [ADR-0023: HR đăng bảng công cho Team](0023-team-attendance-publications.md) — Accepted ngày 05/10/2026; ảnh/XLSX private, toàn Team hiện tại xem nguồn đã đăng.

- [ADR-0024 — Bảng công tháng theo Team](0024-team-scoped-attendance-month-grid.md) — Accepted, Excel local; OCR chưa triển khai.

- [ADR-0025 — Một mục Bảng công và một form ảnh/Excel](0025-unified-attendance-publication.md) — Accepted 06/10; nhập và đăng mẫu Excel atomic.

- [ADR-0026 — Ảnh theo tuần, Excel cả tháng](0026-weekly-images-monthly-excel.md) — Accepted 06/10; kỳ theo lịch, thêm Đầu tháng, giữ lịch sử riêng theo kỳ.

- [ADR-0027 — File bảng công ba tháng và thay ảnh](0027-attendance-source-retention-and-image-replacement.md) — Accepted 06/10; nguồn/cache hết hạn, số công/lịch sử giữ, phục hồi thay ảnh tháng cũ.

- [ADR-0028 — Tổng kết công tháng và chính sách đi muộn](0028-attendance-month-summary-and-lateness-policy.md) — Proposed 06/10; chờ mẫu cột tổng kết HR, cách cộng tiền và đối chiếu pháp lý; chưa code khoản tiền.

- [ADR-0029: MRECRM local](0029-crm-local-orders-ads-cod.md) — `Accepted` cho đơn hàng, quảng cáo, COD và cầu nối local; chưa chọn SSO production.
- [ADR-0030: Keycloak pilot local](0030-keycloak-local-pilot.md) — `Accepted` cho đăng nhập và account lifecycle trong pilot độc lập; giữ debug riêng, chưa triển khai production.
- [ADR-0031: Theo dõi bán hàng và hiệu suất](0031-crm-sales-performance.md) — `Accepted` local; tổng kết Leader xác nhận, mục tiêu tháng và quyền Ads đọc tổng hợp Team.

- [ADR-0032 — Facebook source local](0032-facebook-source-local.md): Accepted, lấy nguồn CEO-only theo yêu cầu; chưa chi phí nghiệp vụ hoặc production.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** [ADR-0033 — Báo cáo Sheet đã xử lý](0033-crm-sheet-metrics.md) — Accepted.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](../architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.

- [ADR-0035 — Facebook reader local](0035-facebook-reader-isolation.md): Accepted, cô lập token cũ bằng dịch vụ đọc/mTLS trên Docker local.

- [ADR-0036 — CPQC campaign và tổng kỳ hiện có](0036-campaign-cpqc-report.md): Accepted, local EDU trước; phép tính thật phải có căn cứ đã xác nhận.

- [ADR-0037 — CPQC Insights và backend tiếp tục](0037-insights-only-backend-collection.md): Accepted, thu thập nhẹ bền tại backend; công bố vẫn kiểm quyền ERP.

- [ADR-0038 — Leader chỉ định cấu hình Facebook](0038-designated-leader-facebook-configuration.md): Accepted; envelope mã hóa, listener cấu hình mTLS riêng, panel thu gọn.

- [ADR-0039: Excel công tháng và đối chiếu giờ](0039-hr-month-import.md) — Accepted, local.

- [ADR-0040 — Mã nhân sự và dọn dữ liệu local](0040-employee-codes-and-local-cleanup.md): Accepted ngày 22/10/2026; HR chỉnh mã MRE + số, username theo mã; cleanup local một lần đã được xác nhận.

- [ADR-0041 — Mã chấm công trong hồ sơ](0041-employee-attendance-code.md): Accepted, HR sửa mã và nhận diện Excel theo mã.

- [ADR-0042 — Bàn giao tên đăng nhập](0042-account-username-handover.md): Accepted; giữ username, tách Employee/Identity và lịch sử, Mock Identity local.

- [ADR-0043 — Ký hiệu công HR và chỉnh tổng tháng](0043-hr-attendance-marks-and-summary-edits.md): Accepted, dùng ký hiệu HR và sửa từng chỉ số có audit.

- [ADR-0044: Công phép P và giới hạn công tháng](0044-paid-leave-workday-cap.md) — Accepted.

- [ADR-0045: Thư mục tài liệu và phục hồi local](0045-document-folders-and-recovery.md) — Accepted.

- [ADR-0042 — JD từ Tài liệu](0042-recruitment-jd-documents.md): lựa chọn vị trí và form gọn, nguồn Lark.

- [ADR-0046: Tài liệu chỉ dùng link và chọn người duyệt nghỉ](0046-link-only-documents-and-leave-approver.md) — Accepted.

- [ADR-0047: Đổi thưởng gọn và bảng Ads toàn công ty](0047-compact-rewards-and-company-ads-ranking.md) — Accepted.
- [ADR-0048: Bảng Test từ MREKANBAN](0048-kanban-test-ranking.md) — Accepted; projection chỉ đọc, ký Ed25519, đếm thẻ theo tác giả.

- [ADR-0049: Đồng bộ xếp hạng sau công bố CRM](0049-ranking-publication-sync.md) — Accepted; người dùng duyệt khóa ký riêng và bật đồng bộ local ngày 23/10/2026.
- [ADR-0050: JD và form ứng tuyển tối giản](0050-public-jd-and-minimal-application.md) — Accepted; Họ tên + CV, bỏ điều kiện liên hệ bắt buộc.

- [ADR-0052: Thử một JD tĩnh local](0052-local-static-jd-trial.md) — Accepted cho bản thử; giữ định dạng HR, form hiện hành và đo dung lượng/tốc độ, chưa chuyển hàng loạt.

- [ADR-0053: JD tĩnh tại link tuyển dụng ERP](0053-static-jd-on-erp-careers.md) — Accepted local; áp dụng bản đã thử trên 4173, kiểm trạng thái tin bằng API ở server, giữ form/pipeline.

- [ADR-0054: Thư viện JD tĩnh cho tin mới](0054-static-jd-catalog-for-new-openings.md) — Accepted local; 26 JD giữ layout HR, template theo nguồn sau duyệt, preview nội bộ có kiểm quyền, bỏ iframe Lark.

- [ADR-0055: Lịch lấy dữ liệu CRM](0055-configurable-crm-daily-collection.md) — Accepted local; cấu hình trên Thống kê, kiểm quyền chạy nền, tự công bố và cập nhật Ads/Test.

- [ADR-0056: Nhập file đơn hàng công ty](0056-company-order-file-intake.md) — Accepted local; preview, chống nhập lại, hàng chờ nghi trùng và số đơn trong Quản lý đơn hàng.


- [ADR-0057: Doanh số khách đặt từ combo](0057-combo-order-sales.md) — Accepted; tiền hàng nguyên tệ, tách ship, sửa giá có audit và thống kê tại Quản lý đơn hàng.

- [ADR-0058: Doanh số combo trong Thống kê](0058-combo-statistics-provisional-fx.md) — Accepted; doanh số theo ngày/nhân sự từ đơn đã nhận, tỷ giá PHP tạm và ngày thiếu để trống.

- [ADR-0059: Facebook mỗi 30 phút](0059-interval-facebook-collection.md) — Accepted local; recent, backfill, tự công bố và polling phiên bản.

- [ADR-0060: Bảo toàn CPQC và điều kiện xếp hạng](0060-cpqc-report-integrity.md) — Accepted local; khoản chưa phân bổ, lịch sử và freshness đúng nguồn.

- [ADR-0066 — Webcake file blacklist và review local](0066-webcake-file-blacklist.md): Accepted; cấu hình ngoài Git, quyền CEO/Kế toán, chống trùng theo nhóm, Order dùng chung ledger.

- [ADR-0068 — Kết nối Webcake theo nhân sự](0068-webcake-employee-connections.md): Accepted local; page động, chống trùng và bảo toàn cutover.

- [ADR-0071 — Ô tỷ giá doanh số PHP/VND](0071-sales-exchange-rate-control.md).

- [ADR-0073 — Tham chiếu sản phẩm báo cáo](0073-product-reporting-references.md).

- [ADR-0076 — Lịch sử báo cáo được xác nhận từ Sheet](0076-confirmed-sheet-history.md).

- [ADR-0077 — Gộp đọc CPQC trong một lượt kiểm quyền có giới hạn](0077-bounded-cpqc-group-read.md).

- [ADR-0078 — Giảm request và thời gian chờ khi thu thập CPQC](0078-cpqc-request-budget.md) — Option B Accepted và đã triển khai VPS 13/11 (slot 37–38 request, 4–5,5 phút); Option C Proposed.

- [ADR-0095 — Admin "xem như" người khác, chỉ xem](0095-admin-read-only-view-as.md) — Accepted 19/11.
- [ADR-0096 — Tự đọc chi phí Google Ads và tính vào khối GG](0096-google-ads-cost-sync.md) — Accepted 19/11 (giai đoạn 2 của ADR-0091; chưa cộng vào tổng Team và xếp hạng).
- [ADR-0093 — Yêu cầu chính thức và luồng phê duyệt trên ERP](0093-official-request-approval.md) — Accepted 19/11 (đã hiện thực; WhatsApp chờ OD-30, kho ASSETCONTROL chờ OD-32).
- [ADR-0091 — Đọc Google Ads qua MCC của từng Team, bắt đầu bằng màn xem thử](0091-google-ads-reader-per-team-mcc.md) — Accepted 18/11 (giai đoạn 1: xem thử).
- [ADR-0090 — Giao diện mới cho Cấu hình kết nối và quyền vào màn](0090-connection-settings-redesign.md) — Accepted 18/11.
- [ADR-0089 — Bỏ bắt buộc đổi mật khẩu khi đăng nhập lần đầu](0089-no-forced-password-change.md) — Accepted 18/11.
- [ADR-0099 — "Đặt lại mật khẩu" trong Nhân sự đặt về một mật khẩu chung](0099-hr-reset-shared-password.md) — Accepted 19/11.
- [ADR-0100 — Duyệt chủ trương và Đề nghị thanh toán trong module Yêu cầu](0100-purchase-approval-and-payment-flow.md) — Accepted 20/11 (thay hai loại tiền của ADR-0093; Thủ quỹ tự đề xuất để sau).
- [ADR-0101 — "Xem như" của Admin dùng ERP như người được chọn, giống ô Vai trò ở local](0101-admin-act-as-on-test-vps.md) — Accepted 20/11 (thay phần chỉ xem của ADR-0095; VPS chỉ để thử).
- [ADR-0102 — Người mới và người đã nghỉ trong báo cáo](0102-new-and-former-staff-in-reports.md) — Accepted 20/11 (mã giữ vĩnh viễn, xóa sổ khi nghỉ; hồ sơ lưu trữ; chi phí đi theo người đã chạy).
- [ADR-0103 — Hàng chờ giữ webhook Webcake khi CRM khởi động lại](0103-webcake-webhook-buffer.md) — Accepted 21/11 (deploy CRM không còn làm mất đơn).
- [ADR-0104 — Đề nghị thanh toán thêm bước Trưởng bộ phận mua và bước Trợ lý](0104-payment-flow-purchase-head-and-assistant.md) — Accepted 21/11 (thay các bước Đề nghị thanh toán của ADR-0100).
- [ADR-0105 — Nhật ký đơn Webcake không vào được CRM](0105-webcake-delivery-rejection-log.md) — Accepted 23/11 (ghi lại lượt gửi đơn bị từ chối, tab Nhật ký nhận đơn).
- [ADR-0106 — Dev và production chạy chung một VPS](0106-dev-and-production-on-one-vps.md) — Accepted 23/11 (hai bộ Compose tách biệt, `dev.` bị giới hạn tài nguyên và không nối ra ngoài; dữ liệu dev chép từ production đã ẩn khách, cửa vào có mật khẩu chung; đóng OD-34).
- [ADR-0107 — CRM tự đọc đơn mọi page Webcake, và gắn API hàng loạt](0107-webcake-workspace-sweep-and-bulk-attach.md) — Accepted 26/11 (Leader nhập workspace + khóa đọc ở "Cấu hình chung", CRM đọc từng page có lượt gửi mới mỗi 10 phút; tiện ích Chrome chỉ thêm kết nối CRM; nhật ký nhận đơn gộp vào Cần kiểm tra).
- [ADR-0108 — Mọi Team chạy cùng một luật, Team mới chỉ cần điền token và khóa](0108-every-team-same-automation.md) — Accepted 26/11 (Facebook chưa có quy tắc CPQC tính VIT × ô tỷ giá tháng như Google; lịch đọc tự tạo; tỷ giá mọi loại tiền; đơn MYR/THB; khối GG tự bật khi có Google; danh mục sản phẩm đầu tiên tự tạo).
- [ADR-0109 — Đơn form LadiPage vào CRM như Webcake, nằm trong Doanh số](0109-ladipage-form-orders.md) — Accepted 27/11 (cùng URL và khóa Team; số đơn 19 chữ số tự tạo, page theo link, giờ theo message_time; ô LadiPage trong Doanh số cho mọi Team; chưa có API đọc lại đơn sót).
- [ADR-0110 — Bước chưa có người thì người tạo chọn người xử lý](0110-request-stand-in-handler.md) — Accepted 27/11 (thay dòng "Liên hệ CEO hoặc Admin" bằng ô chọn; chọn được bất kỳ ai đang làm việc trừ người tạo; chỉ cho bước đó của yêu cầu đó).
- [ADR-0111 — Đơn LadiPage lấy qua POS Pancake, nằm trong ô LadiPage](0111-ladipage-orders-from-pancake-pos.md) — Accepted 28/11 (khóa tài khoản POS, nhiều shop mỗi Team; đơn POS thành đơn LadiPage qua luật sẵn có; đọc mọi dòng ghi chú, Leader chọn ô mã Ads/sản phẩm/link và xem thử trước khi tính; 3 giai đoạn: đọc định kỳ, webhook, trạng thái; chỉ đọc; doanh số tính lúc tạo đơn, OD-36 đã đóng).
- [ADR-0112 — Dòng chi phí quảng cáo nhập tay ở màn Quảng cáo](0112-manual-ad-cost-rows.md) — Accepted 28/11 (Leader/CEO thêm cho cả Team và sửa, xóa mọi dòng nhập tay; nhân sự Ads chỉ thêm cho mình và sửa, xóa dòng mình tạo; cộng vào CPQC và Báo cáo; dòng đồng bộ không sửa được).
- [ADR-0113 — Leader thêm tài khoản quảng cáo Facebook bằng ID](0113-leader-adds-ad-accounts.md) — Accepted 28/11 (nút + và popup ở bảng tài khoản CPQC, giao diện giữ nguyên; CRM tự đọc tên/tiền tệ/múi giờ; thêm lại tài khoản đã tắt; đọc bù từ đầu tháng; chỉ CEO/Leader).
- [ADR-0114 — Đơn Webcake/LadiPage nhận người theo hồ sơ ERP, không cần tài khoản đăng nhập](0114-webcake-orders-by-erp-profile.md) — Accepted 28/11 (mã Ads trên form nhận mọi hồ sơ đang làm của Team; người đã nghỉ giữ đơn đến ngày nghỉ, đơn sau đó giữ `employee_left_before_order`; mã chưa có hồ sơ vẫn chờ HR tạo hồ sơ).
- [ADR-0115 — CRM chỉ đọc nguồn, chặn mọi đường sửa ngược lại nguồn](0115-crm-reads-sources-only.md) — Accepted 28/11 (chốt chặn: chỉ lệnh đọc tới Webcake/POS/Facebook/Google/LadiPage; bộ đọc Google chỉ `googleAds:search`; gỡ tiện ích gắn API hàng loạt, thay ADR-0107 §2).
- [ADR-0116 — Ô Tìm ở Cấu hình kết nối (Team đang mở)](0116-connection-search.md) — Accepted 28/11 (tìm tài khoản QC, ID, page, nhân sự, không dấu; chỉ Team đang mở; bấm kết quả mở đúng tab/nguồn và tô sáng dòng; chỉ đọc CRM).
- [ADR-0117 — Đề nghị thanh toán không bắt buộc chủ trương](0117-payment-without-purchase.md) — Accepted 28/11 (bỏ lỗi "chưa có chủ trương"; chọn chủ trương thì vẫn kiểm như ADR-0100; đường duyệt không đổi).
- [ADR-0118 — Sửa mã Ads gõ nhầm ngay trong Báo cáo chi phí](0118-ads-code-typo-fix.md) — Accepted 28/11 (icon bút trên dòng "Nhân sự mới", Enter là nhận diện; mã sai tính như mã đúng cho chi phí GG/FB và đơn form, cả quá khứ; chỉ so mã; CEO/Leader; có Hoàn tác và Audit).
- [ADR-0119 — Đơn có trong Sheet công ty mà CRM chưa nhận thì tự vào doanh số](0119-company-sheet-backfill.md) — Accepted 01/12 ("Cần kiểm tra" chỉ còn đơn có dữ liệu; đơn chưa về/lượt bị từ chối sang Cấu hình chung; Tự đọc đơn đọc `form_data/all?page_id=` và báo khóa không xem được đơn; Sheet công ty là nguồn vá chỉ-đọc qua google-ads-reader, ghép SĐT + giờ ±2 phút, nhập qua đúng đường đơn lịch sử Webcake).
- [ADR-0120 — Đề nghị thanh toán chọn người cho từng vị trí như Cài đặt](0120-payment-pick-handlers-per-position.md) — Accepted 01/12 (form có đủ vị trí như Cài đặt, điền sẵn người giữ vị trí; Leader của người tạo và CEO cố định; đổi người chỉ cho yêu cầu đó; thay ô "Người xử lý thay" của ADR-0110 cho riêng Đề nghị thanh toán).
- [ADR-0121 — Mã Ads trong hồ sơ nhân sự ERP](0121-ads-code-on-erp-profile.md) — Accepted 02/12 (ô Mã Ads trong hồ sơ, HR và Leader sửa; CRM tự điền bảng Mã Ads của Team, lệch thì theo ERP).
- [ADR-0122 — Tab thêm tay ở Báo cáo và đơn ghi nhận dưới mã Ads](0122-manual-report-tabs-and-code-orders.md) — Accepted 02/12 (Leader/CEO thêm tab theo mã Ads hoặc nhân sự ERP; đơn có mã chưa ai giữ vào dòng "Nhân sự mới · MÃ" của Team; Facebook không giữ đơn có mã).
- [ADR-0123 — Báo cáo chi phí có kiểu xem Mới, bỏ hàng tab tên nhân sự, và giao diện sáng](0123-report-new-view-and-clean-theme.md) — Accepted 02/12 (nút Cũ/Mới; bấm tên nhân sự mở màn riêng; giao diện sáng IBM Plex Sans).
- [ADR-0124 — Mỗi Team có nhiều token Facebook (nhiều BM), thêm/xóa được bất kỳ token và MCC nào](0124-several-facebook-tokens-per-team.md) — Accepted 02/12 (ô Token 1…N như khóa POS; tài khoản chỉ ngừng tính khi không token nào thấy; gỡ được MCC cuối).
- [ADR-0125 — Danh sách đen theo Team đọc từ Sheet, so khớp số Philippines, hồi tố tháng hiện tại](0125-team-blacklist-from-sheet.md) — Accepted 03/12 (loại Sheet "Danh sách đen", số 639/09/9 cùng khóa, lệnh `apply_team_blacklist`).
- [ADR-0126 — Tab Sheet của Team liệt kê vấn đề theo từng Sheet](0126-sheet-tab-problems-per-sheet.md) — Accepted 03/12 (việc cần làm từ dữ liệu CRM, vì sao doanh số lệch, đơn chỉ một bên, tài khoản QC Sheet có mà CRM chưa đọc; chỉ đọc).
- [ADR-0127 — Biệt danh trên link đơn POS được đọc như mã Ads](0127-utm-nickname-as-ads-code.md) — Accepted 03/12 (từ đầu `utm_source` như 187, 4Dtu01, H1 thành "Nhân sự mới · BIỆT DANH", Leader gắn người bằng ô chọn sẵn có; lệnh `apply_utm_nicknames` tính lại tháng hiện tại).
- [ADR-0128 — Chỉ hồ sơ ERP gắn mã Ads cho người; mã chưa có người vào một dòng "Chưa nhận diện"](0128-erp-only-ads-identity.md) — Accepted 03/12 (CRM thôi thêm/gỡ mã; một dòng "Chưa nhận diện" mỗi Team cho CPQC và doanh số; bỏ tab theo mã).
- [ADR-0129 — Nhân sự còn hai chế độ xem, Team gộp vào Sơ đồ tổ chức, bỏ Nhật ký](0129-people-two-views-org-chart.md) — Accepted 03/12 (Danh bạ + Sơ đồ tổ chức; bấm từng người để xem/sửa, quản lý Team và Leader trên sơ đồ; Staff chỉ Team mình; giao diện mới chỉ module Nhân sự).
- [ADR-0130 — Người chạy Ads (marketer) của đơn POS là một lớp nhận diện mã Ads](0130-pos-marketer-as-ads-code.md) — Accepted 03/12 (sau ô Ads của form, trước link; mã viết hoa duy nhất trong tên marketer; đơn đã tính không tự chuyển người; lệnh `apply_pos_marketers` đọc lại tháng hiện tại).
- [ADR-0131 — Bảng tin theo bố cục tz, cột phải sinh nhật – người mới – ghi nhận, lọc bài](0131-feed-tz-layout-highlights.md) — Accepted 03/12 (chỉ đổi giao diện; sinh nhật chỉ ngày/tháng; `GET /api/v1/feed/highlights/`; `?filter=official|team`; không ghim/@/hashtag).
- [ADR-0132 — Bảng tin cho ghim và sửa bài từ menu "⋯", hộp xác nhận xóa trong app](0132-feed-pin-and-edit.md) — Accepted 03/12 (HR/CEO ghim tối đa 3 bài; tác giả sửa chữ; migration `feed_domain.0002`; thay `window.confirm`).
- [ADR-0135 — Bảng tin kiểu "Bảng điểm" đầy chiều ngang, khối Top doanh số, menu trái mới](0135-feed-scoreboard-top-sales-and-menu.md) — Accepted 04/12 (Top doanh số = bảng Ads Đổi thưởng, 3 tên + Team, CRM `top=3` giữ chung 10 phút; thẻ tài khoản ở chân menu; bỏ hộp chờ xác nhận chính thức ở Nhân sự)
- [ADR-0136 — Hiệu ứng mùa đông, chỉ chào người mới nhất, làm lại Đánh giá & Đổi thưởng](0136-winter-effect-newest-newcomer-ranking-redesign.md) — Accepted 04/12 (công tắc Hiệu ứng ở bánh răng; Người mới chỉ 1 người, không phải admin; Bảng xếp hạng có bục top 3; đồng bộ tắt thì đọc CRM thay bản chụp cũ)
- [ADR-0133 — Campaign của Team trên link đơn POS quyết người của đơn](0133-pos-campaign-as-ads-code.md) — Accepted 04/12 (form → campaign Google/Facebook của Team → marketer → link; lệnh `apply_pos_campaigns` chuyển đơn tháng hiện tại đã tính, có Audit).
- [ADR-0134 — Đơn POS đã hủy tự loại, đơn POS còn mới chờ giá](0134-pos-canceled-orders-auto-excluded.md) — Accepted 04/12 (`pos_canceled` chỉ cho đơn chưa tính; đơn đã tính không đổi; lệnh `apply_pos_canceled` dọn đơn đang chờ).
- [ADR-0137 — Đơn POS đã tính mà sale sửa hoặc hủy trên POS được tính lại theo bản mới nhất](0137-recount-counted-pos-orders-changed-on-pos.md) — Accepted 04/12 (lệnh `apply_pos_updates`, tháng hiện tại, có Audit `pos_counted.recounted`; mặc định chỉ đơn đổi người, `--all` cần duyệt riêng).
- [ADR-0138 — Team chưa nối webhook Webcake nhận đơn Webcake từ POS](0138-pos-webcake-orders-for-teams-without-webhook.md) — Accepted 04/12 (ô "chỉ nhận đơn LadiPage" tắt cho Malaysia; lệnh `apply_pos_webcake`).
- [ADR-0139 — Page LadiPage/Webcake của nhân sự quyết người của đơn không có mã](0139-staff-landing-pages-decide-order-person.md) — Accepted 04/12, chưa hiện thực (màn "Page theo nhân sự" ở Cấu hình kết nối; mã Ads trước, page sau; mỗi page một người; chỉ đơn mới).
- [ADR-0148 — Người giữ page quyết cả đơn mang mã không ai giữ; phần nền trước, áp cả tháng 12](0148-page-holder-backend-and-unheld-codes.md) — Accepted 09/12 (bảng người giữ page, lệnh set_page_owner/apply_page_owners; thay "chỉ đơn mới" và "chỉ đơn không mã" của ADR-0139).
- [ADR-0149 — Đọc chi phí Shopee Ads và đơn Shopee qua app riêng của công ty, theo shop của từng nhân sự](0149-shopee-ads-and-orders-reader.md) — Accepted 10/12 (bộ đọc shopee-reader chỉ đọc, Team cấu hình thì Team nhận, shop → nhân sự, mở lại Team Sàn, bảng Shopee trong Báo cáo chi phí).
- [ADR-0150 — Tool tồn kho chạy ngoài CRM trước, sau nhập vào CRM](0150-stock-tool-outside-crm-first.md) — Accepted 11/12 (chỉ đọc POS, gộp nhiều Team, báo WhatsApp; chưa lên prod).
- [ADR-0151 — Hai ví sao và đổi quà bằng bill](0151-two-star-wallets-and-bill-redemption.md) — Accepted 15/12 (ví tặng 50 sao/tháng, tối đa 5 sao mỗi lần, 1 sao = 1.000đ; bỏ hạn mức sao Team; Kế toán thanh toán xác nhận chuyển tiền theo bill).
- [ADR-0152 — Tài liệu chép từ work.mrecom.vn, bỏ màn Giao việc & Tiến độ](0152-documents-from-work-mrecom-drop-task-screen.md) — Accepted 15/12 (docs_domain mới; Team thay phòng ban; JD Tuyển dụng giữ kho cũ).
- [ADR-0153 — Yêu cầu tuyển không cần JD](0153-hiring-request-without-jd.md) — Accepted 15/12 (không JD chỉ cần tên vị trí; tin không hạn vẫn công khai)
- [ADR-0154 — Chấm công bằng điện thoại và Duyệt chấm công](0154-phone-clock-in-from-work-mrecom.md) — Accepted 15/12 (chép work.mrecom; từ MRE003; giờ chấm vào bảng công, không đè Excel; HR/CEO duyệt, Leader xem Team; 16/12: khóa một lần mỗi máy, Lịch sử tháng + khung phạt chỉ xem, "Chỉ cần wifi" theo người; 16–17/12: phép 1 ngày/tháng, lịch đỏ/vàng, Bảng công lưới theo mẫu Sheet HR, HR sửa ô; 18/12: Xuất ảnh PNG tuần/tháng và Excel tháng, không nhập)
- [ADR-0155 — Thêm nhân sự có họ tên, ngày nhận việc, link CV, nguồn tuyển](0155-add-employee-name-join-date-cv-source.md) — Accepted 15/12 (chỉ bắt buộc mã + họ tên; chọn trạng thái; nguồn tuyển là danh mục)
- [ADR-0156 — Mục tiêu tuần và tháng của từng nhân sự ở Báo cáo chi phí](0156-person-sales-targets-week-month.md) — Accepted 16/12 (Leader đặt, tuần mặc định chia từ tháng).
- [ADR-0157 — Bảng Test xếp theo mã win rồi chi phí mỗi mã; bục xếp hạng; tên MRE Trello](0157-test-ranking-cost-tie-break-and-trello-name.md) — Accepted 16/12 (thay thứ tự hòa của ADR-0048).
- [ADR-0158 — Cột phải Bảng tin: 2 mã mới nhất, sinh nhật theo hồ sơ, 3 người nhiều sao](0158-feed-rail-newest-codes-top3-stars.md) — Accepted 16/12 (thay luật người mới của ADR-0131/0136).
- [ADR-0159 — Sao một ví một số dư: mở ví 100 sao, mỗi tháng +50; "Ngôi sao tháng"](0159-one-star-wallet-opening-and-monthly-stars.md) — Accepted 16/12 (thay hai ví của ADR-0151).
- [ADR-0160 — Bảng xếp hạng Ads hiện tiền theo mốc 100M; tab Doanh số − CPQC có số tạm tính](0160-ads-ranking-money-tiers-and-estimated-profit.md) — Accepted 16/12.
- [ADR-0161 — Trang Quản trị hệ thống và Ma trận phân quyền](0161-admin-panel-permission-matrix.md) — Accepted 16/12; chờ mockup trước khi lên prod.
- [ADR-0162 — Một form Nghỉ / Đến muộn / Về sớm](0162-late-arrival-request.md) — Accepted 17/12 (công tắc 3 loại, ngày + buổi hoặc số phút; đơn muộn/sớm không bao giờ là nghỉ, bảng công vẫn tính muộn/sớm). Bổ sung 18/12: Hủy đơn (người gửi tự hủy; người duyệt, HCNS theo dõi hủy có lý do).
- [ADR-0163 — Hồ sơ có liên hệ, ngân hàng, mã QR và xác nhận một lần](0163-profile-contact-bank-and-first-login-confirm.md) — Accepted 18/12 (SĐT, email, ngân hàng, số tài khoản, ảnh QR: HCNS/CEO và chính người đó; xác nhận hồ sơ một lần khi đăng nhập; Bảng công bắt ghi lý do khi sửa ngày).
- [ADR-0164 — Ngày nghỉ chung, Làm remote, không phép ở Lịch sử, phép cộng dồn](0164-company-days-remote-unpermitted-carry-leave.md) — Accepted 18/12 (HR khai ngày nghỉ chung 1 / 1,5 / 2 công hoặc trừ phép; Leader mở trước thì mới có nút Làm remote; Lịch sử có M/S KP và Nghỉ KP; phép cộng dồn từ 01/2027, về 0 đầu năm).
- [ADR-0165 — Điện thoại giữ đăng nhập tới khi đăng xuất](0165-phone-stays-signed-in.md) — Accepted 18/12 (phần máy tính thay bởi ADR-0187).
- [ADR-0166 — Nút Tạm dừng CRM](0166-pause-crm-switch.md) — Accepted 18/12 (mọi người trừ CEO và Admin không vào được CRM; việc chạy nền vẫn chạy).
- [ADR-0167 — Quy tắc tên camp của từng Team; thẻ vị trí ở Nhân sự](0167-campaign-name-rules.md) — Accepted 18/12 (Kế toán, Leader, CEO, Admin sửa; chỉ kiểm tên, không đổi cách tính chi phí).
- [ADR-0168 — Một người hai Team, Ads + Test và Nhật ký sự nghiệp](0168-second-team-ads-and-test-career-log.md) — Accepted 18/12 (Team thứ hai do HR/CEO đặt; chấm công, nghỉ, duyệt theo Team chính).
- [ADR-0169 — Tab Quỹ trong Đánh giá & Đổi thưởng](0169-reward-funds.md) — Accepted 19/12.
- [ADR-0170 — Báo cáo ngày, tuần, tháng và loại lịch Check-in](0170-work-reports.md) — Accepted 19/12 (danh sách việc tích được, lặp lại được; chia sẻ như Tài liệu; chưa chia sẻ thì Leader, HCNS, CEO cũng không thấy; Check-in bắt buộc lặp và mỗi lần kèm báo cáo của kỳ đó).
- [ADR-0172 — Báo cáo là việc phải gửi Leader, lấy việc từ Quản lý Task](0172-reports-owed-to-leader-from-task-board.md) — Accepted 19/12; thay phần báo cáo của ADR-0170.
- [ADR-0173 — To do trong Quản lý Task](0173-todo-view-in-task-board.md) — Accepted 19/12; việc nhỏ chỉ cần tích, Leader xem việc đã hoàn thành.
- [ADR-0174 — Báo cáo Ads / Báo cáo Test là báo cáo chính](0174-ads-and-test-daily-report.md) — Accepted 19/12; ảnh + chữ mỗi ngày, cả Team đọc; ngày / tuần / tháng thành Báo cáo khác, không bắt buộc.
- [ADR-0180 — Mã hình / PIN của máy; chấm wifi chỉ trên một điện thoại đã đăng ký](0180-screen-lock-key-and-one-phone-wifi-clock.md) — Accepted 22/12 (chưa lên web).
- [ADR-0175 — Leader đọc báo cáo của cả Team trong một danh sách chung](0175-one-report-list-for-leaders.md) — Accepted 19/12; chia Chưa gửi / Đã gửi / Nghỉ, gộp Ads, Test và vị trí khác; nhắc được cả báo cáo không bắt buộc.
- [ADR-0176 — Cộng chi phí và đơn Shopee vào bảng CPQC chính, tổng Team và xếp hạng](0176-shopee-in-cpqc-table.md) — Accepted 21/12; Shopee không có Sheet nên đơn Shopee luôn được cộng; không cộng ở khối GG.
- [ADR-0177 — Góp ý & Báo lỗi](0177-feedback-and-bug-reports.md) — Accepted 22/12; mọi nhân sự gửi và xem, duyệt và xử lý theo hai quyền riêng. Phần đóng/mở lại và bước Đã xong thay bởi [ADR-0190](0190-feedback-handler-cannot-close.md).
- [ADR-0190 — Góp ý: người xử lý không tự đóng, phải Bắt đầu làm rồi mới Đã xong](0190-feedback-handler-cannot-close.md) — Accepted 23/12/2026.
- [ADR-0191 — Số trên màn là bộ lọc, và "Team hôm nay" cho mọi nhân sự](0191-number-filters-and-team-today.md) — Accepted 24/12/2026.
- [ADR-0179 — Ảnh đại diện của nhân sự](0179-employee-avatar.md) — Accepted 22/12; cắt về 400 × 400, chặn ảnh tối hoặc một màu, HCNS gỡ ảnh sai quy định kèm lý do.
- [ADR-0178 — Chức danh Tech và quyền cấp riêng cho từng người](0178-personal-permission-grants-and-tech-title.md) — Accepted 22/12; bổ sung chức danh Tech cho Team EDU và bảng `people_domain_permissiongrant` (thay một phần ADR-0161).
- [ADR-0181: Màn hình khi mở app](0181-start-screen.md) — Accepted 22/12/2026.
- [ADR-0184 — Thông báo ERP hiện ngoài màn hình khoá điện thoại](0184-phone-push-notifications.md) — Accepted 23/12.
- [ADR-0182 — Team không có Leader thì Trưởng nhóm duyệt đơn](0182-captain-decides-when-team-has-no-leader.md)
- [ADR-0185: Task có các bước, tiến độ tự tính](0185-task-steps-and-progress.md)
- [ADR-0187 — Máy tính giữ đăng nhập 7 ngày](0187-computer-stays-signed-in-7-days.md) — Accepted 23/12 (tính từ lần dùng gần nhất; bỏ luật 8 giờ / idle 30 phút).
- [ADR-0188 — Cho một người tự đăng ký điện thoại chấm công](0188-register-phone-without-hr-for-one-person.md) — Accepted 23/12 (chỉ khi đang chấm bằng wifi; bật theo từng người).
- [ADR-0192 — Quản lý Task còn một bảng, bỏ To do; menu ERP mới](0192-one-task-board-no-todo.md) — Accepted 24/12 (thay màn To do của ADR-0173; Task gắn được tài liệu và link).
- [ADR-0194 — Tin nhắn trong ERP](0194-chat-in-erp.md) — Accepted 24/12/2026 (tin riêng và nhóm trong MRERP Core; chỉ thành viên đọc được).
- [ADR-0186 — Quỹ có sổ thu chi, số còn lại được âm, người giữ xem quỹ và vị trí Sếp duyệt](0186-fund-ledger.md) — Accepted 23/12/2026.
- [ADR-0171 — Tiền phạt đi muộn tự cộng vào Quỹ trà sữa](0171-late-fines-into-milk-tea-fund.md) — Accepted 19/12 (lần 1–2 không phạt, lần 3 là 80.000đ, mỗi lần sau gấp đôi tới lần 10; tự cộng ngày 1 tháng sau, chỉ vào Quỹ trà sữa; thêm sẵn Quỹ sinh nhật và Quỹ du lịch 0đ).
- [ADR-0140 — Chuyển backend ERP và CRM sang Node.js](0140-backend-nodejs.md) — Accepted 05/12 (Node 22 + TypeScript, Fastify, Drizzle, BullMQ; giữ nguyên API; lên prod từng đợt sau khi so khớp; tạm dừng tính năng mới).
- [ADR-0143 — Node.js chạy với dữ liệu bắt đầu lại](0143-node-fresh-data-start.md) — Accepted 07/12 (nguồn prod, giữ bảng; chép nhân sự, Team, cấu hình CRM; tải lại CRM tháng 12; còn lại bắt đầu trống; lên prod một lần).
- [ADR-0087 — Báo cáo chi phí chọn Thị trường rồi Team](0087-cost-report-by-market.md) — Accepted 18/11 (hướng giao diện, chưa hiện thực).
- [ADR-0086 — "Cần kiểm tra" chia theo lý do, có địa chỉ khách, một thanh làm việc cho Đơn hàng](0086-review-by-reason-and-address.md) — Accepted 18/11.
- [ADR-0092 — Khối Ads (Facebook / Google) trong Team trên CRM](0092-ads-units-in-team.md) — Accepted 18/11; cách xếp số thay bởi ADR-0094.
- [ADR-0094 — Khối Ads xếp theo Team → nền tảng → người chạy](0094-ads-units-by-platform.md) — Accepted 19/11 (khối GG chờ giai đoạn 2 Google Ads).
- [ADR-0097 — Tài khoản Facebook mới của nguồn Team tự vào quy tắc CPQC của tháng](0097-cpqc-rule-follows-new-accounts.md) — Accepted 19/11.
- [ADR-0098 — Đơn Webcake ghi theo mã Ads trong form, form trống mã thì tự loại; combo ghi tự do vẫn được đọc](0098-webcake-auto-attribution-and-free-combo.md) — Accepted 19/11.
- [ADR-0088 — Giữ một bản token trước và quay lại từ giao diện](0088-keep-previous-token-and-restore.md) — Accepted 18/11.
- [ADR-0085 — Tự động xử lý "Cần kiểm tra" của đơn Webcake](0085-auto-resolve-order-review.md) — Accepted 18/11.
- [ADR-0083 — Tài khoản quảng cáo không chạy chỉ được đọc một lần mỗi ngày](0083-idle-accounts-daily-read-only.md) — Accepted 17/11.
- [ADR-0084 — Tỷ giá chốt ngày 05 và cột thông báo target trên Tổng hợp MKT](0084-monthly-fx-day-five-and-target-notice.md) — Accepted 18/11.
- [ADR-0082 — Chỉ giữ dòng chi phí CPQC của bản đang được báo cáo dùng](0082-keep-only-published-cpqc-snapshot-rows.md) — Accepted 17/11.
- [ADR-0081 — Kết quả báo cáo dùng chung cho người đọc cả Team và giữ sẵn](0081-shared-team-report-cache.md) — Accepted 17/11.
- [ADR-0080 — Cấu hình kết nối theo Team: API Webcake và một nguồn CPQC](0080-leader-team-ad-accounts.md) — Proposed 14/11; chờ duyệt mockup `tmp/team-source-panel`, chưa code.

- [ADR-0079 — Phạm vi lịch sử CRM và hàng chờ theo ngày](0079-crm-history-window-review-days.md) — Accepted; phần hàng chờ theo ngày thay bởi ADR-0086.
- [ADR-0193 — Ô chọn kiểu shadcn (Radix Select)](0193-shadcn-style-select.md) — Accepted 24/12/2026 (thay dần theo đợt; đợt 1 ở component `Dropdown` và màn Góp ý).
- [ADR-0195 — Trang cá nhân (wall)](0195-personal-wall.md) — Accepted 24/12/2026 (bấm tên mở trang; bài viết lên trang không lên Bảng tin; chúc sinh nhật lên trang người đó; nút Nhắn tin).
- [ADR-0196 — Tin nhắn có cảm xúc, nhãn dán, chuyển tiếp và xóa ở phía mình](0196-chat-reactions-stickers-forward.md) — Accepted 24/12/2026 (menu trên từng tin; 6 cảm xúc, 24 nhãn dán có sẵn; chuyển tiếp tới tối đa 10 nơi; xóa chỉ ở phía mình).
- [ADR-0197 — Trang cá nhân có tab Lưu bút và Sao](0197-wall-tabs-notes-and-stars.md) — Accepted 24/12/2026 (bỏ dòng Vào công ty và Sinh nhật; tab Dòng thời gian / Lưu bút / Sao / Ảnh; tab Sao công khai người tặng và lời nhắn trong năm).
- [ADR-0198 — Bảng tin có nhắc tên, bình chọn, bình luận ảnh và nhãn dán, lưu bài, ai đã xem](0198-feed-interactions.md) — Accepted 24/12/2026 (@ trong bài và bình luận; HCNS/CEO xem ai chưa xem thông báo chính thức; khung bài gọn 680px, chữ dài gấp lại).
- [ADR-0199 — Cài đặt nhóm, nhắc tên và xem ảnh trong Tin nhắn](0199-chat-group-settings-mentions-photo-viewer.md) — Accepted 24/12/2026 (tên, ảnh, thành viên, màu, hình nền, kiểu chữ; xóa lịch sử phía mình, giải tán nhóm; @ có thông báo riêng; xem ảnh toàn màn hình).
- [ADR-0200 — Khung điện thoại mới cho ERP](0200-phone-frame.md) — Accepted 24/12/2026 (thanh dưới có Tin nhắn và thu gọn được; Thêm là danh sách theo nhóm; cuộc trò chuyện toàn màn hình; từ 768px menu ở bên trái).
- [ADR-0201 — Tin nhắn giống Messenger](0201-chat-like-messenger.md) — Accepted 24/12/2026 (ai cũng đổi tên, ảnh, màu nhóm và thêm người; chỉ quản lý mời ra; nút ba chấm Tắt báo / Ẩn / Xóa; biệt danh; ảnh, tệp, link đã gửi).
- [ADR-0205 — Loại yêu cầu mới, hạn mức và đường duyệt](0205-request-kinds-and-limits.md) — Accepted 24/12/2026 (đường duyệt theo loại và theo người tạo; đã chi / chưa chi; trình ký chọn một người duyệt).
- [ADR-0206 — Nối yêu cầu với quỹ, khoản đã chi và Đề nghị tạm ứng](0206-fund-deduction-reimburse-advance.md) — Accepted 24/12/2026.
- [ADR-0202 — Vai trò của quỹ, chỉ Sếp duyệt thay đổi quỹ, quỹ con không âm](0202-fund-roles-and-director-rights.md) — Accepted 24/12/2026 (thay một phần ADR-0169 và ADR-0186; số dư chỉ đổi bằng Chuyển hoặc Điều chỉnh có chứng từ).
- [ADR-0203 — Mỗi loại mua trừ đúng một quỹ, người giữ quỹ đó chi](0203-fund-per-request-kind.md) — Accepted 24/12/2026 (thay một phần ADR-0206; thiết bị vẫn do HCNS mua).
- [ADR-0204 — Quỹ thiếu tiền thì tự tạo Đề nghị tạm ứng](0204-auto-advance.md) — Accepted 24/12/2026 (gửi thẳng Sếp duyệt; đơn chờ chi chạy tiếp khi tiền về quỹ).
- [ADR-0207 — Yêu cầu mua có người nhận, Team thụ hưởng và VAT](0207-request-recipient-beneficiary-vat.md) — Accepted 25/12/2026 (bắt buộc ở 4 loại mua; chỉ nhập VND; không đổi đường duyệt, hạn mức, quỹ).
- [ADR-0208 — Bill lệch chờ Sếp duyệt, chặn dùng lại ảnh bill](0208-bill-mismatch-and-duplicate.md) — Accepted 25/12/2026 (thay một phần ADR-0205: luật số thực chi không vượt số duyệt).
- [ADR-0209 — Duyệt thay khi người duyệt nghỉ hoặc đơn chờ quá 24 giờ](0209-request-stand-in-approver.md) — Accepted 25/12/2026 (Sếp duyệt thay Leader, CEO thay Sếp duyệt; không áp cho tạm ứng).
- [ADR-0210 — Khoản chi định kỳ](0210-recurring-expenses.md) — Accepted 25/12/2026 (Nguyên liệu và Khoản khác; duyệt một lần, mỗi kỳ tự tạo yêu cầu ở bước chi).
- [ADR-0211 — Tổng chi và danh sách chi trong tuần](0211-spending-reports.md) — Accepted 25/12/2026 (chỉ đọc; Sếp duyệt, CEO, Kế toán BackOffice; Excel; báo sáng thứ Hai).
- [ADR-0212 — Ô chọn có tìm kiếm dùng chung (Combobox)](0212-searchable-combobox.md) — Accepted 25/12/2026 (ô chọn danh sách dài dùng `src/ui/combobox.tsx` trên `@base-ui/react`, gõ tại ô, tìm không dấu; bổ sung ADR-0193).
- [ADR-0213 — Tải lại trang ở nguyên màn và bộ lọc](0213-keep-screen-after-reload.md) — Accepted 25/12/2026 (F5 giữ màn, bộ lọc của Task và Báo cáo; mở mới vẫn vào màn hình khi mở app; thay một phần ADR-0181).
- [ADR-0214 — Hộp nhắc khi tạo đơn xin nghỉ và xin đi muộn](0214-leave-reminder.md) — Accepted 25/12/2026 (hỏi lúc bấm gửi, `Hủy` quay lại form, chỉ nhắc không chặn gửi; số ngày nghỉ và số buổi đi muộn lấy từ Bảng công tháng hiện tại, mốc 2 lần khớp ADR-0171).
- [ADR 20261225 — Tài khoản quản trị dùng được Tin nhắn](20261225-admin-dung-tin-nhan.md) — Accepted 25/12/2026.
- [ADR 20261225 — Admin sửa giờ vào/ra ở Bảng công](20261225-admin-sua-gio-cong.md) — Accepted 25/12/2026.
- [ADR 20261225 — Nhập Excel nhận bảng công của tháng đang chạy](20261225-nhap-excel-thang-dang-chay.md) — Accepted 25/12/2026.
- [ADR-0215 — Báo cáo Ads / Test chỉ người được chọn mới đọc](0215-report-only-named-recipients.md) — Accepted 25/12/2026 (Leader luôn nhận, người cùng Team hết tự xem; màn viết 3 bước, dải 7 ngày, "Đã xem").

Biên bản kiểm thử, bàn giao và tài liệu cũ đã xóa ngày 26/12/2026; xem lại ở commit `d49a2e8`.
