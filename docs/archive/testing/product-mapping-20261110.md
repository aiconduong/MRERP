# QA mapping sản phẩm — 10/11/2026

## Phạm vi

Mapping sản phẩm báo cáo theo [ADR-0073](../../decisions/0073-product-reporting-references.md). Không đọc/sửa Sheet hoặc Apps Script, không đặt đơn, không gọi Facebook. Không thay dữ liệu nguồn để khớp tổng.

## Đối chiếu chỉ đọc trên local

Snapshot local có 45 inbox, 39 dòng ledger báo cáo; dữ liệu local này không đại diện các đơn phát sinh sau đó trên VPS.

| Kết quả dry-run | Số lượng |
| --- | ---: |
| Tên sản phẩm ứng viên | 359 |
| Tên campaign khác nhau trong mọi snapshot | 10.243 |
| Campaign được tách/ghép theo parser cũ | 2.040 |
| Campaign ghép theo catalog dự kiến mới | 5.346 |
| Campaign hậu tố chưa nhận diện | 4.646 |
| Campaign không đúng cấu trúc prefix | 251 |
| Webcake ghép tên sản phẩm rõ | 15 |
| Combo chưa rõ sản phẩm đại diện | 16 |
| Thiếu lựa chọn sách trong payload | 11 |
| Product riêng chưa khớp catalog | 3 |

Tổng spend tất cả snapshot nguồn local (có lịch sử lấy lặp, **không phải CPQC tháng**): 184.263,65 USD = 174.096,37 USD ghép được + 10.167,28 USD chưa ghép. Không loại khoản chưa ghép.

Fingerprint 39 dòng ledger trước/sau đọc: `2b09a68621d7b2b8e0d0779ad3bfe6fa209a16f48188654f915f12574acf2db3`, không đổi. Đây là bằng chứng read-only, không thay kiểm tra migration/triển khai.

## Kiểm thử

Unit/integration kiểm suffix thực đã quan sát (dùng fixture giả), literal product, nested fields, combo một/hai tên, nhiều lựa chọn, alias mơ hồ, Team scope, audit/version/collision, reconciliation chạy lặp. Regression API chi phí và revenue trace kiểm tiền, quyền và redaction. PostgreSQL QA riêng kiểm alias claim đồng thời và luồng nhiều nhân sự/page/gửi lại.

184 kiểm thử đạt trên PostgreSQL 16 QA riêng trong 27,775 giây, gồm test cache/phạm vi bổ sung. SQLite không dùng làm bằng chứng khóa đồng thời; một lượt trước gặp table locked, đã kiểm lại toàn bộ trên PostgreSQL.

Đã dump CRM local và restore vào database `product_mapping_qa` riêng (không worker, không credential nguồn), chạy migration0035 và seed359tham chiếu. Kết quả MKT tháng10 và11 trước/sau bằng nhau toàn bộ response; metrics cách xem sản phẩm bằng MKT. Hash Order, OrderLine, inbox, ledger, CampaignDay và SheetDay không đổi. Tổng trên bản sao với roster tái dựng cố định từ UUID đã lưu:

| Kỳ | Số đơn | Doanh số VND | CPQC VND |
| --- | ---: | ---: | ---: |
| 10/2026 | 5.165 | 2.051.772.228 | 1.457.801.887,5 |
| 11/2026 | 39 | 14.065.862 | 344.331.225 |

Đây là đối chiếu bất biến cùng context QA, không khẳng định bằng roster hoặc số mới nhất trên VPS. Hồ sơ chi tiết nằm trong tmp ngoài Git. Chưa coi audit local là nghiệm thu VPS.

## Triển khai VPS và đối chiếu thực tế

- Image CRM API và Webcake worker: `mrecrm-vps:product-mapping-20261110`, dựa trực tiếp image đang chạy `webcake-manage-20261110`, chỉ thay tám file mapping/model/migration/API liên quan. Frontend không đổi.
- Backup database/config tại VPS trước migration. Việc tải dump VPS về local bị auto-review chặn; không thực hiện. Thay bằng restore vào `product_mapping_qa` riêng ngay tại VPS rồi kiểm thử. Bản backup giữ tại VPS, không trong Git.
- QA trên bản sao VPS: MKT tháng10 và11 bằng nhau toàn response; hash dữ liệu tài chính không đổi. Tháng11 snapshot này có40đơn, 14.375.904 VND doanh số và345.403.012,5 VND CPQC; khác local do thêm dữ liệu thật sau bản sao local.
- Migration0035 và seed359tham chiếu vào CRM thực, có audit deployment operator UUID riêng (không giả phiên Employee). Seed và đối chiếu trước/sau nằm trong cùng transaction REPEATABLE READ; assertion thất bại sẽ rollback seed. Không sửa Order/inbox/giá/ship/ngày/nhân sự/CPQC/SheetDay.
- Hash bất biến trong transaction triển khai: Order, OrderLine, WebcakeReportOrder, WebcakeWebhookInbox, CampaignDay và SheetDay đều khớp. MKT tháng10/11 và metrics product_day đều giữ nguyên. Facebook vẫn được phép phát sinh snapshot mới sau transaction; không tuyên bố dữ liệu nguồn bị đóng băng.
- Sau deploy: API healthy, Webcake worker running; Django check đạt. HTTPS `/crm/reports` trả200; API báo cáo không đăng nhập trả403. Đây là smoke dịch vụ, không phải kiểm thử giao diện mới.
- ID container và image Facebook worker/Beat/reader trước/sau bằng nhau; overlay `compose.facebook-vps.yaml` giữ nguyên. Không bật Facebook local.
- Kiểm chứng resolver trên image đang chạy: 46inbox,16ghép được, cả16cùng UUID với sản phẩm có trong campaign.16combo chưa rõ sản phẩm đại diện,11thiếu lựa chọn sách,3product riêng chưa khớp. Đây là mọi lượt lịch sử trong inbox, không đồng nghĩa46đơn hợp lệ hoặc16đơn mới.
- Chưa xây giao diện quản trị alias, chưa tự chọn sản phẩm đại diện combo, chưa backfill FK vào nguồn cũ. Các khoảng trống ở [bảng tham chiếu](../../operations/product-mapping.md).
