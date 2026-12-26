# Đồng bộ bảng xếp hạng — kiểm thử 23/10/2026

## Nút cập nhật Thống kê — bổ sung 23/10/2026

Đã đưa **Lấy dữ liệu mới** ra thanh công cụ nguồn API và thêm **Làm mới** báo cáo. Chỉ overlay ba file frontend lên image local đang chạy; không migration hoặc thay dữ liệu nguồn. Image trước giữ tại `mrerp-frontend:before-report-refresh-20261023`, image mới `mrerp-frontend:report-refresh-20261023`.

Năm kiểm thử Playwright trên frontend QA riêng, chặn toàn bộ API bằng fixture, đã qua: lấy đúng Team/kỳ; khóa chạy trùng; công bố ready và tải lại báo cáo khi panel đóng; lỗi ngoài panel/thử lại; giữ bộ lọc khi Làm mới và không bắt đầu collection; Team thiếu/nguồn Sheet/vai trò Kế toán; snapshot polling và quyền bị thu hồi. Kiểm tra desktop 1440px và mobile 390px không tràn trang. TypeScript và build đạt; lint không có lỗi, còn cảnh báo effect đã có trước thay đổi.

Bản local HTTP 200, thấy hai nút khi chọn API trực tiếp; nút Làm mới hoạt động với cùng URL/bộ lọc. Đồng bộ nền vẫn bật: cursor 2, snapshot tháng 10 generation 2, Ads/Test cùng generation 2 và không lỗi. Luồng sự kiện sau công bố ở phần dưới giữ nguyên. Không gọi lấy Meta thật để kiểm thử nút.

## Trạng thái

Bổ sung sửa theo phản hồi dữ liệu dừng ngày 15: 21 kiểm thử collection trên database SQLite cô lập và 5 Playwright trên frontend QA đạt. GET tiến độ ưu tiên đợt mở của cùng actor/Team khi xem kỳ rộng hơn, không lộ UUID/tiến độ người khác; lịch sử hoàn tất vẫn khớp kỳ. Giao diện hiển thị kỳ đợt, chặn chạy trùng và tự công bố khi ready ngay cả trong view cả tháng. Chỉ overlay API GET và phần hiển thị, giữ nguyên worker/checkpoint và không migration. Tag rollback: `before-collection-progress-20261023` trên frontend/CRM backend.

Kiểm chứng vận hành sau sửa: đợt 16–22/10 đã đủ 126/126 nguồn và công bố thành công qua phiên Leader hiện hành lúc 14:12 ngày 23/10. Coverage Facebook lên 22/10; worker ERP tự đọc cursor 128 và đưa cả Ads/Test lên generation 4, không lỗi. Đã khởi tạo đợt riêng ngày 23/10 bằng nút giao diện, chốt đúng ngày cho cả 126 tài khoản; tại thời điểm ghi nhận vẫn đang thu thập, chưa tuyên bố có số ngày 23. Doanh số/số đơn Sheet giữ nguyên nguồn đã nhập, không được suy từ Facebook.

Người dùng đã duyệt và yêu cầu bật local theo [ADR-0049](../../decisions/0049-ranking-publication-sync.md). Đã phát hành trên stack local, áp dụng migration CRM 0014 / rewards 0004 và bật Beat mỗi 30 giây. Không phát hành thay đổi lên VPS trong đợt này.

Quyền CRM đã cập nhật trên local theo xác nhận trực tiếp: một CEO toàn công ty, bảy Leader theo TeamLeadership của sáu Team. Không đổi quyền ERP hoặc cấp quyền CRM toàn công ty cho Leader. Đã sao lưu database trước cập nhật, đọc được archive và restore thành công vào PostgreSQL riêng; bản sao trước thao tác có 77 Employee và một CRMAccessGrant. Sau thao tác, context từng tài khoản đã được kiểm tra lại; dữ liệu audit ghi nhận thao tác cấp quyền được chủ sản phẩm cho phép.

## Kết quả

