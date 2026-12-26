# QA — Lịch Facebook 30 phút, 02/11/2026

Theo [ADR-0059](../../decisions/0059-interval-facebook-collection.md).

## Trạng thái trước thay đổi

Docker Desktop chưa chạy. Sau khi mở Docker, chỉ CRM worker/beat/reader tự khởi động; các dependency DB/Redis/ERP/backend/frontend thiếu restart policy. Lịch EDU tồn tại nhưng enabled=false, state=disabled, last_run_at=null; không có collection đang mở. Coverage mới nhất 26/10/2026. Không quy nguyên nhân chỉ cho việc tắt máy lúc 02:00.

## Thực hiện và kiểm chứng

- Backup CRM trước migration tại backups/interval-schedule-20261102/crm.dump. Migration 0019 additive đã chạy; không reset hoặc xóa đơn/snapshot.
- 63 kiểm thử backend trên PostgreSQL QA đạt, gồm schedule, collection, publication, scope và concurrency. Test hai lượt interval công bố thực tế qua code với đồng hồ giả/nguồn giả, không dùng browser. Đây không phải hai lượt Meta thật.
- 10 E2E báo cáo đạt: lịch daily tương thích, chọn interval, giữ bộ lọc, version không đổi không reload report, version đổi tự reload, manual refresh không gọi Meta, pause/resume và role gating. Screenshot desktop/mobile trong frontend/test-results. TypeScript/Vite build đạt; cảnh báo bundle lớn đã tồn tại.
- Docs checker và diff whitespace được chạy sau cập nhật. Không migration drift.
- EDU được bật interval bằng ScheduleView với automation context xác thực, version/audit, theo xác nhận người dùng trong chat. Các Team/lịch khác không tự bật. Lượt đầu do Beat tạo ngày 01–02/11, 126 tài khoản, không mở trình duyệt.
- Người dùng duyệt tiếp tục policy tháng 10 cho tháng 11. Tạo và commit qua PolicyView/PolicyCommitView với CEO context từ ERP: 126 account rules USD, 26.250 VND/USD, all_recognized, giữ inventory_complete cũ. Không đổi PHP, không tự chuyển VIT-only.
- Dịch vụ backend/worker/beat/frontend chạy image interval-schedule; dependency local có restart unless-stopped. Worker/Beat ERP có rewards-ranking-sync mỗi 30 giây.

## Chưa nghiệm thu

Lượt Meta thật đang collecting; tại mốc kiểm tra cuối 9/126 tài khoản fetched, chưa publication. Chưa hoàn tất hai lượt tự động thật và chưa đối chiếu tiền tháng 11 cuối kỳ với script/nguồn. Pipeline hiện chờ tối thiểu 20 giây giữa các tài khoản (126 account >42 phút chưa tính request), nên không hứa hoàn tất mỗi lượt trong 30 phút. Không tạo lượt chồng, không giảm cooldown để vượt quota.

Nghiệm thu còn lại: chờ đợt tự complete, kiểm coverage/outbox/Ads-Test; đợi lượt recent kế tiếp tự tạo và complete, xác minh Thống kê nhận version mới. Nếu nguồn token/quota/quyền bị chặn phải ghi đúng trạng thái, không coi lịch enabled là bằng chứng hoàn tất. Các chu kỳ dài vẫn chạy khi không có người đăng nhập miễn Docker hoạt động.

## Bổ sung sửa CPQC tháng 10
Backup riêng trước repair; user xác nhận 6 alias. Preview không xung đột, repair tạo snapshot thay thế và lần chạy lại trả 0 dòng cần sửa; số tiền và thời điểm nguồn giữ nguyên. Outbox được ERP tiêu thụ, cả Ads/Test tháng 10 lên cùng generation mới, không lỗi. Migration 0020 và 45 kiểm thử schedule/identity đạt; priority 01–31/10 xác định đúng khoảng thiếu 27–31/10, không thay collection tháng 11 đang chạy. Chưa nghiệm thu đủ 31 ngày tại mốc này: collection cũ còn collecting, backfill đã xếp ưu tiên bền trong DB. Một mã nhân sự đã nghỉ còn thiếu danh tính, giữ unassigned, không tự gán.

### Ưu tiên tháng 10 ngay
41 tests schedule/campaign đạt, gồm chặn defer khi chưa pause, bảo toàn payload và tự phục hồi sau priority. Backup tại backups/october-priority-20261102. Đã giữ 30 checkpoint tháng 11 và bắt đầu thực tế collection 27–31/10 cho 126 tài khoản. Chưa công bố tại thời điểm ghi nhận. Frontend build đạt: đổi Đủ 31 ngày thành Cả tháng (31 ngày), hiển thị số ngày CPQC có dữ liệu; đây là số ngày có quan sát, không khẳng định đủ tài khoản hoặc nhân sự.

### Tối ưu thời gian điều phối
Theo yêu cầu trực tiếp 02/11: bỏ nghỉ cố định 20 giây sau job ready; continuation được gửi sau khi nhả lease và commit. Giữ Beat recovery, pause/revision/cooldown, kiểm tra quyền và reader pacing nguyên trạng. 66 tests collection/schedule đạt trên PostgreSQL (SQLite 65 đạt, 1 concurrency skip). Image local collection-fast thay riêng collection module; không migration. Quan sát trước: khoảng 50 giây/tài khoản; sau: 23–28 giây/tài khoản, khoảng trống giữa checkpoint và lần tạo job tiếp theo dưới 0,2 giây. Đợt tháng 10 còn đang chạy; tốc độ cải thiện không phải bằng chứng đã lấy đủ hoặc đã công bố.
- Bổ sung: request reader từ 28 lên 128 giây, transport CRM tối đa 130 giây và hai verification của publication tối đa 150 giây. Hai request permission/data có thể chờ 60 giây mỗi request theo pacer mà không bị timeout giả. Không đổi pacer, usage thresholds, retry-after hoặc cooldown DB; cooldown đang lưu được giữ khi triển khai. Test đồng hồ giả xác minh hai lần chờ 60 giây vẫn hoàn tất và interval không giảm. 68 kiểm thử collection/schedule đạt trên PostgreSQL trước thay đổi timeout; chạy lại SQLite sau timeout đạt 67, 1 skip. 11 reader boundary tests đạt. Meta thật trả code 4 trong lúc chạy; vẫn chờ theo cooldown, chưa xác nhận đủ tháng.
- Kiểm chứng bản timeout cuối: 68/68 tests collection/schedule trên PostgreSQL, 16/16 reader tests trong container cô lập với chứng thư QA. Docs checker và diff check đạt. Tác vụ đối chiếu chỉ đọc một lần đang theo dõi ở tmp/october-cpqc/watch_verification.py: khi publication complete, kiểm 31 ngày × 126 tài khoản, raw × tỷ giá = report, CPQC từng UUID = Ads, và Ads/Test cùng generation mới. Kết quả ghi private verification-status.json / verification-result.json; chưa có kết quả đạt cuối kỳ tại thời điểm ghi tài liệu. Không tự resume pause, không gọi Meta, không sửa dữ liệu.
