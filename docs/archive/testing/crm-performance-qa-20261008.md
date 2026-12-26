# MRECRM — Theo dõi bán hàng và Hiệu suất, 08/10/2026

Phạm vi theo [ADR-0031](../../decisions/0031-crm-sales-performance.md), [yêu cầu CRM](../../product/crm-requirements.md) và [acceptance](../../testing/crm-acceptance.md). Các thay đổi local có sẵn được bảo toàn; không push hoặc triển khai VPS. Kết quả kỹ thuật không thay nghiệm thu nghiệp vụ của Leader.

## Chức năng bàn giao

| Phần | Kết quả |
|---|---|
| Theo dõi bán hàng | Bộ lọc và các chỉ số hiện có; thêm tổng hợp từng nhân sự, đơn chưa phân công và chi phí chung; mở danh sách đơn theo đúng scope |
| Hiệu suất tháng | Năm chỉ số từ tổng kết Excel được Leader/CEO xác nhận; mục tiêu, hoàn thành xả tồn, đồng hạng và dữ liệu thiếu |
| Nhập Excel | Mẫu có mã ERP và danh mục tham chiếu; preview lỗi/thay đổi, xác nhận toàn đợt, retry, version conflict và rollback |
| Mục tiêu | Leader chỉ current/future của Team; tháng đã kết thúc chỉ CEO; sửa phải có lý do, lưu trước/sau |
| Phân quyền | Ads đọc tổng hợp Team hiện tại; dữ liệu đơn/chi phí chi tiết giữ scope cá nhân, không có liên hệ khách hoặc file nguồn |
| Giao diện | Hai tab trong Thống kê; deep link, Back/Forward, mobile, Escape và trả focus sau cập nhật |

Các chỉ số xả tồn/giá vốn/lợi nhuận vẫn là số được nhập. Chưa có công thức tự tính từ Sheet gốc, chưa áp dụng mục tiêu 5%, chưa kết nối KPI ERP hoặc thưởng.

## Môi trường và dữ liệu

Compose project `mrecrm-qa`; database `mrerp_qa_crm` và `mrecrm_qa`, media/queue riêng. Frontend chỉ bind `127.0.0.1:4197`; ERP/CRM QA tại 8197/8198. Fixture từ chối database ngoài QA. Không dùng workbook HR thật.

Dữ liệu gồm ba Team, 60 nhân sự giả mang tên người Việt cùng các persona QA; giữ bộ 60 đơn từ baseline. Tổng kết có trường hợp đồng hạng, lợi nhuận âm, mục tiêu 0, giá trị thiếu và tỷ lệ vượt 100%. Tên trùng được phân biệt bằng mã nhân sự.

Mẫu và file giả được tạo trong `tmp/crm-qa/`: `MRECRM-performance-v1.xlsx`, `performance-ALPHA.xlsx`, `performance-BETA.xlsx`, `performance-GAMMA.xlsx`. Mã QA chỉ khớp môi trường QA; tải mẫu ngay trên ứng dụng để lấy mã nhân sự của database local đang dùng.

## Kiểm tra và cách chạy

- `python scripts/crm_qa.py prepare`: chuẩn bị stack và fixture QA có guard.
- `python scripts/crm_qa.py backend`: toàn bộ CRM và cầu nối ERP.
- `python scripts/crm_qa.py browser`: các luồng CRM trên trình duyệt thật.
- `node scripts/crm_performance_load.cjs`: 5 rồi 10 phiên QA đọc báo cáo trong lúc Leader nhập; cần file biến thể `performance-load.xlsx` chỉ chứa số giả.
- OpenAPI, Django check và migration drift chạy trong hai container QA; lint/build vào `tmp/crm-performance-build`, không ghi đè frontend debug/pilot.

## Kết quả kỹ thuật

