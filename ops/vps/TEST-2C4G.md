# VPS thử 2 CPU / 4 GB — 10/11/2026

**Cập nhật Facebook được duyệt 10/11:** dùng thêm `compose.facebook-vps.yaml` cuối danh sách overlay theo [ADR-0072](../../docs/decisions/0072-facebook-sync-vps-single-owner.md). Facebook reader/CRM worker/beat đã được tách khỏi nhóm bị tắt trên VPS; local ba dịch vụ này phải tắt. Các giới hạn dịch vụ khác bên dưới vẫn áp dụng. Xem [runbook](../../docs/operations/facebook-vps.md).

Người dùng cho phép chuẩn bị cấu hình VPS trống để thử bằng page giả; giữ nguyên local.
Đã mở ứng dụng HTTPS trên VPS thử; chưa đổi URL Webcake, chưa nghiệm thu tải VPS.
Kế thừa [ADR-0069](../../docs/decisions/0069-native-identity-vps-crm-access.md) và
[runbook](RUNBOOK.md); không thay cấu hình máy lớn hoặc đưa ASSETCONTROL/Kanban lên máy này.

## Cấu hình

Áp dụng lần lượt: compose.yaml, compose.crm.yaml, compose.webcake-test.yaml,
compose.vps-candidate.yaml, compose.vps-production.yaml, compose.vps-test-2c4g.yaml.
Chỉ chạy trong thư mục release riêng trên VPS, project `mrerp-vps-test`.
Không chạy chuỗi này trong thư mục local hiện tại. Không dùng `--profile '*'` khi khởi động.

## Tiến độ triển khai 10/11/2026

- Người dùng đã duyệt cài Docker, khóa SSH triển khai riêng và quyền Docker cho admin.
- Docker Engine/Compose đã cài; kết nối SSH bằng khóa riêng hoạt động.
- Ba image ERP, CRM, frontend `test-20261110` đã build và nạp vào VPS. Database,
  Redis, API, frontend và edge thuộc project thử đã chạy; healthcheck đạt.
- Người dùng đã xác nhận riêng cho phép chuyển database/media. Bản sao được truyền
  qua SSH, checksum SHA256 khớp trước restore; hai database restore thành công,
  không có migration còn thiếu. Local không bị dừng hoặc sửa dữ liệu.
- So hash toàn bộ bảng trước cô lập tích hợp: ERP 68/70 bảng khớp với local;
  CRM 34/40 bảng khớp. Khác biệt nằm ở bảng tiến độ/publication/coverage/ranking
  được local tiếp tục cập nhật sau dump; không tuyên bố hai thời điểm khớp toàn bộ.
  Bảng nhân sự, Team, tài khoản, đơn hàng và receipt khớp hash.
- Chỉ trên bản sao VPS: tắt 12 credential Webcake cá nhân và 1 lịch nguồn,
  ghi audit `deployment.isolate_vps_test`; không đổi quyết định hoặc tiền đơn cũ.
- `https://crm.hdglab1131.online/` và `/crm/reports` trả200; màn hình đăng nhập
  native đã kiểm tra bằng trình duyệt. TLS1.3 và chứng chỉ đúng tên miền được xác minh.
  Chưa đăng nhập đọc đơn trả403; đường nội bộ/debug/ranking-sync trả404 tại edge;
  POST webhook không khóa trả401. Caddy dùng `route` để chặn nội bộ trước proxy.
- Mật khẩu/hash tài khoản giữ nguyên; chưa nghiệm thu phiên đăng nhập của người dùng
  hoặc luồng đơn Webcake thật trên VPS. Worker, scheduler, reader và webhook thử
  chưa bật. Không dùng kết quả HTTP200 frontend để tuyên bố webhook đã hoạt động.
- Mẫu RAM sau khởi động khoảng549MiB cho10container, đĩa còn34GiB; chưa phải bài tải.
Compose phải hỗ trợ `!reset` và `!override`; preflight sẽ kiểm parser trước khi chạy.

| Thành phần | Trần RAM MiB |
| --- | ---: |
| PostgreSQL ERP / CRM | 384 / 512 |
| API ERP / CRM, mỗi API 1 Gunicorn worker, 2 threads | 384 / 640 |
| Frontend | 192 |
| Redis ERP / CRM / cache báo cáo | 96 / 96 / 128 |
| Caddy / gateway Webcake | 128 / 64 |
| Worker Webcake (chỉ bật sau kiểm tra) | 384 |

Tổng trần container khi bật webhook worker: 3008 MiB. Phần còn lại dành cho hệ điều hành,
Docker và dự phòng; đây không phải số đo RAM thực tế hoặc cam kết không OOM.
CPU là trần chia sẻ, không phải tài nguyên được đặt riêng. Không chạy build, bài tải và app
trên cùng VPS cùng lúc. Hàng đợi Redis dùng noeviction; cache riêng mới được phép đẩy dữ liệu cũ.
Log bounded theo candidate; kiểm tra tăng trưởng DB/media/log trước chạy dài ngày.

