# 03 — Thiết kế kỹ thuật

## Hệ thống đang chạy

| Phần | Thư mục | Công nghệ |
|---|---|---|
| Giao diện ERP + CRM | `apps/mrerp/frontend` | React, TypeScript, Vite, Tailwind |
| Máy chủ ERP và CRM | `apps/node-backend/packages`, `services` | Node, TypeScript, Fastify |
| Việc nền | `apps/node-backend/services/workers` | BullMQ, Redis |
| Bộ đọc quảng cáo và sàn | `apps/node-backend/services/*-reader` | Chỉ đọc |
| Dữ liệu | `apps/node-backend/schema` | PostgreSQL 16, file SQL chạy tay |

Django ở `apps/*/backend` là bản cũ, không còn chạy (ADR-0140, ADR-0143). Lệnh và cách đưa lên web: [CLAUDE.md](../CLAUDE.md).

## Nguyên tắc kiến trúc

- **Đã chốt:** MRERP Core là modular monolith; module nói chuyện qua service contract, không sửa bảng của nhau.
- **Đã chốt:** mỗi miền một nguồn chuẩn; product khác chỉ nhận UUID, snapshot hoặc tổng hợp tối thiểu ([data ownership](architecture/data-ownership.md)).
- **Đã chốt:** ERP và CRM có database riêng. Không chia microservice theo menu.
- **Đã chốt:** đủ đơn giản để một developer cùng AI vận hành; lỗi tích hợp không làm hỏng nghiệp vụ lõi.
- **Đã chốt:** đăng nhập chung cho ERP và CRM do ERP cấp; phiên 8 giờ, không hoạt động 30 phút thì hết, không xác minh được thì chặn (ADR-0069). Identity Provider ngoài **Chưa quyết định**.
- File chỉ tải qua API có kiểm quyền; API không trả đường dẫn lưu trữ.
- Route guard và ẩn menu chỉ phục vụ trải nghiệm, không phải quyền.
- Bảng CRM phân trang, lọc, sắp xếp ở máy chủ.

## Liên kết product

Deep link để điều hướng, REST khi cần phản hồi ngay, event hoặc queue cho việc bất đồng bộ, snapshot cho Dashboard: [tích hợp hệ sinh thái](architecture/ecosystem-integration.md).

## Chưa chọn

Identity Provider ngoài, xác thực giữa các dịch vụ, công cụ giám sát, break-glass, ngưỡng tách CRM sang máy riêng: [open-decisions](decisions/open-decisions.md).

Tiếp theo: [04 — Tiêu chí nghiệm thu](04-tieu-chi-nghiem-thu.md).