- CRM: 101 kiểm thử trên PostgreSQL riêng, gồm publication, chữ ký service, xếp hạng, Sheet, CPQC, collection và campaign — đạt.
- ERP: 20 kiểm thử trên PostgreSQL riêng, gồm snapshot, giữ dữ liệu khi nguồn lỗi, retry/backoff, lease, quyền Employee/account và CRM bridge — đạt.
- Trình duyệt: sáu kịch bản Playwright qua Vite riêng — đạt; bao gồm tự cập nhật 30 giây, quay lại cửa sổ, giữ kết quả khi lỗi, Làm mới, không ghi đè kết quả vừa làm mới bằng cache cũ, thu hồi quyền và hai tab độc lập. Sau tinh chỉnh state theo bộ lọc, chạy lại hai kịch bản bảng hạng — đạt.
- Hai migration khớp model qua `makemigrations --check --dry-run`.
- TypeScript kiểm tra thành công; đã xem ảnh desktop/mobile. Không đổi cấu trúc hai tab.
- `scripts/check_docs.py` và `git diff --check` đạt tại thời điểm kiểm tra.

Đã kiểm chứng luồng nền thật và phát lại thông báo của một kỳ Sheet đã công bố, không thay số liệu: cursor/generation tăng từ 1 lên 2, Ads và Test cùng xử lý thành công qua Beat/worker mà không gọi task thủ công. Ads khớp nguyên projection CRM ở cả hai cách sắp xếp (6 nhân sự EDU); Test khớp projection Kanban (5 nhân sự, 7 mã, 0 chờ xác nhận). CEO/Leader/Staff đọc được snapshot; anonymous bị từ chối, POST snapshot bị từ chối và Staff không được mở CRM context. Đã kiểm tra cả hai nút Làm mới trên giao diện local. Chưa triển khai lịch lấy Meta 02:00 trong thay đổi này; hook đặt tại bước công bố thành công để các luồng công bố dùng chung.

## Khảo sát nguồn Team

CRM local chỉ có một kết nối Facebook gắn EDU, với 126 tài khoản USD; hai quy tắc CPQC đã công bố cũng thuộc EDU. Dữ liệu doanh số tháng 10 đã nhập là EDU. Một nguồn Sheet khác thuộc UUID Team mẫu cũ, không phải một trong sáu Team hiện tại.

Sáu nhân sự đã nhận diện trong snapshot campaign khớp UUID ERP hiện có, dù campaign vẫn dùng mã cũ. Không tự ghép các campaign còn lại dựa trên tên hoặc Team hiện tại. Tên tài khoản có TH/THAOVIT chưa đủ chứng minh nguồn Thái Lan/Malaysia.

Các workbook CRM/quản trị và báo cáo tổng hợp khảo sát trên máy là mô tả cấu trúc hoặc dữ liệu mẫu; chưa tìm thấy nguồn doanh số thật cho năm Team còn lại. Chưa tạo kết nối, sao chép CPQC/Sheet EDU hay điền 0 cho các Team đó. Chi tiết khảo sát nằm trong `tmp/` local, không đưa dữ liệu cá nhân/tài khoản vào tài liệu Git.

## Phát hành và sao lưu

Mỗi dịch vụ được đóng gói từ đúng image đang chạy, chỉ thêm các file thuộc phạm vi này; không build toàn bộ working tree đang có thay đổi khác. Cả sáu image Python qua `manage.py check`; 12 kiểm thử mới chạy lại trực tiếp trên image API phát hành đều đạt. Frontend build thành công. Khóa ký riêng được tạo ngoài Git và chỉ mount tới đúng dịch vụ. `.env` local bật cờ đồng bộ; launcher hiện tại giữ cấu hình khi khởi động lại.

Backup local trước migration: `backups/ranking-sync-20261023T063953Z` (ERP/CRM, có SHA256 và restore_verified trong manifest). Hai archive phục hồi thành công vào PostgreSQL cách ly. Image trước/sau và vị trí backup được ghi ở `tmp/ranking-sync-release/deployment-manifest.json`; ảnh đối chiếu UI ở `tmp/ranking-sync-live.png`. Không đưa bản sao dữ liệu hoặc khóa vào Git. Xem [hướng dẫn vận hành](../../operations/ranking-sync-local.md).
