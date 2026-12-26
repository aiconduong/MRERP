# Khôi phục đơn Webcake bị giữ — 14/11/2026

## Phạm vi và kết quả

Tiếp tục [handoff](../handoffs/2026-11-14-webcake-held-orders-codex.md), trên VPS test `crm.hdglab1131.online`. Chỉ xử lý receipt đã lưu qua nghiệp vụ hiện có; không tạo đơn, nhập tay, sửa payload, bỏ kiểm tra trùng/blacklist hoặc cưỡng ép trạng thái accepted. Không truy cập Sheet/Apps Script hoặc thao tác landing page.

Danh sách UUID thực tế trong artifact có **35 đơn: 21 DUONGEDU, 6 USB, 8 lỗi tra cứu Ads**. Bảng handoff ghi 22 DUONGEDU là sai số đếm.

| Nhóm | Ghi nhận | Còn chờ | Kết quả |
| --- | ---: | ---: | --- |
| DUONGEDU | 14 | 7 | Alias đã tồn tại khi kiểm tra VPS, trỏ đúng MRE078; worker xác định được nhân sự. Bảy đơn còn lại có bằng chứng trùng thật. |
| USB của TRUNGHM | 6 | 0 | Bộ đọc đã triển khai đọc đúng lựa chọn và giá; đưa receipt đã dừng vào retry có audit, worker ghi nhận. |
| Tra cứu Ads Facebook | 0 | 8 | Chưa đủ bằng chứng nguồn để ghi nhận; chi tiết bên dưới. |
| Tổng | **20** | **15** | Không tuyên bố toàn bộ 35 đơn đã được ghi nhận. |

Tại snapshot bảo vệ 04:14:52 UTC ngày 14/11, tám đơn trong danh sách đã được worker ghi nhận tự nhiên. Sau snapshot thêm 12 đơn được ghi nhận (6 DUONGEDU và 6 USB). Không được mô tả cả 20 đơn là do thao tác retry của đợt này.

## Các phần đã xử lý

- Không chạy script bind/restore CPQC cũ: `source_references()` đã trả `DUONGEDU → MRE078 → e705102e-9dda-483f-b804-57f2a1336669`, đủ điều kiện Webcake trong EDU.
- Không thay code đang chạy: backend `mrecrm-vps:held-orders-20261114` và worker `mrecrm-vps:held-orders-worker-20261114` đã chứa bản sửa parser từ commit `2381ebd`.
- Những receipt còn lỗi alias hoặc parser trong danh sách, chưa có quyết định thủ công, được đưa lại vào hàng chờ qua chức năng review `retry` với kiểm tra version, scope và audit. Context của actor automation hiện hành được xác thực lại qua ERP; audit ghi rõ đây là khôi phục tự động theo yêu cầu hoàn tất handoff, không giả là người dùng bấm duyệt từng đơn.
- Không đụng các đơn đã accepted, có quyết định thủ công hoặc đang trùng. Worker dùng nguyên payload, blacklist, đối chiếu nhân sự, giá và khóa chống trùng hiện hành.

### Sáu đơn USB

| Mã đơn | Tiền hàng PHP | Ship PHP | Trạng thái |
| --- | ---: | ---: | --- |
| 52857 | 1.699 | 0 | Accepted |
| 52885 | 1.299 | 80 | Accepted |
| 52906 | 1.699 | 0 | Accepted |
| 52914 | 1.699 | 0 | Accepted |
| 52925 | 1.699 | 0 | Accepted |
| 52951 | 1.699 | 0 | Accepted |

Tổng gồm ship: **9.874 PHP**. Đúng TRUNGHM, ngày nguồn **14/11/2026**. Giá trị sổ quy đổi **3.949.600 VND**, đóng góp hiển thị MKT **3.554.640 VND** theo cấu hình đang có.

### Bảy đơn trùng được giữ nguyên

Đã gọi cùng phép đối chiếu sản phẩm của nghiệp vụ, xác nhận các cặp cùng số điện thoại chuẩn hóa, cùng sản phẩm đã nhận diện, cùng ngày nguồn:

- 52615 ↔ 52616.
- 52727 ↔ 52729.
- 52804 ↔ 52805.
- 52876 trùng với 52870 và 52872.

Không tự chọn một đơn trong nhóm hoặc dùng thao tác “Giữ đơn riêng”. Không ghi số điện thoại/khách hàng vào tài liệu.

## Các đơn chưa thể khôi phục: bằng chứng Facebook

Đọc qua reader hiện hành, giữ pacing/hạn mức; không đọc bằng token Webcake hoặc gọi API ghi. Thử riêng campaign giúp phân biệt lỗi lookup Ads với quyền đọc campaign. Không sửa cache để giả thành công.

| Đơn | Ad ID | Campaign ID từ URL nguồn | Kết quả reader |
| --- | --- | --- | --- |
| 51956, 51958 | 120249981023390641 | 120249980680260641 | Ad: `invalid_data`; đọc riêng campaign: `permission` |
| 51982 | 120250043705250641 | 120250043705230641 | Ad: `invalid_data`; campaign: `permission` |
| 52148 | 120250056168860641 | 120250056168840641 | Ad: `invalid_data`; campaign: `permission` |
| 52162 | 120250016157630641 | 120250016100740641 | Ad: `invalid_data`; campaign: `permission` |
| 52887, 52933 | 120250130078350641 | 120250130078330641 | Ad: `invalid_data`; campaign: `permission` |
| 52839 | 120250266900890677 | Không có ID campaign trong URL nguồn | Ad: `invalid_data`; chưa xác định được tài khoản/campaign sở hữu |

