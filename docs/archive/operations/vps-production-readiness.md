# Bàn giao VPS ERP–CRM

Theo [ADR-0069](../../decisions/0069-native-identity-vps-crm-access.md), kế hoạch được duyệt ngày 09/11/2026. Đã hiện thực và kiểm thử candidate local/staging; **chưa mở Internet, chưa đổi webhook hoặc chuyển lịch thật**. Hướng dẫn triển khai tại [runbook](../../../ops/vps/RUNBOOK.md).

| Hạng mục | Kết quả |
| --- | --- |
| Django native Identity, phiên 8 giờ/idle 30 phút, throttle, mật khẩu tạm | Đã hiện thực; unit/API và trình duyệt HTTPS QA đạt |
| CRM Team/Backoffice/CEO, liên hệ khách, giữ quyền ghi/secret | Đã hiện thực; read scope tách write scope, kiểm API ngoài Team/no-Team/đổi Team |
| Bridge ký ngắn hạn, purpose, chống replay, key rotation | Session/automation/ranking dùng khóa riêng; lỗi xác minh từ chối |
| Compose, Gunicorn, Caddy và frontend production | Build image riêng thành công; topology chỉ edge public; browser smoke đạt |
| Backup/restore | Script restic mã hóa 14 ngày/8 tuần và timer đã chuẩn bị; restore DB/media local đạt; kho ngoài VPS chưa được cấp |
| Tải native 100 phiên và nền giả lập | 30 phút, 66.273 request, 0 lỗi HTTP, p95 2,734 giây; không OOM |
| Cutover/rollback | Runbook giữ một nơi ghi và bảo toàn receipt; chưa thực hiện chuyển thật |

## Bằng chứng tải 09/11/2026

Project `mrerp-vps-qa` dùng database `qa_erp`/`qa_crm`, volume và mạng riêng; restore từ bản sao 07/11. Không gắn credential Meta/Webcake thật. 100 tài khoản QA khác nhau đăng nhập qua HTTP native, không mock danh tính. Các endpoint xác minh scope ERP theo từng request.

| API | Request ở mức 100 phiên | p95 |
| --- | ---: | ---: |
| Performance | 26.546 | 2,749 giây |
| Campaign report | 19.796 | 2,941 giây |
| Cost details | 13.259 | 2,882 giây |
| Session | 6.672 | 0,249 giây |

Thời gian mức 100 phiên: 1.803 giây; tổng 66.273 request, tất cả HTTP200. Nền giả lập cả lượt ramp và lượt chính: 385 lượt Facebook/77.000 dòng campaign, 1.155 đơn Webcake đã xử lý, 0 lỗi adapter. Regression riêng kiểm gửi lặp và lỗi phân trang/checkpoint; không suy ra việc Meta thật sẽ không rate-limit.

Trước tối ưu, ramp 25 phiên vượt 5 giây và harness dừng đúng. Đã defer JSON payload không dùng và cache ba báo cáo 15 giây, key ràng buộc quyền/bộ lọc/tham chiếu/tỷ giá. Không cache quyết định quyền; lỗi cache đọc DB. Không thay CPQC hoặc gọi nguồn khi lọc.

Dữ liệu đo: cùng Team EDU có khoảng 195.789 dòng campaign đã lưu trong clone; request đọc tháng 10. Think time 1–3 giây, hỗn hợp 40% performance/30% campaign/20% cost/10% session. Đây không phải 100 truy vấn nặng bắt đầu cùng một mili giây hoặc nghiệm thu mọi bộ lọc. Process API trong lượt tải dùng source mount; sau đó image đóng gói được kiểm trình duyệt riêng. Trong thời gian đo có một số kiểm thử/build local; không coi đây là máy benchmark độc quyền.

QA giới hạn CRM4CPU/768MiB, ERP1CPU/512MiB, DB2,5CPU/512MiB, nền0,4CPU/256MiB, Redis0,1CPU/64MiB; driver ngoài ngân sách ứng dụng. Peak CPU quan sát: CRM338%, ERP101%, DB155%. Không OOM. Production dành CRM2GiB/ERP1GiB và Redis cache riêng; giới hạn CPU là mức trần chia sẻ, không phải CPU được đặt riêng. Cấu hình mua mục tiêu vẫn **8vCPU/16GB/160GB NVMe**, phải đo lại trên VPS thật và theo dõi dung lượng tăng trưởng.

