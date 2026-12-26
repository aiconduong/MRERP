# Nhận diện sản phẩm và sửa encoding JUICE — 14/11/2026

Theo yêu cầu người dùng và [ADR-0073](../../decisions/0073-product-reporting-references.md), chỉ sửa lớp phân nhóm sản phẩm. Không thay công thức CPQC, tỷ giá, số đơn, số tiền giao dịch hoặc payload nguồn. Policy Tổng hợp MKT vẫn 90% cho mọi người, gồm admin; không mở rộng policy đó sang báo cáo sản phẩm.

## Quy tắc

- Tên sản phẩm tường minh được tra chính xác trong catalog Team. Với form sách có lựa chọn mua, tên thuần trong `radio_input_2` được xem là sản phẩm chính; chuỗi Buy trong trường này vẫn là lựa chọn mua.
- Tên gói mua có thể khác tên sản phẩm chính, nên chỉ là nguồn dự phòng, không tự tạo quan hệ alias. Thiếu sản phẩm chính: một sách có tên đầy đủ được tra catalog; combo chưa rõ sản phẩm chính giữ chưa xác định. Các trường sản phẩm tường minh mâu thuẫn nhau không tự chọn.
- Không fuzzy-match, không lấy tên khách/page làm sản phẩm. Hậu tố campaign chỉ cắt theo grammar được kiểm chứng, giữ dấu câu thuộc tên sách.
- Sửa encoding bằng round-trip UTF-8/cp1252 hoặc Latin-1 không mất ký tự. Chỉ hợp nhất khi có duy nhất bản tên chuẩn. Hai UUID gốc vẫn giữ; UUID lỗi redirect về UUID chuẩn khi lọc trong cùng Team.
- `reconcile_products --source webcake` chỉ bổ sung tên đầy đủ từ nguồn đã lưu, bỏ qua đơn đã nhận diện để tránh thêm tên gói mua thành sản phẩm phụ. Apply có actor/reason/audit; chạy lại không tạo trùng.
- Cache và freshness sản phẩm có phiên bản resolver `product-reference-v2`.

## Bản sao PostgreSQL

Database QA riêng, role riêng, không credential tích hợp, không worker. Container giới hạn 768 MiB/1 CPU, chỉ nối mạng dữ liệu CRM. Bản sao lấy trước triển khai, kiểm Team EDU ngày 01–14/11/2026.

| Chỉ tiêu | Trước | Sau |
| --- | ---: | ---: |
| Doanh số nguồn | 1.490.740.800 | 1.490.740.800 |
| Số đơn | 3.379 | 3.379 |
| CPQC | 487.673.812,5 | 487.673.812,5 |
| Đơn trong nhóm chưa xác định | 967 | 0 |
| CPQC chưa xác định sản phẩm | 37.656.675 | 19.841.587,5 |
| Số dòng JUICE | 2 | 1 |

Đối chiếu toàn bộ 210 ô nhân sự/ngày và tổng từng ngày. Kiểm riêng MKT 90% không đổi. Hash và số bản ghi Order, WebcakeWebhookInbox, WebcakeReportOrder, CampaignDay, CampaignCoverage, EmployeeCampaignCoverage, SheetDay giữ nguyên. Catalog gốc 360, bổ sung 3 tên có căn cứ; lần chạy thứ hai không tăng. Không xóa/merge vật lý UUID JUICE.

JUICE sau sửa gồm cả phần trước đây chưa nhận diện: 39 đơn, doanh số nguồn 15.008.400, CPQC 4.869.375. Không chỉ cộng hai dòng JUICE cũ rồi bỏ phần tiền đang ở nhóm chưa xác định. Phần CPQC còn chưa xác định vẫn được giữ trong tổng; không tự phân bổ để làm nhóm này biến mất.

## Kiểm thử

- 91 lượt test mapping, lịch sử, cache: 90 pass, 1 skip yêu cầu PostgreSQL lock. Bản sao PostgreSQL kiểm idempotency, dữ liệu và số tiền thực; không tuyên bố đã chạy test tranh chấp lock tại local SQLite.
- 91 lượt test báo cáo sản phẩm, chi phí, chính sách doanh số: pass. Cập nhật kỳ vọng cũ đang so doanh số gross sản phẩm với MKT 100% sang policy MKT 90% đã được duyệt; không sửa phép tính để làm test xanh. Kỳ vọng tỷ lệ được sửa theo điều kiện số liệu/coverage hiện hành, không đổi quy tắc runtime.
- Image triển khai: 9 test parser thuần pass, container tắt mạng. OpenAPI validate pass. Không sửa frontend, không build lại giao diện.
- Checker tài liệu toàn repo còn báo whitespace trong artifact E2E cũ dưới `tmp/e2e-local/out`; không xóa artifact hoặc báo toàn repo đạt. Kiểm tra riêng tài liệu task và `git diff --check` được chạy trước bàn giao.

## Triển khai và bảo toàn

Overlay từ image thực đang chạy `mrecrm-vps:ads-layout-20261114`, giữ schema cache chi tiết Ads vừa cập nhật. Image đích `mrecrm-vps:product-repair-20261114`. Guard image và hash file trước cập nhật, backup CRM riêng, chỉ recreate API CRM; không recreate worker, Reader, Webcake, ERP, frontend hoặc database. Không gọi Meta/Webcake, không sửa page thật.

Đối chiếu live dùng resolver cũ + catalog trước cập nhật và resolver mới trong cùng transaction repeatable-read/read-only để đơn mới đang nhận không tạo chênh lệch giả. Bằng chứng và backup private tại `/home/admin/mrerp-vps-test/product-repair-20261114/`; không đưa payload, cấu hình xác thực hoặc database vào Git.

Kết quả live sau triển khai: 210 ô nhân sự/ngày giữ nguyên; 3.391 đơn, doanh số nguồn 1.496.264.000, CPQC 487.673.812,5 ở cả hai cách tính. Nhóm chưa xác định giảm từ 979 đơn/436.264.400 doanh số về không còn đơn hoặc doanh số; CPQC nhóm này còn 19.841.587,5. JUICE hợp nhất còn 40 đơn, doanh số nguồn 15.488.000, CPQC 4.869.375. Dữ liệu live cao hơn bản sao vì webhook vẫn nhận đơn bình thường; mọi so sánh trước/sau đều dùng cùng snapshot, không so chéo hai thời điểm. Ba tên tham chiếu được bổ sung, inbox không đổi bởi command; không sửa đơn cũ. Container ngoài API giữ nguyên ID, health API đạt.

Rollback kỹ thuật: đổi riêng image API về image trước với cấu hình hiện hành; không restore database cũ đè đơn mới. Ba reference bổ sung có audit và không thay giao dịch. Rollback parser sẽ khôi phục cách phân nhóm cũ, nên không xem đó là kết quả nghiệp vụ mong muốn.
