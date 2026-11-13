# ADR-0029: MRECRM local — đơn hàng, quảng cáo và COD

- Status: `Accepted`
- Date: `2026-10-07`
- Deciders: Người sở hữu sản phẩm
- Approval: Yêu cầu trực tiếp “PLEASE IMPLEMENT THIS PLAN” cho MRECRM ngày 07/10/2026.

## Quyết định

CRM triển khai modular monolith Django/DRF riêng trong monorepo, PostgreSQL database/credential, media và queue riêng. Frontend tiếp tục `/crm` với khung riêng. Không đọc database MRERP; Employee/Team và quyền CRM được xác minh qua API MRERP cho mỗi request.

Đợt đầu tổng hợp dữ liệu bằng ba mẫu XLSX: đơn hàng, chi phí quảng cáo, đối soát COD. Không điều khiển POS/kho, không connector, kế toán tổng hợp/thuế/thanh toán. Báo cáo Team/ngày không phải attribution chiến dịch. File nguồn giữ 90 ngày; bản ghi và audit không xóa theo file.

Quyền CRM cấp riêng bởi CEO: CEO/company, Leader/Team lãnh đạo, Kế toán/company và Ads/own trong Team hiện hành. HR không tự có CRM. Ads không nhận tên/điện thoại/địa chỉ khách; không tải nguồn hoặc sửa chi phí. Người có quyền quản trị People chỉ quản trị quyền CRM khi có rank CEO và account/employment hợp lệ.

## Cầu nối local

CRM gọi endpoint context MRERP cố định, chuyển cookie phiên và CSRF qua mạng Docker nội bộ; không lưu/log cookie, không tự cấp phiên. GET xác minh đọc; POST chỉ xác minh context/CSRF, không thay dữ liệu. MRERP trả actor, role CRM và danh sách Employee/Team tối thiểu theo scope. Không theo redirect. Lỗi hoặc timeout phải fail-closed. Chỉ bật development/test; production từ chối khởi động với cầu nối này.

Đây là giải quyết cục bộ OD-06/09/11 cho pilot local. IdP/SSO, service authentication/topology production, SLA và VPS tiếp tục mở.

## Nguồn chịu trách nhiệm

- [Yêu cầu và quyền](../product/crm-requirements.md).
- [Contract](../architecture/crm-contract.md).
- [Nghiệm thu](../testing/crm-acceptance.md).

## Triển khai và rollback

Backup ERP trước migration quyền, không seed/reset dữ liệu hiện có. Tạo CRM rỗng riêng; dữ liệu giả chỉ QA. Rollback app giữ schema bổ sung và dữ liệu, không reverse migration xóa nghiệp vụ. Backup/restore CRM gồm DB và media cùng mốc; ERP vẫn dùng được khi CRM ngừng.