Giám sát app local: 342 mẫu, 3 lần kiểm tra không thành công rồi phục hồi; RAM Windows thấp nhất396MiB. Chưa đủ bằng chứng quy lỗi cho tải hoặc restart từ công việc khác. Không tuyên bố bài thử hoàn toàn không ảnh hưởng máy dùng chung.

## Kiểm tra chức năng và phục hồi

- 170 regression CRM trên PostgreSQL: đạt, gồm CPQC, scope, cookie/bridge, cache, campaign/collection/current-month/schedule, Webcake webhook và ranking.
- 34 kiểm thử ERP native/context/automation/mock regression đạt; bổ sung 6 kiểm thử Team (đổi Team, BO Leader write scope, accountant ngoài BO) đạt; suite security21 đạt. Sau khi phát hiện tài khoản native chưa có capability nghiệp vụ bị kẹt đổi mật khẩu, đã sửa quyền tự đổi mật khẩu (chỉ chính mình) và kiểm thử tài khoản không có group/capability: đạt.
- Trình duyệt HTTPS trên image production: login, bắt đổi mật khẩu, cùng phiên ERP–CRM, Secure/HttpOnly, CSRF, debug404 và logout thu hồi CRM: đạt. Chỉ tài khoản giả `isolated.browser` bị đổi mật khẩu trong QA.
- Database QA bị dừng: readiness503; bật lại:200 sau0,55giây, không restart API.
- Dump/restore mới, so count và hash từng hàng của toàn bộ70bảng ERP và40bảng CRM: khớp. Thời gian gồm fingerprint/dump/restore/fingerprint:16,75giây ERP và19,81giây CRM. Hash bao gồm UUID, password hash, tiền, coverage và lịch sử; không in dữ liệu hàng.
- Media:1file ERP và4file CRM, tổng92.607byte; archive/restore khớp SHA256. Đây là file có ở volume local, không bao gồm tài liệu Lark bên ngoài.
- 10 kiểm thử Node static server/careers đạt. Frontend lint exit0 (còn cảnh báo trong mã/bản build cũ), build đạt (cảnh báo bundle>500KB). Caddy validate, Compose production preflight và bash syntax backup đạt.
- OpenAPI ERP/CRM đã validate, không còn lỗi bỏ sót endpoint; CRM không còn warning, ERP còn6 cảnh báo tên enum được tự phân biệt. Bổ sung khai báo response JSON cho các endpoint động, dùng lại serializer giá/thiết lập hiện có và mô tả authentication Webcake/rewards. Các envelope JSON động không thay thế validation nghiệp vụ. Sau khai báo schema,65 kiểm thử CRM bổ sung đạt (2skip SQLite; regression PostgreSQL170 trước đó đạt).

Chi tiết riêng, không commit dữ liệu/credential: `tmp/vps-qa/results.json`, `background.json`, `browser-result.json`, `restore.json`, `media-restore.json`, `recovery.json`, log regression/build/schema. Không chuyển cookie QA hay database QA lên VPS.

## Chưa được tuyên bố hoàn tất ngoài VPS

Chưa có domain, VPS, kho backup ngoài máy hoặc credential triển khai: chưa kiểm TLS công khai, backup truyền/khôi phục từ kho ngoài VPS, RPO24h/RTO4h end-to-end, cảnh báo vận hành hay cutover Webcake thật. Restore local nhanh không thay thế các kiểm chứng này. Cần kiểm receipt watermark/replay và đơn phát sinh sau chuyển trước mở ghi; không giả định Webcake sẽ tự gửi lại.

Gói thay đổi không reset mật khẩu thật, không migrate database thật, không ghi lại chi phí/đơn thật và không bật polling Webcake. Local đang chạy chưa tự chuyển sang chế độ production; bật bằng release/config đã kiểm chứng trong đợt cutover riêng.

**Hạng mục tiếp theo cần nhắc:** cherry-picking một người/một ngày — Reload nguồn đã biết, lịch nền tìm nguồn mới. Chưa triển khai trong gói VPS/phân quyền này.

Môi trường QA đã dừng và xóa container/volume riêng sau lưu bằng chứng; hai file cookie/mật khẩu giả đã xóa. API phiên app local trả HTTP200 sau dọn. Docs checker263tài liệu và git diff --check đạt.
