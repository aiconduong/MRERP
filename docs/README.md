# Tra tài liệu MRERP

Tìm dòng của phần đang sửa và chỉ đọc các file ở dòng đó. File đánh dấu (lớn) thì tìm theo mục, không đọc cả file.

## Theo phần đang sửa

| Phần | Yêu cầu | Contract và quyền | Nghiệm thu |
|---|---|---|---|
| Nhân sự, tài khoản | [business-requirements](product/business-requirements.md) | [dữ liệu](architecture/people-data-contract.md), [quyền](architecture/people-authorization-matrix.md) | [people](testing/phase-1-people-acceptance.md), [vòng đời tài khoản](testing/people-account-lifecycle-acceptance.md) |
| Công việc, Bảng tin, Tổng quan | [dashboard-feed-task](product/dashboard-feed-task-requirements.md) | [contract](architecture/dashboard-feed-task-contract.md), [quyền Task](architecture/task-authorization-matrix.md) | [dashboard](testing/dashboard-feed-task-acceptance.md), [task](testing/phase-1-task-acceptance.md) |
| Nghỉ phép, chấm công | [leave-attendance](product/leave-attendance-requirements.md) | [contract](architecture/leave-attendance-contract.md) | [acceptance](testing/leave-attendance-acceptance.md) |
| Yêu cầu (phê duyệt) | [approval](product/approval-requirements.md) | [contract](architecture/approval-contract.md) | [acceptance](testing/approval-acceptance.md) |
| Tuyển dụng, KPI | [hr-expansion](product/hr-expansion-requirements.md) | [contract](architecture/hr-expansion-contract.md) | [acceptance](testing/hr-expansion-acceptance.md) |
| Tài liệu, Sao và thưởng | [phase-3](product/phase-3-requirements.md) | [contract](architecture/phase-3-contract.md), [quyền](architecture/phase-3-authorization-matrix.md) | [acceptance](testing/phase-3-acceptance.md) |
| CRM | [crm-requirements](product/crm-requirements.md) (lớn) | [contract](architecture/crm-contract.md) (lớn), [quyền](architecture/crm-authorization-matrix.md) | [acceptance](testing/crm-acceptance.md) |
| Campaign Facebook, bộ đọc | [crm-requirements](product/crm-requirements.md) (lớn) | [campaign](architecture/facebook-campaigns-contract.md), [reader](architecture/facebook-reader-contract.md), [Shopee reader](architecture/shopee-reader-contract.md) | [acceptance](testing/crm-acceptance.md) |
| Phần khác (tin nhắn, ghi chú, lịch, bảng lương…) | tìm trong [decisions](decisions/README.md) | tìm trong `decisions` | [04](04-tieu-chi-nghiem-thu.md) |

## Theo loại việc

| Việc | Đọc |
|---|---|
| Đổi quyền, đăng nhập | [identity-and-authorization](architecture/identity-and-authorization.md) |
| Đổi dữ liệu giữa các product | [data-ownership](architecture/data-ownership.md), [ecosystem-integration](architecture/ecosystem-integration.md) |
| Đổi kiến trúc, thêm dịch vụ | [technical-architecture](architecture/technical-architecture.md) |
| Đổi giao diện | [DESIGN.md](../DESIGN.md) |
| Xét xong hay chưa (Definition of Done) | [04 — tiêu chí nghiệm thu](04-tieu-chi-nghiem-thu.md), [test-strategy](testing/test-strategy.md) |
| Nhận story mới | [definition-of-ready](testing/definition-of-ready.md), [backlog](product/backlog.md) |
| Đưa lên máy chủ | [lên dev](guides/len-dev.md), [lên web](guides/len-prod.md), [cấu hình và secret](operations/configuration-and-secrets.md) |
| Gặp điểm chưa chốt | [open-decisions](decisions/open-decisions.md) (lớn) |
| Thuật ngữ | [glossary](glossary.md) |

## Người đọc tổng quan

Dành cho chủ sản phẩm, agent không cần đọc trước mỗi việc: [01](01-tong-quan-san-pham.md), [02](02-yeu-cau-san-pham.md), [03](03-thiet-ke-ky-thuat.md), [04](04-tieu-chi-nghiem-thu.md), [05](05-huong-dan-va-van-hanh.md), [06](06-ke-hoach-trien-khai.md).

## Viết tài liệu

- Mỗi chủ đề một file chịu trách nhiệm chính; file khác dẫn link, không chép lại.
- Quyết định: một file mới trong `decisions/` theo mẫu, rồi cập nhật contract hoặc yêu cầu liên quan.
- Ghi đúng nhãn **Đã chốt**, **Đề xuất mục tiêu**, **Chưa quyết định** ([AGENTS.md](../AGENTS.md) mục 3).
- Biên bản QA, số đo, bàn giao của một lần: không thêm vào đây; ghi trong pull request, hoặc để `docs/archive/`.
