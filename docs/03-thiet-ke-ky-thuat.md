# 03 — Thiết kế kỹ thuật

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](architecture/hr-expansion-contract.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Tài liệu này mô tả kiến trúc bằng ngôn ngữ ngắn gọn. Mỗi chủ đề kỹ thuật có một tài liệu chuyên sâu chịu trách nhiệm chính và được dẫn bên dưới.

## Bức tranh tổng thể

```text
Nhân sự MRE
    │
    ▼
Identity Provider
    │
    ├──────────────┬──────────────────┐
    ▼              ▼                  ▼
MRERP Core       MRECRM          ASSETCONTROL
    │
    ▼
MREKANBAN tham chiếu Task trong giai đoạn chuyển tiếp

ASSETCONTROL ── API ──▶ MKTLogin (hệ thống bên ngoài)
```

**Đã chốt.** MRERP, CRM và ASSETCONTROL giữ data ownership riêng. Chạy cùng VPS không cho phép đọc database của nhau.

Sơ đồ chỉ thể hiện quan hệ logic. Nó không chốt nơi triển khai Identity Provider hoặc tương lai dài hạn của MREKANBAN.

## Kiến trúc ứng dụng

- **Đã chốt:** MRERP Core là modular monolith.
- **Đề xuất mục tiêu cần ADR:** MRECRM là modular monolith deploy độc lập trong cùng monorepo mới.
- **Đã chốt về hiện trạng:** ASSETCONTROL là Django monolith và giữ repo/deployment riêng.
- **Chưa quyết định:** kiến trúc dài hạn và việc retire/giữ MREKANBAN.

Chi tiết: [Kiến trúc kỹ thuật](architecture/technical-architecture.md).

**Đã chốt qua [ADR-0145](decisions/0145-calendar-and-taskboard-from-work-mrecom.md).** ERP Node có thêm hai domain:
- `calendar_domain` (`/api/v1/calendar/`);
- `taskboard_domain` (`/api/v1/taskboard/`).

Bảng của chúng nằm ở `apps/node-backend/schema/erp-work.sql`. File chỉ tải qua đường dẫn có kiểm quyền. Thông báo dùng `dashboard_domain`. erp-api chạy nhắc giờ mỗi 60 giây, có khóa advisory.

**Đã chốt qua [ADR-0146](decisions/0146-notes-from-work-mrecom.md).** Domain `notes_domain` (`/api/v1/notes/`), bảng ở `apps/node-backend/schema/erp-notes.sql`. Nội dung là HTML của trình soạn thảo Tiptap, server làm sạch khi lưu. Thông báo dùng `dashboard_domain` (`target_type` `note`, `note_folder`).

**Đã chốt qua [ADR-0170](decisions/0170-work-reports.md).** Domain `report_domain` (`/api/v1/reports/`), bảng ở `apps/node-backend/schema/erp-reports.sql`. Việc lặp nằm ở `report_domain_routine`, sống qua các báo cáo; danh sách gợi ý cho báo cáo mới tính khi đọc, không có việc chạy nền. Tệp nằm ở kho media chung (`reports/`) và chỉ tải được khi đọc được báo cáo. Loại lịch Check-in là `calendar_domain_eventtype.kind = 'checkin'` (`erp-calendar-checkin.sql`); trạng thái đã gửi tính khi đọc, không lưu.

**Đã chốt qua [ADR-0152](decisions/0152-documents-from-work-mrecom-drop-task-screen.md).** Domain `docs_domain` (`/api/v1/docs/`), bảng ở `apps/node-backend/schema/erp-docs.sql`. Phòng ban của work là Team. Thông báo `target_type` `doc`, `doc_folder`. `documents_domain` cũ chỉ còn phục vụ JD của Tuyển dụng; `task_domain` còn backend nhưng không còn màn.

## Dữ liệu

Mỗi miền có đúng một nguồn chuẩn. Product khác chỉ nhận UUID, snapshot hoặc aggregate tối thiểu theo quyền.

Chi tiết: [Data ownership](architecture/data-ownership.md).

## Identity và quyền

**Đề xuất mục tiêu.** Các product dùng OIDC/OAuth 2.0 với Identity Provider chuẩn. Provider cụ thể chưa được chọn.

**Đã chốt.** Product đích tự kiểm sáu lớp quyền tại server: account/employment, product, action, scope, object và field.

Task Phase 1 đã có [ma trận quyền chuyên biệt](architecture/task-authorization-matrix.md). Ma trận này không tự áp dụng sang CRM, HR, Rewards hoặc Admin Panel.

People/HR Phase 1 có [data/API contract](architecture/people-data-contract.md) và [ma trận quyền riêng](architecture/people-authorization-matrix.md). Stack, mock Identity, People policy, account tùy chọn, bundle CEO và cơ cấu phẳng theo Team đã được chấp nhận trong ADR-0003 đến ADR-0009. Identity Provider production vẫn **Chưa quyết định**.

Chi tiết: [Identity và phân quyền](architecture/identity-and-authorization.md).

## Liên kết product

Hệ sinh thái dùng đúng công cụ theo mục đích: deep link để điều hướng, REST khi cần phản hồi ngay, event/queue cho thông báo bất đồng bộ và snapshot/read model cho Dashboard.

**Đã chốt qua ADR-0014.** MKTLogin giữ chức năng vận hành thực tế của nó; ASSETCONTROL quản lý Resource/Grant/audit và liên kết resource qua API. MKT City không thuộc phạm vi. API authentication, mapping và failure contract chi tiết vẫn **Chưa quyết định**.

Chi tiết: [Tích hợp hệ sinh thái](architecture/ecosystem-integration.md).

## Triển khai

**Đề xuất mục tiêu.** MRERP và CRM có thể bắt đầu trên cùng VPS Platform nhưng là deployable và logical data owner riêng. CRM chỉ chuyển VPS khi monitoring/load test chứng minh cần thiết.

Chi tiết: [Deployment và vận hành](operations/deployment.md).

## Stack mục tiêu

**Đã chốt cho Phase 1 theo ADR-0003 và ADR-0011.** React/TypeScript/Vite cho frontend; Python 3.12, Django 5.2 và DRF cho backend; PostgreSQL 16; OpenAPI và Docker Compose. Celery/Redis đã được thêm cho recurring Task, deadline notification và retention; không dùng result backend. Reverse proxy và HTTPS production vẫn theo kế hoạch deployment.

**Cập nhật 05/12/2026 theo [ADR-0140](decisions/0140-backend-nodejs.md):** backend ERP và CRM chuyển dần sang Node.js 22 + TypeScript (Fastify, Drizzle, BullMQ) ở `apps/node-backend`, giữ nguyên API và CSDL. Trong lúc chuyển, Django vẫn giữ migration.

**Cập nhật 07/12/2026 theo [ADR-0143](decisions/0143-node-fresh-data-start.md):** Node lên prod một lần với CSDL mới cùng cấu trúc bảng; chỉ chép nhân sự, Team, cấu hình CRM; CRM tháng 12 tải lại từ nguồn; dữ liệu khác bắt đầu trống; CSDL cũ giữ để tra cứu.

Contract mới: [Dashboard–Feed–Task](architecture/dashboard-feed-task-contract.md).

**Đã chốt cục bộ qua ADR-0013.** Phase 3 thêm bốn module trong MRERP modular monolith: `preferences_domain`, `recruitment_domain`, `documents_domain` và `rewards_domain`. File vẫn qua protected download và local-media persistent volume; API không trả storage path. Chi tiết tại [contract Phase 3](architecture/phase-3-contract.md) và [ma trận quyền Phase 3](architecture/phase-3-authorization-matrix.md).

Chi tiết và giới hạn prototype: [Kiến trúc kỹ thuật](architecture/technical-architecture.md).

## Những điều chưa được chọn

Identity Provider, database/schema topology, service authentication, monitoring stack, break-glass và ngưỡng tách CRM đều **Chưa quyết định**.

Danh sách đầy đủ: [Open decisions](decisions/open-decisions.md).

Tiếp theo: [04 — Tiêu chí nghiệm thu](04-tieu-chi-nghiem-thu.md).

[ADR-0019](decisions/0019-attendance-excel-import.md) bổ sung nhập Excel trong leave_domain; [contract](architecture/leave-attendance-contract.md#7-contract-nhập-excel-theo-adr-0019) tách kết quả nguồn khỏi công dự kiến.

[ADR-0020](decisions/0020-stars-redemption-and-recognition.md) mở rộng rewards_domain với catalog, redemption và hạn mức Team; contract transaction/hold/refund tại [contract Phase 3](architecture/phase-3-contract.md).

## MRECRM local — 07/10/2026

Phạm vi mới theo [ADR-0029](decisions/0029-crm-local-orders-ads-cod.md): đơn hàng, chi phí/báo cáo và đối soát COD qua XLSX. Backend/database/quyền riêng, cầu nối phiên chỉ local. Đã hiện thực, chờ nghiệm thu nghiệp vụ; không nâng trạng thái production. Nguồn chuẩn: [yêu cầu](product/crm-requirements.md), [contract](architecture/crm-contract.md), [acceptance](testing/crm-acceptance.md), [vận hành](operations/crm-local.md).

## CRM Theo dõi bán hàng và hiệu suất — 08/10/2026

Đã hiện thực và kiểm chứng local theo [ADR-0031](decisions/0031-crm-sales-performance.md): hai tab Thống kê, tổng kết tháng do Leader xác nhận và mục tiêu/xếp hạng trong một Team. Ads xem tổng hợp Team, quyền chi tiết đồng nghiệp giữ nguyên. Chưa tự tính xả tồn/lợi nhuận hoặc liên kết KPI/thưởng. Nguồn chuẩn: [yêu cầu CRM](product/crm-requirements.md), [contract](architecture/crm-contract.md), [acceptance](testing/crm-acceptance.md), [hướng dẫn](operations/crm-local.md) và [bằng chứng QA](archive/testing/crm-performance-qa-20261008.md). Chờ Leader nghiệm thu nghiệp vụ.
