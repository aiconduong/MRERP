# Tổng hợp MKT: admin cùng xem 90% — 14/11/2026

Theo cập nhật được duyệt trong [ADR-0075](../../decisions/0075-mkt-viewer-sales-display.md), bỏ ngoại lệ admin 100% tại Tổng hợp MKT. Chỉ sửa projection `mkt_sales_display.py`; dữ liệu nguồn, CPQC, số đơn, tỷ giá, quyền và các báo cáo khác giữ nguyên. Policy `mkt-all-ninety-v2` tạo cache key mới.

## Kiểm chứng

- Regression local: 57 test trong `test_mkt_sales_display`, `test_cpqc`, `test_sheet_history`, `test_report_cache`: 56 pass, 1 skip PostgreSQL. DB SQLite test riêng, không dùng dữ liệu nghiệp vụ.
- Image triển khai: 5 test projection/API pass trong container tắt mạng, SQLite test riêng, giới hạn 384 MiB/1 CPU.
- Kiểm chứng VPS: lấy context admin qua bridge ERP đã xác thực; đối chiếu 132 ô tiền với nguồn trong cùng transaction repeatable-read/read-only. Admin và context không có ngoại lệ cùng 90%; count/ad_cost không đổi; projection gọi lại không nhân hai lần; nguồn đọc lại không đổi; cache trả policy mới.
- So các ô sau cùng bộ lọc nhân sự Ads của endpoint; không so nhầm danh sách nguồn đầy đủ với danh sách API đã lọc.
- Chỉ recreate `crm-backend`, từ `mrecrm-vps:cpqc-trace-r12-20261113` sang `mrecrm-vps:mkt-all-ninety-20261114`. Health đạt. Container ID các service còn lại giữ nguyên, gồm Facebook Reader/worker, Webcake, beat, ERP, frontend, DB/cache.
- Không migration, không sửa dữ liệu hoặc gọi Meta/Webcake trong tác vụ này. Frontend và contract schema không đổi; response policy/factor được cập nhật trong contract.
- OpenAPI validate và `git diff --check` đạt. Kiểm tra riêng 7 tài liệu cập nhật đạt. Checker toàn repository chưa đạt: quét artifact E2E cũ trong `tmp/e2e-local/out` và gặp trailing whitespace; đầu ra Windows còn gặp encoding cp1252. Không sửa/xóa artifact của tác vụ khác để làm xanh kiểm tra, không báo toàn bộ docs đã đạt.

## Điều tra sản phẩm theo yêu cầu cùng lượt

Đây là điều tra chỉ đọc, chưa sửa catalog hoặc lịch sử:

- Nhóm Chưa xác định sản phẩm giữ tiền và đơn chưa ghép được; không phải sản phẩm thật hay đơn bị loại.
- Resolver Webcake chưa dùng trường sản phẩm `radio_input_2`, yêu cầu tên sách một cuốn có dấu ngoặc kép và chỉ nhận một số mẫu chuỗi Buy/Combo. Vì vậy có payload chứa tên nhưng vẫn bị ghi `missing_selection` hoặc `combo_primary_unknown`. Có thêm tên không nằm trong catalog.
- Resolver campaign chưa hỗ trợ một số hậu tố hiện có; chi phí chưa nhận diện nhân sự cũng được giữ ở nhóm chưa xác định. Không tự gán sản phẩm/nhân sự để triệt tiêu nhóm này.
- Tên bị hiển thị dạng `â€“` đã tồn tại trong ProductReference và artifact JSON chuẩn bị lịch sử; tên đúng với dấu `–` vẫn tồn tại riêng. Bằng chứng trỏ tới lỗi encoding trong luồng chuẩn bị/nhập lịch sử ngày 12/11, không phải font frontend. File TSV đang giữ tên đúng; chưa xác định được chính xác lệnh đã làm hỏng chuỗi trong lượt cũ. Không suy nguồn Meta hoặc Webcake gửi sai khi mẫu nguồn đang lưu đúng.

Chứng cứ thực tế chứa số tiền/tên nguồn được giữ private tại `tmp/mkt-admin90-20261114/`, không đưa vào Git. Muốn sửa mapping cần giữ UUID/căn cứ/alias/version và đối chiếu tổng trước/sau; không sửa đơn/tiền gốc hoặc tự nhập lại lịch sử.

## Vận hành

Gói và bản cấu hình trước cập nhật giữ private trên VPS tại `/home/admin/mrerp-vps-test/mkt-admin90-20261114/`. Nếu có sự cố kỹ thuật, rollback riêng image API với cấu hình hiện hành, không restore DB. Rollback policy cũ sẽ trả admin về 100%, nên phải ghi rõ tác động; không xem là kết quả nghiệp vụ mong muốn.
