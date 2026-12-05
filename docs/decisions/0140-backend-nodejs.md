# ADR-0140: Chuyển backend ERP và CRM sang Node.js

- Status: `Accepted`
- Date: `2026-12-05`
- Deciders: Người dùng, 05/12/2026.
  - Người dùng hỏi ưu nhược điểm, rồi chọn "Từng phần" và "Cả ERP và CRM".
  - Người dùng chốt "Tạm dừng sửa" trong lúc đổi và "Đồng ý chạy song song" (nhiều agent).
  - Người dùng duyệt kế hoạch "đổi thật".
- Related source of truth: [Thiết kế kỹ thuật](../03-thiet-ke-ky-thuat.md), [CRM contract](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0003](0003-phase-1-application-stack.md) và [ADR-0011](0011-dashboard-feed-task-operational-baseline.md) (Python 3.12, Django, DRF, Celery cho backend).
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 05/12/2026.

## Context

- Backend hiện có hai deployable Python/Django, ERP (`apps/mrerp/backend`) và CRM (`apps/mrecrm/backend`), cùng các worker Celery và hai bộ đọc `apps/facebook-reader`, `apps/google-ads-reader`. Frontend đã là React + TypeScript.
- Người dùng muốn một ngôn ngữ cho cả hệ thống.
- Số CRM (CPQC, doanh số, 90% hiển thị) có rất nhiều quy tắc đã chốt qua ADR. Viết lại mà không so thì dễ lệch số.

## Decision

- **Stack backend mới:** Node.js 22 + TypeScript, Fastify, Drizzle ORM trên đúng hai CSDL PostgreSQL hiện có, BullMQ trên Redis hiện có thay Celery, Vitest. Mã nằm ở `apps/node-backend` (npm workspaces).
- **Hành vi giữ nguyên.** Đường dẫn API, JSON, mã lỗi, phân quyền, Audit và khóa cache báo cáo y như Django; `openapi.yaml` của từng product là hợp đồng. Frontend không phải sửa.
- **Nguồn để chuyển là code đang chạy trên prod**, lấy từ image đang chạy, không phải thư mục làm việc (thư mục này có thể chứa thay đổi chưa deploy).
- **Đăng nhập:**
  - ERP đọc phiên Django có sẵn (cookie `sessionid`, bảng `django_session`), kiểm mật khẩu kiểu `pbkdf2_sha256` của Django và CSRF `csrftoken`. Người đang đăng nhập không bị đá ra.
  - CRM giữ cách lấy context từ ERP như `MRERPSessionBridge`.
  - Endpoint nhạy cảm vẫn fail-closed ở server.
- **Migration:** Django giữ migration và schema cho tới khi gỡ hẳn. Node không tự đổi bảng. Sau khi gỡ Django mới tạo baseline Drizzle từ schema prod.
- **Lên prod từng đợt:** ERP → bộ đọc Facebook/Google → CRM API và báo cáo → worker CRM.
  - Mỗi đợt chuyển route ở Caddy, giữ bản Python để quay lại.
  - Worker: tắt bản Python trước rồi mới bật bản Node, để không job nào chạy hai lần.
  - Mỗi đợt cần người dùng duyệt "Đưa lên VPS".
- **Điều kiện trước mỗi đợt:**
  - so API Django ↔ Node trên bản sao CSDL ở dev: 0 khác biệt;
  - CPQC và doanh số tháng 11–12/2026 theo Team, người, ngày: trùng tuyệt đối;
  - test chuyển từ Django sang Vitest đều qua.
- **Trong lúc chuyển:** tạm dừng tính năng mới. Lỗi gấp sửa ở cả hai bản.
- Bộ đọc Facebook vẫn chỉ đọc. Không thêm, sửa hay xóa gì trên BM.

## Consequences

- Một ngôn ngữ, TypeScript, cho frontend và backend; có thể dùng chung kiểu dữ liệu theo `openapi.yaml`.
- Trong 1–2 tuần, yêu cầu tính năng mới phải chờ.
- Có một thời gian hai bản cùng tồn tại. Phải nhớ đường dẫn nào đang ở Node: ghi ở `apps/node-backend/README.md`.
- Rollback mỗi đợt: trả route Caddy và bật lại container Python. Dữ liệu dùng chung, nên không cần chuyển dữ liệu khi quay lại.
- Gỡ Django sau khoảng 1 tuần chạy ổn. Khi đó cập nhật tài liệu vận hành.
