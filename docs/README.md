# Bộ source of truth MRERP

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](product/hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Thư mục này chuyển context bàn giao MRERP thành các tài liệu có phạm vi rõ ràng. Mỗi khẳng định quan trọng phải giữ một trong ba nhãn: **Đã chốt**, **Đề xuất mục tiêu** hoặc **Chưa quyết định**.

## Đường đọc chính

Người sở hữu sản phẩm đọc tuần tự sáu tài liệu sau trước khi đi vào chi tiết:

1. [01 — Tổng quan sản phẩm](01-tong-quan-san-pham.md).
2. [02 — Yêu cầu sản phẩm](02-yeu-cau-san-pham.md).
3. [03 — Thiết kế kỹ thuật](03-thiet-ke-ky-thuat.md).
4. [04 — Tiêu chí nghiệm thu](04-tieu-chi-nghiem-thu.md).
5. [05 — Hướng dẫn và vận hành](05-huong-dan-va-van-hanh.md).
6. [06 — Kế hoạch triển khai](06-ke-hoach-trien-khai.md).

Các file `01–06` là bản dẫn đường ngắn gọn. Chúng không sao chép đầy đủ policy/contract; mỗi chủ đề dẫn tới một source of truth chuyên sâu chịu trách nhiệm chính.

## Vai trò của từng loại tài liệu

- `01–06`: đường đọc tuần tự, tóm tắt và điều hướng; không sở hữu contract/policy chi tiết trừ khi bảng dưới ghi rõ.
- `product/`, `architecture/`, `operations/`, `testing/`: source of truth chuyên sâu theo miền.
- `decisions/open-decisions.md`: danh mục duy nhất của các câu hỏi chưa chốt.
- ADR: hồ sơ một quyết định; khi được chấp nhận phải cập nhật source of truth chuyên sâu.
- [glossary.md](glossary.md): định nghĩa thuật ngữ, không tạo quyết định sản phẩm mới.

## Source of truth theo miền

| Miền | Source of truth |
|---|---|
| Mục tiêu, product boundary và đối tượng sử dụng | [product/product-overview.md](product/product-overview.md) |
| Yêu cầu nghiệp vụ và ranh giới module | [product/business-requirements.md](product/business-requirements.md), [Leave/Attendance hiện tại](product/leave-attendance-requirements.md), [Tổng quan–Bảng tin–Công việc](product/dashboard-feed-task-requirements.md), [Phase 3](product/phase-3-requirements.md) |
| Epic, backlog status và story chi tiết | [product/backlog.md](product/backlog.md), [People stories](product/stories/phase-1-people-foundation.md) và [Task stories](product/stories/phase-1-task-vertical-slice.md) |
| Kiến trúc, stack và cấu trúc monorepo | [architecture/technical-architecture.md](architecture/technical-architecture.md) |
| Nguồn dữ liệu chuẩn và quy tắc đồng bộ | [architecture/data-ownership.md](architecture/data-ownership.md) |
| Identity, SSO và authorization | [architecture/identity-and-authorization.md](architecture/identity-and-authorization.md) |
| Ma trận authorization chuyên biệt của Task Phase 1 | [architecture/task-authorization-matrix.md](architecture/task-authorization-matrix.md) |
| Data/API/worker/file contract Dashboard, Feed và Task | [architecture/dashboard-feed-task-contract.md](architecture/dashboard-feed-task-contract.md) |
| Field, data model và API contract People Phase 1 | [architecture/people-data-contract.md](architecture/people-data-contract.md) |
| Ma trận authorization chuyên biệt của People Phase 1 | [architecture/people-authorization-matrix.md](architecture/people-authorization-matrix.md) |
| Data/API/authorization contract Leave/Attendance hiện tại | [architecture/leave-attendance-contract.md](architecture/leave-attendance-contract.md) |
| Data/API/worker/file contract Phase 3 | [architecture/phase-3-contract.md](architecture/phase-3-contract.md) |
| Ma trận authorization Recruitment, Documents và Rewards | [architecture/phase-3-authorization-matrix.md](architecture/phase-3-authorization-matrix.md) |
| API, event, snapshot và tích hợp product | [architecture/ecosystem-integration.md](architecture/ecosystem-integration.md); phụ lục **Proposed**: [bản vẽ/kiến trúc MKTLogin trên máy công ty](architecture/mktlogin-company-device-proposal.md) |
| VPS, database, worker, backup và quan sát | [operations/deployment.md](operations/deployment.md) |
| Cấu hình và secret ở mức repository | [operations/configuration-and-secrets.md](operations/configuration-and-secrets.md) |
| Điều kiện đạt/không đạt cấp sản phẩm và phase | [04-tieu-chi-nghiem-thu.md](04-tieu-chi-nghiem-thu.md) |
| Chiến lược kiểm thử kỹ thuật | [testing/test-strategy.md](testing/test-strategy.md) |
| Cổng đầu vào story | [testing/definition-of-ready.md](testing/definition-of-ready.md) |
| Acceptance scenarios của Task Phase 1 | [testing/phase-1-task-acceptance.md](testing/phase-1-task-acceptance.md) |
| Acceptance tích hợp Dashboard, Feed và Task | [testing/dashboard-feed-task-acceptance.md](testing/dashboard-feed-task-acceptance.md) |
| Acceptance scenarios và readiness của People Phase 1 | [testing/phase-1-people-acceptance.md](testing/phase-1-people-acceptance.md), [testing/phase-1-people-readiness.md](testing/phase-1-people-readiness.md) và [People account/lifecycle](testing/people-account-lifecycle-acceptance.md) |
| Acceptance scenarios Leave/Attendance hiện tại | [testing/leave-attendance-acceptance.md](testing/leave-attendance-acceptance.md) |
| Acceptance scenarios Phase 3 | [testing/phase-3-acceptance.md](testing/phase-3-acceptance.md) |
| Phase và thứ tự triển khai | [product/roadmap.md](product/roadmap.md) |
| Danh sách quyết định chưa chốt | [decisions/open-decisions.md](decisions/open-decisions.md) |
| Quyết định kiến trúc đã được xem xét | [decisions/](decisions/README.md) |

Mỗi chủ đề chỉ có một tài liệu chịu trách nhiệm chính trong bảng này. Tài liệu khác chỉ tóm tắt và phải dẫn link về nguồn chính thay vì sao chép chi tiết dài.

## Ý nghĩa trạng thái

- **Đã chốt**: yêu cầu hoặc ràng buộc đã xác nhận.
- **Đề xuất mục tiêu**: hướng thiết kế để bắt đầu; cần ADR trước khi hiện thực các lựa chọn kiến trúc quan trọng.
- **Chưa quyết định**: AI và developer không được tự lựa chọn.

## Quan hệ với tài liệu bàn giao

Bộ tài liệu này là bản phân rã có cấu trúc từ `CONTEXT.md` trong gói bàn giao ngày 27/08/2026. Prototype bàn giao chỉ là nguồn tham khảo UI; prototype Claude chỉ là nguồn tham khảo về ý tưởng fail-closed, configuration, contract và fallback. [Visual prototype mới trong repository](../prototype/README.md) là bề mặt để duyệt trải nghiệm và phát triển frontend-first theo từng vertical slice. Không prototype nào là source of truth production.

## Cập nhật tài liệu

Khi một mục **Chưa quyết định** được người dùng chốt:

1. Tạo ADR từ template.
2. Ghi trạng thái ADR là `Proposed` trong thời gian xem xét.
3. Chỉ chuyển thành `Accepted` khi có xác nhận của người có thẩm quyền.
4. Cập nhật source of truth liên quan và mục open decision.
5. Không để ADR và source of truth mâu thuẫn âm thầm.

## Kiểm tra chất lượng tài liệu

Trước khi commit thay đổi tài liệu:

- Đọc theo đường `01–06` để phát hiện câu chuyện bị đứt đoạn.
- Kiểm tra toàn bộ relative link.
- Kiểm tra mọi quyết định quan trọng có nhãn trạng thái.
- Kiểm tra open decision mới đã vào đúng danh mục.
- Kiểm tra không có hai tài liệu cùng tự nhận sở hữu một policy/contract.
- Kiểm tra prototype không bị dùng làm bằng chứng production.
- Chạy `python scripts/check_docs.py` và `git diff --check`.

## Yêu cầu chính thức 19/11/2026

- [Yêu cầu Approval](product/approval-requirements.md): source of truth nghiệp vụ (form theo loại, luồng 4 bước, hạn và nhắc, Lưu trữ).
- [Contract và quyền](architecture/approval-contract.md): dữ liệu, API và ma trận quyền.
- [Nghiệm thu](testing/approval-acceptance.md): test tự động và các bước nghiệm thu thủ công.

## HR mở rộng 01/10/2026

- [Yêu cầu Tuyển dụng/KPI](product/hr-expansion-requirements.md): source of truth nghiệp vụ.
- [Contract và quyền](architecture/hr-expansion-contract.md): dữ liệu/API/phân quyền.
- [Nghiệm thu](testing/hr-expansion-acceptance.md): acceptance hai luồng.


## Bằng chứng kiểm thử gần nhất

[Báo cáo MRERP QA 07/10/2026](testing/mrerp-qa-20261007.md): kết quả backend/E2E, sửa lỗi kỹ thuật, tải local, phục hồi và restore trên dữ liệu giả. Báo cáo không thay tiêu chí hoặc trạng thái nghiệm thu sản phẩm.

## CRM nghiệp vụ local 07/10/2026

- [Yêu cầu và quyền CRM](product/crm-requirements.md).
- [Contract CRM](architecture/crm-contract.md).
- [Nghiệm thu CRM](testing/crm-acceptance.md).

Hướng dẫn MRECRM local: [vận hành và sử dụng](operations/crm-local.md); [báo cáo QA](testing/mrecrm-qa-20261007.md).

Quyền CRM local: [ma trận authorization](architecture/crm-authorization-matrix.md).

Mở rộng hai tab Theo dõi bán hàng và Xếp hạng & hiệu suất theo [ADR-0031](decisions/0031-crm-sales-performance.md); cùng các nguồn yêu cầu/contract/acceptance CRM, chờ nghiệm thu riêng.

## Khảo sát quảng cáo ngoài Facebook 18/11/2026

[Ghi chú khảo sát API Google Ads, TikTok Ads và Shopee Ads](architecture/ads-platforms-api-research.md), trạng thái **Chưa quyết định** theo [OD-29](decisions/open-decisions.md). Không phải contract.

## Identity pilot local

[Contract](architecture/identity-pilot-contract.md), [vận hành](operations/identity-pilot.md), [acceptance](testing/identity-pilot-acceptance.md), [ADR-0030](decisions/0030-keycloak-local-pilot.md).

- [CRM Theo dõi bán hàng và hiệu suất — QA 08/10/2026](testing/crm-performance-qa-20261008.md): bằng chứng kỹ thuật local; nghiệm thu nghiệp vụ giữ riêng.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](architecture/facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## CPQC campaign và tổng kỳ — ADR-0036

[ADR-0036](decisions/0036-campaign-cpqc-report.md) bổ sung nguồn Facebook + Sheet và thay quy tắc ẩn tổng khi thiếu ngày bằng tổng theo dữ liệu hiện có, coverage riêng từng chỉ số. [Vận hành](operations/campaign-cpqc.md).

Đồng bộ Ads/Test sau công bố CRM: [ADR-0049](decisions/0049-ranking-publication-sync.md), [vận hành local](operations/ranking-sync-local.md), [kiểm chứng 23/10/2026](testing/ranking-sync-qa-20261023.md).

CPQC chọn lọc theo năm mốc, panel gọn và đối chiếu snapshot: [ADR-0061](decisions/0061-selective-cpqc-five-slots.md).

QA lịch chọn lọc: [kiểm chứng local 03/11/2026](testing/selective-cpqc-qa-20261103.md).

## Webcake pull pilot local

[ADR-0065](decisions/0065-webcake-pull-pilot.md) mở đồng bộ đọc lịch sử/đơn mới vào staging riêng; [vận hành](operations/webcake-test.md), [contract](architecture/crm-contract.md), [yêu cầu](product/crm-requirements.md) và [nghiệm thu](testing/crm-acceptance.md).

- [ADR-0067 — CPQC theo người/ngày](decisions/0067-employee-day-cpqc-refresh.md): endpoint lấy lại, coverage riêng nhân sự, công bố và phục hồi local.

Webcake page động theo [ADR-0068](decisions/0068-webcake-employee-connections.md): [contract](architecture/crm-contract.md), [quyền](architecture/crm-authorization-matrix.md), [vận hành](operations/webcake-test.md), [QA và giới hạn nghiệm thu](testing/webcake-dynamic-pages-qa-20261105.md).

Màn hình quản lý page theo nhân sự và dùng lại API: [QA local 10/11](testing/webcake-management-qa-20261110.md).

## Chuẩn bị VPS và quyền CRM 09/11/2026

[ADR-0069](decisions/0069-native-identity-vps-crm-access.md) chốt Identity native và read scope CRM; [bàn giao/readiness](operations/vps-production-readiness.md) ghi phần đã làm và phần chưa nghiệm thu.

[QA cập nhật CRM và 100 phiên đa Team — 09/11/2026](testing/crm-scale80-20261109.md): mốc cập nhật, 50 Ads, 80 Reload, đối chiếu tiền và các điểm hiệu năng/đường đọc snapshot còn chưa đạt.

[Sửa publication, overlay và hiệu năng CRM — kiểm thử lại 100 phiên](testing/crm-scale80-fixes-20261109.md).

[Tối ưu tiếp và lượt tải đủ 30 phút — kết quả, phần chưa đạt](testing/crm-report-optimization-20261109.md).
[Cache theo ngày — tải đủ 30 phút và phần chưa đạt 10/11](testing/crm-daily-cache-20261110.md).

[ADR-0072 — Facebook chạy duy nhất trên VPS](decisions/0072-facebook-sync-vps-single-owner.md): [vận hành và rollback](operations/facebook-vps.md).

[Kiểm chứng chuyển đồng bộ Facebook bằng dữ liệu thật](testing/facebook-vps-20261110.md).

[Giảm truy vấn nền khi Facebook đồng bộ — số đo VPS, thời gian hoàn thành và giới hạn](testing/facebook-performance-20261110.md).

Mapping sản phẩm Webcake/campaign: [ADR-0073](decisions/0073-product-reporting-references.md), [vận hành và khoảng trống](operations/product-mapping.md), [QA](testing/product-mapping-20261110.md).

Tổng hợp sản phẩm và tab Ads: [đối chiếu, quyền và triển khai VPS](testing/product-summary-20261110.md).

Bổ sung cấu hình và bằng chứng API từng page Webcake: [QA 10/11](testing/webcake-api-evidence-qa-20261110.md).

Kết nối Webcake theo Team và phân bổ page: [QA 10/11](testing/webcake-teams-qa-20261110.md).

- [QA lịch sử Webcake theo Team — 10/11/2026](testing/webcake-history-qa-20261110.md).

- Tối ưu kiểm quyền/metadata CPQC: [ADR-0077](decisions/0077-bounded-cpqc-group-read.md), [contract reader](architecture/facebook-reader-contract.md), [đo dữ liệu thật](testing/cpqc-group-read-20261113.md).

- Đề xuất giảm request/chờ CPQC: [ADR-0078](decisions/0078-cpqc-request-budget.md) (Option B Accepted), [số đo pacing VPS](testing/cpqc-pacing-measure-20261113.md).
