# Vận hành Identity pilot local

**Đã chốt phạm vi:** [ADR-0030](../../decisions/0030-keycloak-local-pilot.md). Không deploy VPS/Internet. Debug hiện tại giữ nguyên.

Pilot: ERP `http://127.0.0.1:4193`, Keycloak `http://127.0.0.1:8083`; database/queue/media/secret/cookie riêng. Launcher và công cụ pilot phải từ chối project/database ngoài allowlist pilot. Không dùng seed_demo hoặc reset DB local hiện tại.

Account do công ty cấp qua quyền People hiện hành. Chưa SMTP/quên mật khẩu qua email; HR/CEO hoặc Leader đúng scope reset mật khẩu tạm. Người dùng đổi mật khẩu tại Keycloak. Khóa account có hiệu lực tại ERP ngay; nếu Identity lỗi, theo dõi đồng bộ và retry, không bật mock để vượt lỗi.

## Bật và tắt

Mở Docker Desktop, double-click `start-identity-pilot.bat` ở root. Lần đầu tải image và cấp dữ liệu giả; các lần sau không reset password. Launcher chỉ điều khiển project `mrerp-identity-pilot`. Debug dùng launcher cũ; cả hai chạy đồng thời.

Tại root, có thể chạy:

```powershell
.venv/Scripts/python.exe scripts/identity_pilot.py start
.venv/Scripts/python.exe scripts/identity_pilot.py status
.venv/Scripts/python.exe scripts/identity_pilot.py stop
```

Secret được sinh vào `.env.identity-pilot` (Git ignore). Không chia sẻ file này. ERP và CRM có cookie, database, credential, media, Redis riêng; DB/Redis không publish port. Base image pilot pin digest, Keycloak/PostgreSQL/Redis pin phiên bản; frontend dùng package-lock.

Mật khẩu tạm ban đầu của dữ liệu giả ở `tmp/identity-pilot/credentials.json`. File này không đổi khi người dùng tự đổi password; không coi nó là kho password hiện tại. Công cụ kiểm thử riêng có thể lưu mật khẩu **của tài khoản giả đã đổi khi test** ở `tmp/identity-pilot/current-credentials.json`; không đưa file này vào Git/ảnh/báo cáo. Account: `ceo.pilot`, `hr.pilot`, `leader.pilot`, `staff.pilot`, `other.pilot`; thêm account khóa/nghỉ việc và Staff phục vụ đo tải. Có Employee chưa cấp tài khoản. Không dùng dữ liệu này làm tài khoản nhân sự thật.

## Thao tác tài khoản

1. CEO/HR vào Nhân sự → chọn hồ sơ → Cấp tài khoản. Đưa username/password tạm cho đúng người; ERP chỉ trả password một lần.
2. Người dùng bấm **Đăng nhập bằng tài khoản công ty**, nhập tại trang Keycloak và đổi password lần đầu. ERP không nhận password nhập trên trang đó.
3. Hồ sơ của tôi → Đổi mật khẩu mở Keycloak. Không có tự đăng ký/quên password qua email.
4. Quên password: CEO/HR hoặc Leader đúng Team dùng Reset. Phiên cũ bị thu hồi; người dùng đổi password tạm ở lần đăng nhập tiếp theo.
5. Khóa/nghỉ việc: ERP chặn ngay; nếu đồng bộ lỗi, hồ sơ hiện **Cần thử lại**. CEO/HR dùng Thử lại đồng bộ; worker tự thử lại yêu cầu khóa mỗi phút. Mở lại chỉ thành công sau xác nhận từ Keycloak.
6. Đăng xuất kết thúc ERP ngay và thu hồi các phiên Keycloak của tài khoản trên mọi tab/thiết bị pilot. Nếu Keycloak lỗi, giao diện báo rõ phần Identity chưa hoàn tất. Đợi dịch vụ phục hồi rồi đăng nhập/đăng xuất lại để thu hồi đầy đủ.

`Idempotency-Key` giúp retry cùng account command không thực thi hai lần. Password tạm đã trả không được truy xuất lại; mất response thì dùng reset mới. Không chỉnh issuer/subject để ghép tài khoản trùng tên.

## Backup và diễn tập khôi phục

```powershell
.venv/Scripts/python.exe scripts/identity_pilot_backup.py snapshot
.venv/Scripts/python.exe scripts/identity_pilot_backup.py restore-drill
```

Snapshot tạm dừng **các dịch vụ pilot ghi dữ liệu**, giữ debug chạy; lưu ba DB ERP/CRM/Keycloak, hai media và cấu hình/credential giả vào `tmp/identity-pilot/backups/`. Manifest SHA-256 kiểm toàn vẹn. Snapshot có secret, cần giữ riêng và không đưa Git.

`restore-drill` tạo snapshot mới rồi khôi phục vào project `mrerp-identity-restore` có volume/network riêng. Pilot tạm dừng khi restore dùng cùng cổng/issuer loopback; sau kiểm tra sẽ dừng restore và bật lại pilot kể cả khi bài test lỗi. Không dùng `down -v` hoặc thao tác DB debug. Dữ liệu restore được giữ lại để điều tra. Có thể dùng `--snapshot <thư-mục-snapshot>` trong thư mục backup pilot để kiểm bản trước.

Để kiểm login và file sau restore, chạy `node scripts/identity-browser-check.mjs` trước snapshot nhằm tạo tài liệu PDF giả và lưu metadata kiểm SHA-256. Restore cần tài khoản CEO giả có password tương ứng thời điểm snapshot trong file credential test riêng. Không tự reset password khi restore lỗi.

Đây là backup/restore trên cùng máy, chưa có backup ngoài máy hoặc SLA/RPO/RTO production. Rollback bằng snapshot riêng sau kiểm tra; không bật mock trên dữ liệu pilot để vượt lỗi.
