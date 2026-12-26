# Tổng hợp MKT: doanh số theo tài khoản — 11/11/2026

Theo [ADR-0075](../../decisions/0075-mkt-viewer-sales-display.md), chỉ thay response Tổng hợp MKT/API trực tiếp. Không thay frontend, sản phẩm, giá đơn, KPI/thưởng hay dữ liệu lưu. Không có nguồn Sheet đã xác nhận trên màn hình hiện tại; định danh legacy trong contract không được diễn giải thành lựa chọn nguồn UI.

## Kiểm thử

- 87 CRM tests đạt: projection Decimal, null/0, nhiều nhóm, cache admin/non-admin hai chiều, tham số giả mạo, dữ liệu nguồn bất biến và regression CPQC/product/revenue trace.
- 24 ERP tests đạt: claim chỉ từ superuser, CEO/staff không được coi là admin; thu hồi quyền, tài khoản khóa và employment không hợp lệ.
- 11 kiểm thử xếp hạng frontend đạt, gồm đổi vị trí theo doanh số sau 90% trừ CPQC, không đổi chi phí.
- OpenAPI validate/fail-on-warn, docs checker và diff check đạt. Không rebuild frontend vì không đổi mã runtime frontend.
- Một số assertions ratio cũ còn đòi reconciliation trước khi hiển thị tổng đã được cập nhật theo yêu cầu v7 của chat phụ trách %CPQC. Vẫn giữ các chốt thiếu giá/nguồn/scope của ô cá nhân; không thay production ratio code trong gói này.

## VPS

ERP `mrerp-vps:mkt-viewer-20261111` kế thừa `team-defaults`; chỉ thêm claim trong `crm_bridge.py`. CRM `mrecrm-vps:mkt-viewer-20261111` kế thừa `ratio-totals`; chỉ `views.py`, `report_cache.py`, `mkt_sales_display.py` và OpenAPI. Kiểm hash trước ghép; không dùng toàn workspace đang có chỉnh sửa khác.

Tài khoản quản trị hiện có MRE0 được xác minh `is_superuser=True`. Cờ admin từ ERP qua bridge xác thực đến CRM đúng true. So sánh cùng snapshot EDU 01–11/11 trong transaction READ ONLY:

| Chỉ số | Admin | Không phải admin, kể cả role CEO |
| --- | ---: | ---: |
| Doanh số | 100.965.200 VND | 90.868.680 VND |
| Số đơn | 227 | 227 |
| CPQC | 386.827.875 VND | 386.827.875 VND |

24 ô doanh số có số đều đúng hệ số, null được giữ nguyên. Chuỗi admin → non-admin → admin không lẫn cache. `report_cpqc` chưa projection vẫn trả số gốc, nên sản phẩm và luồng tính nghiệp vụ khác không bị nhân tiếp.

Đã backup CRM trước rollout; không migration. Hash toàn bộ trường cũ của 277 Order/277 OrderLine/227 WebcakeReportOrder/58 binding, 10 AdCost/4 CpqcPolicy, 16 SheetDay/1 SalesExchangeRate không đổi. Container ID Facebook worker/beat, Webcake webhook/history worker và frontend giữ nguyên. Hai API healthy; HTTPS `/crm` trả 200. Kiểm chứng này dùng API và tests, không tuyên bố đã đăng nhập thao tác UI production bằng cả hai tài khoản.

Backup/cấu hình trước và bằng chứng ở thư mục private VPS `/home/admin/mrerp-vps-test/mkt-display-20261111/release/`. Script readiness ERP dùng `python local_runtime.py check`; không dùng health URL của CRM cho ERP. Rollback chỉ cần image API trước và giữ dữ liệu mới; tuyệt đối không phục hồi dump cũ đè đơn mới. Sau cập nhật, tải lại Tổng hợp MKT để nhận response mới.