Mặc định ERP/CRM worker chung, Beat, reader Facebook và tunnel đều không chạy.
Profile `webhook-test` chỉ bật vòng xử lý inbox Webcake. Không bật `disabled-vps-test`.
Lịch và tích hợp nền chưa nghiệm thu ở bản thử này. Giữ scheduler local nguyên trạng;
không gắn credential Meta hoặc Kanban thật vào VPS thử.

## Webhook page giả — cập nhật 10/11/2026

Đã cho phép shared EDU trong CRM_ENV=production **chỉ khi** có file giới hạn
`WEBCAKE_PAGE_ACCESS_FILE=/run/webcake-test/page-access.json` hợp lệ và bật.
File kiểm Team UUID, Page ID và mã Ads; worker kiểm lại trước xử lý. File thiếu/hỏng,
page ngoài danh sách, sai Ads hoặc legacy mode đều fail-closed. Không bật debug.

VPS dùng bản sao cấu hình thử EDU hiện có; giữ nguyên secret local và không đổi cấu hình
Webcake cũ. Tạo cấu hình Webcake riêng `CRM EDU VPS TEST`, POST HTTPS cố định
`https://crm.hdglab1131.online/api/v1/crm/webcake-test/receive/`. Chỉ gắn page thử được duyệt.
Khóa thử dùng lại không có quyền đọc CRM; page boundary phía VPS giới hạn riêng hai page.
Đây không phải bật webhook toàn công ty. Không có tab quản trị kết nối mới.

Worker chạy UID/GID của chủ file cấu hình (mặc định1001:1001), file khóa vẫn0600.
Image phải để mã Python đọc được bởi UID này; không nới quyền đọc khóa để chữa lỗi code.
Backend và worker dùng cùng image CRM; automation-context có khóa riêng và chỉ ở mạng nội bộ.

### Bật/tắt page đã cấp

File host: `config-private/webcake-test/page-access.json`, ngoài Git. Thay đổi được đọc
lại, không cần restart. Operator dùng script dưới đây với phiên bản hiện tại và lý do:

```text
python3 scripts/configure_webcake_pages.py --file config-private/webcake-test/page-access.json --page-id a6605d11-3e17-4887-a620-ef219ded72fa --ads-code LINHTX --enabled false --version 1 --reason "Tạm ngừng page thử"
```

Script khóa ghi, kiểm version, lưu bản `.vN`, thay file nguyên tử và ghi last_change.
Bật lại dùng enabled=true và version mới. Không xóa inbox/đơn đã có. Page mới còn phải
thuộc phạm vi pilot/registry kết nối đã cấp; thêm file này không tự mở quyền Team hoặc
chuyển chủ page. Mở rộng page/nhân sự ngoài phạm vi nghiệm thu cần kiểm quyền và mapping.

Kết quả thực tế: [QA VPS webhook](../../docs/testing/webcake-vps-qa-20261110.md).

## Các bước trước khi mở VPS thử

1. Lấy IPv4 public, OS/version/architecture, dung lượng đĩa, tài khoản và cổng SSH.
   Xác minh SSH host fingerprint qua console nhà cung cấp; dùng khóa SSH riêng.
2. Tạo subdomain riêng, ví dụ erp-test.tenmiencuaban.vn. Tạo A record trỏ IPv4 VPS;
   không đổi DNS của website đang chạy. Không thêm AAAA nếu chưa xác minh IPv6.
   Nếu dùng Cloudflare, ban đầu để DNS only. Không bắt buộc chuyển nameserver sang Cloudflare.
3. Cho phép 80/443 public, SSH theo IP quản trị nếu có; không public PostgreSQL/Redis/API.
   Giữ console nhà cung cấp hoạt động khi chỉnh firewall để tránh mất đường SSH.
4. Build/pin release ở máy build; chuyển image đã kiểm thử. Không copy toàn bộ repo bẩn,
   `.env`, `.secrets`, config-private, cookie hoặc dữ liệu QA lên VPS bằng một lệnh đệ quy.
5. Tạo env riêng từ test-2c4g.env.example, mật khẩu DB/SECRET_KEY mới, quyền file 0600.
   Tạo các key session/automation riêng theo RUNBOOK. Kiểm kê mount cấu hình và static JD.
   Mount kế thừa là đường dẫn tương đối trong release VPS, không trỏ vào dữ liệu local.
6. Restore bản sao ERP/CRM/media vào volume thuộc project thử. Giữ UUID và tiền lịch sử.
   Đối chiếu count/hash/tổng tiền; không restore đè DB local. Chặn tác vụ tích hợp thật.
   Trước bật worker, cô lập các receipt cũ còn pending trong bản sao bằng quy trình có audit;
   không để vòng xử lý thử vô tình công bố lại hàng chờ lịch sử.
