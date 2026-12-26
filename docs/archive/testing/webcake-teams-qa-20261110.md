# Webcake theo Team — QA 10/11/2026

## Phạm vi và kiểm thử

Theo ADR-0068 cập nhật: UI chọn Team, API chung một Team, catalog ERP loại Backoffice theo UUID. API cá nhân cũ còn hoạt động. Phân bổ là bước độc lập; không sửa chủ page có ledger.

- 213 tests Webcake PostgreSQL QA cô lập đạt; bao gồm receiver, mapping tiền, duplicate, đồng thời nhiều page, quyền, cấu hình và migration.
- 23 tests ERP bridge/Team scope/automation đạt. Catalog loại Backoffice dù đổi tên và giữ Team chưa có nhân sự/page.
- 2 E2E Team catalog/shared API reuse/readonly/allocation/filter đạt, desktop1360 và mobile390 không tràn viewport.
- Chứng minh tích hợp: page chưa Ads → receipt pending → phân bổ → một WebcakeReportOrder accepted và một Order → ReportPublication → apply_report_sales trả count1, doanh số477202VND cho nguồn1199PHP theo policy hiện hành, CPQC25 giữ nguyên. Replay không cộng trùng.
- Frontend build, scoped lint, contract/OpenAPI, docs và diff check đạt. Lint có cảnh báo effect hiện có; ERP schema có6warning enum,0error.

## Bảo toàn và giới hạn

Không cấp API, đổi API Webcake hoặc gửi đơn giả trên môi trường thật. Migration0037 chỉ cho ownership nội bộ nullable; không sửa đơn, bindings, nguồn Sheet, CPQC, tiền hoặc mật khẩu.

Page chưa phân bổ vẫn giữ receipt trong Team; chỉ khi xác định nhân sự và dữ liệu giá/currency hợp lệ mới đi vào doanh số cá nhân. Lịch sử Sheet đã có tiền giữ nguyên, overlap tiếp tục báo đối chiếu. Không khẳng định gắn API lấy được đơn lịch sử hoặc tự biết nhân sự khi nguồn thiếu mã.

Đóng gói từ image live sync-compact-20261110/20261110b, ERP kpi-no-team; giữ Product report và polling compact. Chỉ cập nhật backend ERP, CRM API, Webcake worker, frontend. Facebook worker/beat/reader giữ container và thời điểm khởi động. Backup ERP/CRM trước migration và so hash9bảng nghiệp vụ.

Bằng chứng local: tmp/webcake-teams/postgres-final.log, erp-tests.log, e2e.log, final-team-tests.log, report-proof.log, deploy.log. Screenshot: apps/mrerp/frontend/.impeccable/review/webcake-teams-1360.png và webcake-teams-390.png.

## Xác nhận trên VPS

- Giao diện thật `/crm/webcake` hiển thị EDU (18 page), Malaysia, Sàn, Thái Lan, Trend; không có Backoffice. Drawer Gắn page mới chọn Team, mặc định EDU và CRM - EDU; API cá nhân cũ vẫn được ghi rõ.
- Đối chiếu ngay trước/sau migration và triển khai: `ALL_NINE_TABLES_UNCHANGED`. ERP, CRM API và frontend healthy; Facebook collector không khởi động lại.
- Image nền có file `campaign_schedule.py` quyền chỉ root đọc khiến Webcake worker UID1001 khởi động lại. Đã tạo image `mrecrm-vps:webcake-teams-20261110b` chỉ bổ sung quyền đọc mã nguồn Python và thay riêng worker. Worker xác nhận running, restart_count=0; API/frontend không restart thêm.
- Tag hiện hành: ERP `mrerp-vps:webcake-teams-20261110`, CRM API `mrecrm-vps:webcake-teams-20261110`, frontend `mrerp-frontend:webcake-teams-20261110`, Webcake worker `mrecrm-vps:webcake-teams-20261110b`. CRM_VPS_IMAGE đã trỏ bản b cho lần tạo container tiếp theo; không khác logic nghiệp vụ.
