# Quảng cáo: bảng chi phí sản phẩm — 10/11/2026

Trạng thái: **Đã triển khai frontend trên VPS thử / Chờ nghiệm thu nghiệp vụ**.
Theo [yêu cầu CRM](../../product/crm-requirements.md) và [contract CRM](../../architecture/crm-contract.md).

## Phạm vi

Mục Quảng cáo ở menu trái thay ba tab con cũ bằng CRMAdvertisingWorkspace, dùng lại
CRMProductCosts và API product_day hiện có. Không sửa CRMReports/CRMReportsWorkspace,
component bảng chi phí hoặc mockup product-report của luồng Sản phẩm mới. Đã thông báo
phân chia route/API cho hai chat đang làm Sản phẩm mới và Kết nối Webcake theo quyền
phối hợp người dùng cấp. Source chung giữ thay đổi Webcake của chat khác.

## Kiểm thử

- Build TypeScript/Vite đạt; cảnh báo bundle lớn hơn 500 KB còn tồn tại.
- Oxlint trên ba file thay đổi đạt exit 0; còn cảnh báo set-state-in-effect.
- `e2e/crm-advertising-workspace.spec.ts`: 5/5 trên source (4186), 5/5 trên image
  production cô lập (4187), 5/5 với bundle phục vụ trực tiếp từ domain VPS.
- Bộ kiểm thử giả lập toàn bộ API bằng dữ liệu QA: tổng 5.527,5; 55 dòng; phân trang
  không đổi tổng; chọn sản phẩm; lọc tài khoản; đổi Team/Back; không gọi AdCost/import;
  chặn chưa chọn Team; publication cập nhật; request đồng bộ đúng kỳ; viewer không có
  nút ghi; lỗi quyền không hiện bảng; Reports giữ lựa chọn Sản phẩm.
- Đã xem ảnh desktop 1280 và mobile 390, bảng cuộn trong vùng riêng, trang không tràn ngang.
- Docs checker 273 tài liệu và git diff --check đạt trước đóng gói; kiểm tra lại sau ghi báo cáo này.

Kiểm thử domain dùng API giả lập, không phải đối chiếu tiền production hoặc gọi Meta thật.
API, database, worker, reader, lịch đồng bộ và số liệu không được sửa trong đợt này.

## Bản triển khai

Domain: https://crm.hdglab1131.online/crm/ads

Image mới: `mrerp-frontend:advertising-20261110`; image trước: `mrerp-frontend:vps-report-fix-20261110`.
Bundle: `index-CV_PqlEl.js` / `index-fAILsupn.css`.
Image build từ source baseline `mrerp-webcake-frontend-base:20261110` và runtime trước,
chỉ overlay CRMApp, CRMAdvertisingWorkspace và crm-advertising.css. Bản VPS chưa mang
menu Webcake mới vì backend tương ứng đang do chat khác triển khai. Không lấy toàn bộ
worktree đang sửa để deploy. Backend/worker/DB trên VPS giữ nguyên image và uptime.

Đã xác minh checksum gói truyền, health frontend và bundle qua HTTPS. Script triển khai
kiểm image/env cũ để tránh ghi đè bản khác. Backup env tại release VPS:
`deploy.env.before-advertising-20261110` (private, không đưa Git). Rollback đổi riêng
FRONTEND_VPS_IMAGE về image trước rồi recreate frontend; không restore DB hoặc xóa volume.