7. Kiểm kê credential trong bản sao; chỉ bật các kết nối thử được duyệt. Cấu hình thử dùng
   lại khóa EDU đã xác thực, thêm page boundary bắt buộc như phần trên. Các kết nối khác
   giữ tắt; page thật bị từ chối, không ghi doanh số. Không thao tác page thật.
8. Hoàn thiện điểm chặn shared EDU ở trên; chạy regression rồi mới mở nhận webhook thử.
   Caddy chuyển endpoint receive qua gateway hiện có 5r/s, burst100; excess429 không phải
   đã nhận bền vững. Sau reverse proxy, giới hạn theo IP gateway có thể thành giới hạn chung;
   không tuyên bố mức này đủ tải công ty hoặc Webcake chắc chắn giao lại.
9. Chỉ sau preflight/restore/quyền đạt mới bật profile webhook-test. Khi chưa có worker,
   endpoint có thể lưu inbox nhưng chưa công bố; không gửi thử trước khi worker healthy.

Lệnh kiểm tra cấu hình tại máy chuẩn bị (không chạy container, dùng giá trị giả, không đọc .env):

```text
python scripts/check_vps_test_2c4g.py
```

Tại VPS, luôn chỉ định `--env-file /etc/mrerp-test/deploy.env`, `-p mrerp-vps-test` và đủ
sáu file theo thứ tự trên. Kiểm `config --quiet` trước `up`; output config đầy đủ chứa secret,
không dán vào chat hoặc commit. Không chạy migration tự động khi restart.
Không cung cấp lệnh bật Internet một bước trước các cổng kiểm tra này.

## Nghiệm thu và quay lại

- Native login, không debug selector; CEO đủ 6 Team; account ngoài Team/khóa/nghỉ việc bị chặn.
- Page giả của ít nhất 3 tài khoản Webcake, cùng API thử: mã Ads đúng người/ngày;
  699+80 PHP = 310042 VND và 1199+0 PHP = 477202 VND theo tỷ giá398.
- Webhook thật, replay kỹ thuật và gửi lại từ Webcake báo riêng; đếm theo page+order ID,
  không tăng trùng. Blacklist/nghi trùng vẫn giữ quyết định.
- Bảng tự cập nhật không bấm Làm mới; ghi thời gian nhận, xử lý và hiển thị.
- Restart API/worker/VPS, kiểm dữ liệu, backlog và cấu hình không mất.
- Đo 5/10/20 phiên với job nền giới hạn trước tăng tải; không cam kết100 phiên.
- Backup ngoài VPS và restore thử trước xem đây là nơi ghi nghiệp vụ.
- Local không bị thay đổi. Rollback bản thử bằng image tương thích; không restore đè đơn
  mới, không dùng `down -v`. Chưa chuyển luồng page thật hoặc scheduler thật.

## Cập nhật được duyệt: mở Webcake cho Team EDU — 10/11/2026

Xác nhận trực tiếp “Mở cho Team EDU” thay giới hạn hai page thử trong các bước trên cho Webcake. Cấu hình page-access dùng `mode=team`, Team UUID từ cấu hình riêng; mặc định thiếu mode vẫn chỉ nhận allowlist page. API key, page identity, mã Ads duy nhất, quyền sở hữu và employment ERP vẫn được kiểm tra. Không mở Team khác hoặc tự xử lý lại inbox lịch sử đã cô lập.

Màn hình `/crm/webcake` đã triển khai: chọn nhân sự → Gắn page mới → chọn API có sẵn → lấy URL/header và mã Ads (nếu dùng API Team). Trong Webcake, chọn cấu hình có cùng URL/header cho page tương ứng. Tên cấu hình trên hai hệ thống có thể khác nhau. Không tự chuyển các page đang trỏ local. Kiểm tra kết nối chỉ đọc bằng chứng đã nhận, không gửi đơn hoặc gọi URL page.

VPS đã bật lại kết nối EDU hợp lệ; dữ liệu tiền và binding cũ giữ nguyên. Mốc báo cáo nhân sự mới là 10/11/2026. Backup trước đổi và hash đối chiếu được ghi trong [biên bản nghiệm thu](../../docs/testing/webcake-management-qa-20261110.md). Không rollback bằng restore database cũ đè đơn phát sinh.

Vận hành dùng wrapper `./dc` hiện hành trong release để giữ đầy đủ overlay, gồm overlay Facebook VPS từ đợt chuyển riêng. Không thay wrapper bằng danh sách sáu file cũ, không chạy `up` toàn stack khi chỉ cập nhật Webcake, không bật lại Facebook local. Bản mở rộng Team này không chứng minh VPS 2 vCPU/4 GB đủ tải 100 người hoặc đã có backup ngoài VPS.

Tham khảo DNS/HTTPS chính thức: [DNS A record](https://www.cloudflare.com/learning/dns/dns-records/dns-a-record/),
[Caddy HTTPS](https://caddyserver.com/docs/quick-starts/https).
