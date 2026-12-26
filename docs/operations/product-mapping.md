# Mapping sản phẩm CRM

> Lệnh `manage.py` trong file này thuộc bản Django đã xóa ([quyết định](../decisions/20261226-bo-django.md)). Mã hiện hành ở `apps/node-backend`.

Quyết định: [ADR-0073](../decisions/0073-product-reporting-references.md).

## Vận hành

Chạy trong backend CRM đúng môi trường, sau backup và migration. Không khởi động Facebook local.

```text
python manage.py reconcile_products --team TEAM_UUID
python manage.py reconcile_products --team TEAM_UUID --apply --actor OPERATOR_UUID --reason "Căn cứ đối chiếu tên từ nguồn đã lưu"
python manage.py set_product_aliases --team TEAM_UUID --product PRODUCT_UUID --expected-version 1 --alias "TÊN NGUỒN ĐÃ XÁC MINH" --actor OPERATOR_UUID --reason "Căn cứ hai tên cùng một sản phẩm"
```

Lệnh alias thay toàn bộ danh sách alias, không cộng dồn ngầm; bỏ `--alias` để xóa alias với version/reason hợp lệ. Command chỉ dành cho operator có quyền truy cập host, không phải API nhận actor tự do từ browser. Không phát hành command qua tunnel. Giữ UUID/tên chuẩn, audit trước/sau. Các giá trị actor không tự cấp quyền CRM.

`reconcile_products` mặc định không ghi. Số campaign là tên khác nhau trong tất cả snapshot đã lưu, không phải số campaign đang hoạt động hoặc tổng tháng. Kết quả dry-run gồm cả catalog dự kiến; không coi là đã triển khai. Tên đã là alias không được sinh thêm sản phẩm.

## Căn cứ tham chiếu và khoảng trống

| Quan hệ | Hiện có | Phần chưa được liên kết chắc chắn |
| --- | --- | --- |
| Ads → nhân sự → Team | Mã Ads đối chiếu alias và UUID ERP trong Team | Mã mới/mơ hồ phải bổ sung nguồn chuẩn, không suy từ tên khách/page |
| Webcake page/đơn → receipt/Order | Khóa nguồn + page + mã đơn; giữ quyết định chống trùng | Page/mã thiếu vẫn cần xử lý theo inbox hiện hành |
| Đơn → sản phẩm báo cáo | UUID ProductReference khi tên rõ, cùng catalog với campaign | Combo nhiều sách chưa có sản phẩm đại diện; không chọn cuốn đầu |
| Campaign → sản phẩm | Tên/alias chính xác; hậu tố có ngữ pháp xác định | Hậu tố ngoài grammar, tên viết tắt/đổi tên chưa có alias; không fuzzy |
| Tiền hàng/ship → doanh số | Giữ nguyên ledger, Decimal, quy tắc (tiền hàng + ship) × tỷ giá tháng | Không dùng mapping sản phẩm để sửa giá hoặc lấp ship thiếu |
| Doanh số lịch sử → đơn nguồn | Webcake có ledger theo ngày/người | Số tổng lịch sử không có chi tiết đơn không thể tự phân bổ sản phẩm |
| ProductReference → nguồn cũ | Resolver trả UUID cùng phiên bản/căn cứ | Chưa backfill FK vào inbox/campaign/OrderLine; đây không phải toàn bộ trường đã có FK |

Chưa xác định sản phẩm không đồng nghĩa đơn bị loại hoặc mất doanh số. Với bảng nhóm sản phẩm tương lai, phải giữ nhóm chưa xác định trong tổng. CPQC chưa gán nhân sự vẫn theo quy tắc tổng Team hiện hành; không tự chuyển chi phí khi đổi nhóm đơn.

## Bảo toàn và rollback

So dấu vân tay ledger accepted/pending (ID, số tiền, tiền tệ, ngày, revision) và inbox trước/sau. Kiểm MKT cùng context/phạm vi và cùng snapshot. Không so hai thời điểm nguồn đang chạy rồi quy chênh lệch thành lỗi mapping.

Giữ image trước; không xóa catalog hoặc restore database cũ để rollback code. Catalog chỉ đọc trên request hiện tại. Nếu muốn đổi alias, dùng version/reason; không sửa trực tiếp Order hoặc normalized payload để ép khớp.

## Phiên bản đã đưa lên VPS 10/11

API/Webcake worker dùng `mrecrm-vps:product-mapping-20261110`; giữ image cũ `mrecrm-vps:webcake-manage-20261110` và backup tại thư mục triển khai `product-mapping-20261110` trên VPS. Database QA là bản sao riêng, đã đối chiếu trước thay image. Local nghiệp vụ không migrate/seed; chỉ có mã nguồn mới và database QA riêng.

Trong release VPS dùng wrapper `dc` đã giữ overlay Facebook. Nếu cần rollback phần này, đổi riêng `CRM_VPS_IMAGE` về image trước rồi recreate `crm-backend` và `webcake-webhook-worker` với `--no-deps`; không đổi `FACEBOOK_CRM_VPS_IMAGE`, không restore database hoặc xóa bảng tham chiếu. Cấu hình receiver/page/secret không đổi.

Việc tiếp theo đã ghi nhận: các tab theo mã Ads (LINHTX, LUYENEDU, DIEPEDU…) theo yêu cầu người dùng; chưa triển khai trong đợt mapping này.

## Bản Tổng hợp sản phẩm và tab Ads tiếp theo

Đã đưa giao diện và API riêng lên VPS trong bản `product-summary-20261110`; xem QA và bằng chứng. URL `/crm/reports?tab=products` sử dụng Team/kỳ được chọn; không sửa số MKT. Lịch sử tổng và combo chưa rõ thuộc Chưa xác định sản phẩm. Một nút/tab chỉ đọc; không có quyền sửa alias mới.

Rollback bản này: đổi riêng `CRM_VPS_IMAGE` về `mrecrm-vps:webcake-api-evidence-20261110` và `FRONTEND_VPS_IMAGE` về `mrerp-frontend:webcake-api-evidence-20261110`, recreate API/Webcake worker/frontend bằng wrapper `dc --profile webhook-test up -d --no-deps --no-build`. Không thay image collector đã pin, database, cấu hình nguồn, mapping hoặc receiver. Nếu đã có release kế thừa mới hơn, đối chiếu manifest trước để không vô tình bỏ chức năng mới.