- PostgreSQL CRM: **48 pass, 0 fail, 0 skip**, gồm cạnh tranh target/target và target/import. Cầu nối ERP: **7 pass** (đã nằm trong full ERP).
- Full backend ERP: **242 pass, 0 fail, 0 skip**; database test riêng.
- CRM E2E: **7 pass, 0 fail, 0 skip**; lượt cuối 32,7 giây, gồm hai bài hiệu suất mới và năm luồng CRM đã có.
- Frontend lint/build: exit 0; còn cảnh báo hooks và bundle trên 500 KB. Không đổi cấu hình để giấu cảnh báo.
- CRM OpenAPI validate: 0 lỗi/cảnh báo; ERP validate: 0 lỗi, 6 cảnh báo enum nghỉ phép đã có sẵn. Migration drift: không có thay đổi thiếu migration.

### Tải báo cáo và nhập đồng thời

Mỗi mức làm nóng 15 giây, đo 60 giây. Người đọc là các tài khoản Ads độc lập; Leader dùng phiên riêng nhập tổng kết 21 nhân sự, luân phiên hai file để thực sự cập nhật dữ liệu. Không chạy tải trên debug/pilot. Giới hạn phép đo này là local ngắn, chưa phải soak test hoặc SLA VPS.

| Phiên đọc | Lượt đọc | p50 đọc | p95 đọc | Đợt nhập | p95 preview + commit | Lỗi |
|---|---:|---:|---:|---:|---:|---:|
| 5 | 552 | 79,59 ms | 142,74 ms | 11 | 290,72 ms | 0 |
| 10 | 1.108 | 81,43 ms | 191,69 ms | 11 | 507,21 ms | 0 |

Tối đa một request đọc 2.017,20 ms. RAM backend ERP từ khoảng 76–81 MiB, CRM tăng từ 74 tới 124 MiB trong lượt đo; mẫu CPU quan sát được tối đa ERP 82%, CRM 3,5% (docker stats lấy mẫu, không phải CPU peak liên tục). Chi tiết riêng nằm trong `tmp/crm-qa/performance-load-results.json`; không có credential trong báo cáo.

## Lỗi đã phát hiện và sửa

| Lỗi | Nguyên nhân | Sửa và kiểm tra lại |
|---|---|---|
| Tổng hợp theo nhân sự lỗi Django | Alias `value` trùng tên field khi annotate | Đổi alias nội bộ; kiểm tra tổng bảng và đơn nhiều sản phẩm |
| Tên trùng gây chọn nhầm dòng | Accessible label chỉ có tên người | Thêm mã ERP vào label; E2E chọn đúng UUID/mã |
| Escape không trả focus sau lưu mục tiêu | Refresh thay phần tử mở drawer | Lưu UUID dòng, trả focus vào phần tử mới sau khi tải xong; E2E kiểm tra focus |

## Bàn giao local

- ERP debug/MRECRM: `http://localhost:4173/crm/reports`; chọn tab Theo dõi bán hàng hoặc Xếp hạng & hiệu suất.
- Ảnh kiểm tra desktop/mobile và chi tiết: `.impeccable/review/crm-performance/` (dữ liệu giả).
- Gói mẫu QA: `tmp/crm-qa/MRECRM-hieu-suat-mau-3-team.zip`; hướng dẫn bên trong phân biệt mã QA với mã local thật.
- Sao lưu riêng trước cập nhật: `backups/crm-performance-20261008T081043Z/`, gồm DB ERP/CRM, media và manifest SHA256. File backup private, không đưa Git.
- Frontend local đã rebuild và chạy cùng backend/worker/Beat ERP/CRM; smoke `/crm/reports?tab=performance` và session trả 200, API chưa đăng nhập trả 403. Pilot không rebuild.
- Surface brief đã ghi theo giao diện thực tế; review độc lập kết luận ship, không có material fix.
- Source Excel vẫn private và hết hạn sau 90 ngày; tổng kết, mục tiêu và audit giữ lại.

## Trạng thái nghiệm thu

Đã hiện thực và kiểm chứng kỹ thuật local; kiểm tra giao diện độc lập Impeccable kết luận **ship**, không có material fix. Đã sao lưu DB và media ERP/CRM trước migration bổ sung; không reset hoặc seed debug/pilot. Database debug có hai migration Identity đã được duyệt từ đợt trước chưa áp dụng; chúng đã được áp dụng cùng migration CRM 0003, đều bổ sung schema và không reset tài khoản. Nghiệm thu nghiệp vụ của Leader vẫn chờ; bridge phiên hiện chỉ dùng development/test, không phải SSO production.