Không có năm campaign trên trong snapshot `CampaignDay` đã lưu. **Không đủ bằng chứng để gọi tài khoản thiếu là EDU115.** Kết quả `permission` chứng minh kết nối reader hiện tại không đọc được năm campaign; không tự chứng minh tài khoản nào phải được cấp thêm hoặc nguồn đã bị xóa.

Việc còn cần từ người quản lý Facebook: xác định tài khoản sở hữu các ID trên và kiểm tra quyền đọc của kết nối Meta đang cấp cho reader. Nếu ID đã xóa/không còn truy cập được, cần nguồn chứng minh hợp lệ theo quy trình đối chiếu; không dùng mã radio để bỏ qua lỗi chứng cứ quảng cáo. Sau khi nguồn đọc được, dùng retry hiện hành/worker để đánh giá lại; vẫn qua blacklist, trùng và quyền nhân sự.

## Kiểm thử và bảo toàn dữ liệu

- **88 test đạt** trên PostgreSQL 16 biệt lập ở VPS, gồm `test_webcake_order_attribution`, `test_webcake_team_mapping`, `test_webcake_form_mapping`, `test_webcake_webhook`.
- Test PostgreSQL thực chạy xử lý đồng thời và lặp receipt; không dùng SQLite để thay bằng chứng khóa giao dịch. Network QA riêng, không mount config/DB thật. Container DB QA và network được dọn sau chạy.
- Lần QA đầu thiếu module test attribution trong image, nên không được tính là đạt. Lần sau mount đúng test từ bundle đã triển khai và đạt 88/88.
- Snapshot bảo vệ **1.521 accepted ReportOrder + 1.521 Order + 1.521 SourceOrder** bằng hash đầy đủ trường. Đối chiếu cuối không có dòng cũ nào thay đổi/mất. File baseline chỉ lưu hash và receipt mục tiêu, ở thư mục riêng trên VPS.
- Payload hash và quyết định thủ công của 35 receipt không đổi. Không có nguồn nào tạo hơn một accepted ReportOrder.
- Chạy lại `process_one` hai lần cho mỗi receipt trong 20 đơn accepted: toàn bộ ReportOrder tương ứng không đổi. Đây là **replay xử lý kỹ thuật**, không phải bằng chứng Webcake thực gửi lại HTTP.
- Không đổi cấu hình tỷ giá, công thức, lịch Facebook, CPQC hoặc bảng lịch sử. Worker và các nguồn thật tiếp tục chạy, nên tổng toàn công ty có thể phát sinh thêm ngoài danh sách mục tiêu.
- `git diff --check` đạt. Kiểm tra link/khoảng trắng hai tài liệu của đợt này đạt. `python scripts/check_docs.py` toàn repository chưa đạt vì artifact E2E cũ trong `tmp/e2e-local/out/` có khoảng trắng cuối dòng; phần in lỗi còn gặp encoding Windows. Không sửa/xóa artifact của công việc khác để làm xanh kiểm tra.

### Đối chiếu báo cáo trong cùng snapshot DB

Dùng đúng hàm tạo Tổng hợp MKT, scope EDU được ERP xác thực, snapshot PostgreSQL repeatable-read. So với toàn bộ accepted ReportOrder đúng người/ngày:

| Ads | Ngày nguồn | Số đơn | Doanh số sổ VND gồm ship | Hiển thị MKT VND |
| --- | --- | ---: | ---: | ---: |
| DUONGEDU | 12/11 | 3 | 1.430.800 | 1.287.720 |
| DUONGEDU | 13/11 | 7 | 2.965.200 | 2.668.680 |
| DUONGEDU | 14/11 | 6 | 2.277.600 | 2.049.840 |
| TRUNGHM | 12/11 | 35 | 16.338.000 | 14.704.200 |
| TRUNGHM | 13/11 | 28 | 12.932.800 | 11.639.520 |
| TRUNGHM | 14/11 | 40 | 18.832.000 | 16.948.800 |

Đây là toàn bộ đơn của người/ngày tại mốc kiểm tra, không chỉ 35 receipt. Cấu hình live lúc kiểm tra là **400 VND/PHP** và hệ số hiển thị **0,9** theo [ADR-0075](../../decisions/0075-mkt-viewer-sales-display.md), giữ nguyên trong đợt này. Không dùng giả định 398 để báo sai chênh lệch. Đã kiểm tra phiên bản báo cáo; chưa nghiệm thu trực quan polling trình duyệt trong đợt khôi phục này.

## Artifact vận hành

Trên VPS, ngoài Git: `/home/admin/mrerp-vps-test/held-finish-20261114/`.

- `crm-before.dump`: backup PostgreSQL trước thao tác recovery; 8.304.138 bytes.
- `deploy-before.env`: snapshot cấu hình riêng tư, không đưa vào Git/chat.
- `baseline.json`: hash các bản ghi đã accepted và danh sách receipt mục tiêu.
- `qa.log`, `verify.log`, `recovery-result.log`, `report-check.log`: bằng chứng QA/đối chiếu không ghi khách hàng hoặc khóa.
- `recover.py`, `finish.py`, `report_check.py`, `held-uuids.json`: artifact vận hành riêng tư; không dùng như API công khai.

Quyền file hạn chế cho chủ sở hữu. Không rollback DB sau recovery: có đơn tự nhiên đang tới. Nếu cần sửa tiếp, giữ receipt và audit, không restore đè backup làm mất đơn mới.
