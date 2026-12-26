# QA Thống kê gọn và chi phí sản phẩm — 16/10/2026

## Phạm vi

Đã triển khai local frontend/API báo cáo; giữ Sheet mặc định và Facebook + Đơn Sheet riêng. Không migration, không sửa policy/snapshot/SheetDay/Order/AdCost. Worker, beat, reader giữ container đang chạy.

## Kiểm chứng

- Backend cô lập, network none, SQLite tạm: `crm_domain.test_product_costs crm_domain.test_sheet_metrics`: 55 passed. Bao gồm regression CPQC, tổng sản phẩm, Decimal/nhiều tài khoản, unknown product, partial zero, scope và Sheet không đổi.
- `crm_domain.test_facebook_configuration crm_domain.test_campaign_collection`: 45 passed, 1 skipped (kiểm thử concurrency cần PostgreSQL). Không thay worker/collection trong delivery này.
- Playwright `report-products.spec.ts`: 2 passed trên frontend QA 4196, sau đó 2 passed trên bản frontend đã cập nhật 4173; toàn bộ API mock và không phát sinh POST. Sheet mặc định/giữ số, panel đóng/mở/reload, sản phẩm, fullscreen, desktop/mobile.
- Playwright `facebook-configuration.spec.ts`: 2 passed, desktop/mobile với token giả; kiểm envelope mã hóa, xóa ô khi đóng/lưu, không lưu browser storage và không hiện cho người không được chỉ định.
- Frontend lint exit 0 (vẫn có warning), build passed (cảnh báo chunk lớn hiện hữu).
- Migration drift: No changes detected. OpenAPI regenerate/validate passed. Docs checker và git diff --check passed.

## Dữ liệu local sau triển khai

- 16 SheetDay, SHA-256 trước/sau: d7b0764ea470b7e8e44f5c44f1f2b46c8643a849a4befe50b8fd52c23e88054c.
- CampaignCoverage trước/sau: 1596. Không khởi tạo reset hoặc công bố snapshot trong kiểm tra này.
- Kiểm tra phép cộng từ snapshot CRM của 6 nhân sự EDU: 62 nhóm sản phẩm, tổng từng ngày và tổng kỳ bằng CPQC cùng phạm vi/policy. Đây là đối chiếu nội bộ hai cách tổng hợp, không phải nghiệm thu khớp Sheet/Ads Manager. Nguồn còn chưa đủ kỳ.
- Ảnh QA giả và kết quả nằm trong tmp/report-products-local-e2e và tmp/report-config-e2e; backup private và context build riêng tại tmp/report-products-build.

## Giới hạn

Tên sản phẩm được tách bảo thủ từ tên campaign; chưa có danh mục ánh xạ chuẩn, không tự sửa chính tả. Sheet đã nhập không có chiều sản phẩm nên giữ bảng nhân sự và báo rõ. Chưa bổ sung nguồn còn thiếu hoặc xử lý chênh lệch nghiệp vụ với Sheet trong đợt giao diện này.

## Điều chỉnh bảng dòng theo ảnh Sheet — 16/10/2026

Thay matrix sản phẩm/ngày bằng chi tiết Ngày/ITEM/Nhân sự/Ghi chú/CPQC/Tỷ giá. Dòng gộp cùng ngày, sản phẩm, người, tiền tệ và tỷ giá. Không tự tạo AGENCY; khác tỷ giá giữ riêng. Sheet thiếu chiều sản phẩm không còn fallback bảng nhân sự; hiện thiếu chi tiết, nút chuyển Facebook tường minh và quay lại nhân sự.

Kiểm thử cập nhật: 56 backend tests passed; 2 E2E desktop/mobile passed trên QA 4196 và trên image local 4173. Build/lint/docs/diff check passed (warning lint/build hiện hữu). Kiểm tra dữ liệu EDU đang lưu: 730 dòng, tổng bằng CPQC hiện hành; SHA-256 Sheet giữ nguyên như trên. Không bổ sung nguồn thiếu, không sửa tỷ giá/chi phí hoặc restart worker/beat.


### Chi tiết Sheet từ (CHI PHÍ) — 16/10/2026

Theo yêu cầu trực tiếp, nhập bản đọc chi phí sản phẩm vào SheetCostSnapshot riêng, không ghi SheetDay, AdCost hoặc Order. GET reports nguồn sheet với view=product_day trả product_costs khi có bản chi tiết. Giữ nguyên giá trị CPQC hiển thị đã sao chép; không nhân tỷ giá lần nữa. Không suy đoán tiền tệ khi nguồn không có cột tiền tệ. Tên sản phẩm, NOTE và từng dòng trùng được giữ nguyên; source_row định danh dòng trong bản nhập. Tổng chi tiết độc lập với tổng nhân sự đã xác nhận, không tuyên bố khớp giá trị nền của công thức.

Nhập local qua hàm import_details với tham chiếu nhân sự lấy từ API ERP, kiểm tra mã chính xác/duy nhất, cột và Decimal; khóa transaction và hash chống nhập lặp. Bản mới thay bản chi tiết Team đang đọc, giữ lịch sử. Không có API ghi mới. Báo cáo lọc Team trước đọc bản nhập và lọc nhân sự trước tổng hợp; Ads chỉ thấy dòng của mình. Không trả tài khoản quảng cáo hoặc dữ liệu nhân sự khác trong product_costs. Ngày chưa đọc không thành 0; complete=false cho bản sao chưa được xác nhận đầy đủ.

Validation: 59 backend tests passed; 3 isolated browser tests passed (Sheet absent/present, filters, totals preserved, Facebook desktop/mobile). Build, lint (existing warnings), migration drift, OpenAPI validation and docs checker passed. CRM backed up before additive migration. Live import verified through authenticated Leader ERP session: 1,076 EDU rows, 70 exact product names, 01–13 October. API detail matched all copied source sums independently. Existing SheetDay content unchanged before/after import. Private comparison in tmp/edu-sheet-cost-detail-comparison.json: 66 comparable person/day pairs, differences from existing fractional aggregates at most VND 8.50; 12 pairs have no confirmed CPQC for comparison. No claim of full-month coverage or formula-underlying-value equality. Screenshot: tmp/sheet-cost-details-live.png.

Product navigation fix: Xem theo stays visible on the primary toolbar in both modes; product details expose observed date range, direct day filter and pagination above rows. Day totals are summed from copied detail using fixed decimal arithmetic. Three browser tests passed including product → personnel → product, second-day selection, unchanged personnel total, mobile and desktop. No backend/data changes.
