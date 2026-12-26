# Chuẩn bị pilot MRERP trên local

## File bảng công ba tháng — ADR-0027

Backup DB/media trước migration 0010 và chạy dry-run trước lần dọn đầu. Rebuild backend/worker/beat/frontend, tạm dừng writer, migrate bằng image mới, rồi recreate writer/frontend. Kiểm `docker compose exec -T backend python manage.py purge_attendance_sources --dry-run`; nếu không có failed, chạy bỏ --dry-run để dọn nguồn hết hạn theo chính sách đã duyệt. Beat gọi worker hàng ngày, tối đa 500 publication/lượt.

File có hạn ba tháng lịch từ ngày đăng (draft từ ngày tạo). API chặn nguồn quá hạn ngay; worker unlink nguồn và gỡ cache bảng Excel, giữ số công/snapshot/metadata/version. Chỉ namespace attendance-team, không dọn CV/tài liệu/backup; nguồn dùng chung còn sống được giữ. `refresh_team_board_previews` bỏ qua nguồn hết hạn. Rollback giữ schema; nguồn đã dọn chỉ phục hồi từ backup DB/media cùng mốc. Snapshot này không thay backup ngoài máy hoặc retention production.

Đã thực hiện local 06/10: snapshot backups/local-20261006T043741Z-77df4a0c trước migration 0010, rồi rebuild/recreate backend/worker/beat/frontend. Dry-run và chạy thật cùng báo expired/purged/failed = 0; chưa có nguồn quá hạn. Giữ số bản ghi của 48 bảng nghiệp vụ và 62 file media so với snapshot; 119 Employee, 1.800 AttendanceRecord và 5 Publication không đổi. Worker đăng ký leave_domain.purge_expired_sources, Beat có lịch 86.400 giây; sáu dịch vụ chạy, không migration chờ, frontend HTTP 200. Snapshot đợt này chưa diễn tập khôi phục. HR vào Bảng công, chọn đúng kỳ ảnh hiện tại rồi Thay ảnh; ảnh tháng cũ trong Cả tháng cũng có thao tác này.

**Giao diện hiện hành 06/10:** [ADR-0026](../../decisions/0026-weekly-images-monthly-excel.md) thêm ảnh theo tuần, Excel cả tháng; hướng dùng và migration mới ở Bảng công theo kỳ dưới đây, các luồng cũ giữ để tham chiếu lịch sử.

## Bảng công theo kỳ — 06/10/2026

Nghỉ & Công → Bảng công → Team/tháng/Kỳ xem. Với tuần/Đầu tháng, HR chọn Đăng ảnh tuần → PNG/JPG tối đa 10 MB → kiểm đúng Team/khoảng ngày → Đăng bảng công. Với Cả tháng, chọn Nhập Excel tháng → XLSX → Xem trước → ghép mã/chọn thay thế ngày cũ nếu cần → Đăng bảng công. Chỉ mẫu Chi Tiet được hỗ trợ ghi công; ngoài mẫu giữ nguồn và thông báo không cập nhật. Ảnh chỉ là thông báo công cho Team.

HR bấm Thay ảnh trên ảnh mới nhất của kỳ, kiểm ảnh mới rồi Lưu thay đổi. Ảnh trước vẫn hiện đến khi lưu; Hủy/Quay lại không phát hành. Lịch sử chỉ những lần HR đăng cùng Team/tháng/kỳ. Nhân sự/Leader chọn kỳ để xem, không có nút đăng. Đơn của tôi giữ xin nghỉ, Leader giữ Cần duyệt; không còn tab lịch nghỉ.

Trước migration 0009: snapshot DB/media bằng local_ops; build backend/worker/beat/frontend; tạm dừng writer, migrate bằng image backend mới, rồi recreate writer/frontend. Không seed lại/đổi mật khẩu. Board cũ mặc định month, giữ nguyên bản/file/version; ảnh tháng cũ không tự đổi thành tuần. Rollback giữ schema; không reverse 0009 khi có nhiều kỳ cùng Team/tháng, app rollback phải hiểu period hoặc phục hồi DB/media cùng mốc. Chưa deploy VPS.

Đã thực hiện local ngày 06/10: snapshot `backups/local-20261006T033744Z-e8c8fb12` trước migration 0009, sau đó rebuild/recreate các dịch vụ. `local_ops.py check` báo PostgreSQL, sáu dịch vụ chạy và không còn migration chờ; frontend/source mới trả HTTP 200. Đối chiếu snapshot giữ số bản ghi của 48 bảng nghiệp vụ và 61 file media, bốn Board cũ vẫn thuộc Cả tháng. Snapshot chưa được diễn tập khôi phục trong đợt thay đổi này; giữ DB/media cùng mốc nếu cần phục hồi.

**Phạm vi được người sở hữu sản phẩm xác nhận 03/10/2026:** hoàn thiện và kiểm tra local trước; nhân sự dùng tài khoản do công ty cấp riêng. Hướng hosting sau là dùng chung VPS ASSETCONTROL, nhưng chưa xác minh đủ tải và chưa chốt topology/Identity production. Không triển khai lên VPS trong đợt này.

Đây là runbook thao tác local. Điều kiện đạt/không đạt vẫn theo [tiêu chí nghiệm thu](../../04-tieu-chi-nghiem-thu.md), [test strategy](../../testing/test-strategy.md) và [readiness production](../../operations/deployment.md#9-readiness-trước-production), không tạo cổng nghiệm thu cạnh tranh.

## Kiểm tra hiện trạng

Từ root repository, với Docker đang chạy:

```powershell
docker compose up -d
python scripts/local_ops.py check
```

Nếu mới cập nhật công cụ, rebuild backend trước: `docker compose up -d --build backend`. Báo cáo chỉ in số lượng/tình trạng, không xuất mật khẩu, tên, email hoặc hồ sơ nhân sự. Công cụ kiểm tra môi trường development/test, PostgreSQL, migration, các dịch vụ và dữ liệu tổ chức. Command Django tương ứng là `docker compose exec -T backend python manage.py local_readiness`.

Hồ sơ chưa có tài khoản là trường hợp được hỗ trợ, không tự coi là lỗi hoặc tự tạo tài khoản. HR/Leader chọn đúng 5–10 người pilot, kiểm tra Team và quyền theo ma trận đã duyệt. Dữ liệu mẫu và hồ sơ thật phải được rà soát thủ công; không tự xóa theo tên/mã hoặc seed lại để dọn dữ liệu. Chức năng cấp tài khoản local hiện có không thay thế Identity Provider production.

## Backup local và diễn tập khôi phục

```powershell
python scripts/local_ops.py snapshot
python scripts/local_ops.py restore-drill --snapshot backups/local-YYYYMMDDTHHMMSSZ-xxxxxxxx
```

Dùng đúng đường dẫn được lệnh snapshot in ra. Snapshot tạm dừng backend/worker/Beat, xác minh chúng đã dừng, chụp PostgreSQL và media, rồi khởi động lại đúng những dịch vụ trước đó đang chạy trong `finally`. Đợt backup có gián đoạn local; không thao tác/ghi dữ liệu bằng công cụ khác trong lúc chụp. Frontend/database/Redis được giữ chạy. Nếu thao tác lỗi, kiểm tra `docker compose ps` và khởi động dịch vụ cần thiết; không dùng folder có `FAILED.txt`.

Backup nằm trong `backups/` đã bị Git ignore, gồm dump, media nén, bản media đã copy và manifest SHA-256. Đây là bản sao **chưa mã hóa**, chỉ nằm trên máy local, không đáp ứng backup ngoài VPS. Hạn chế quyền truy cập thư mục bằng quyền hệ điều hành; không gửi dump, media hoặc manifest ra Git/chat công khai. Lịch backup, retention, mã hóa và nơi lưu ngoài host chưa được chọn.

Restore drill kiểm checksum/path, tạo database `mrerp_drill_` với UUID ngẫu nhiên, restore vào database đó, so số dòng của mọi bảng, giải nén media vào thư mục drill riêng và kiểm schema/application bằng Django. Lệnh không restore vào database đang dùng, không seed, không chạy migration hoặc worker trên bản restore. Database drill tự xóa sau kiểm tra; media/evidence local được giữ trong `backups/drills/`. Không coi số dòng/checksum là nghiệm thu đầy đủ nghiệp vụ hoặc bảo đảm production rollback. Nếu cleanup bị lỗi, chỉ xử lý đúng database drill ghi trong thư mục evidence sau khi xác minh tên; không đụng database chính.

## Luồng cần HR/Leader nghiệm thu

Kiểm thử tự động trên PostgreSQL local:

```powershell
docker compose exec -T backend python manage.py test --noinput
python scripts/test_local_ops.py
python scripts/check_docs.py
git diff --check
```

Smoke test đồng thời có thể chạy riêng bằng `docker compose exec -T backend python manage.py test people_domain.test_local_pilot_load --noinput`. Bài test dùng database test riêng, 10 tài khoản giả và 500 Task; thực hiện 150 lượt đọc HTTP đã đăng nhập qua Django LiveServer, kiểm tra trạng thái HTTP và phạm vi Task của từng tài khoản. Không seed/reset tài khoản của database đang dùng. Đây là kiểm tra đọc trong môi trường test, chưa đo thao tác ghi đồng thời, upload, Celery hoặc năng lực production/VPS; chưa có SLA được chốt.

**Bằng chứng local ngày 03/10/2026:** snapshot và restore drill đã khớp số dòng của 57 bảng, khôi phục 55 file media và đạt kiểm tra ứng dụng/schema trên database riêng. Smoke test riêng đạt 150/150 lượt đọc với 10 tài khoản đồng thời, không lỗi HTTP; p50 123,18 ms, p95 380,34 ms, tối đa 421,10 ms trên máy kiểm thử. Thời gian phụ thuộc cấu hình máy và tải tại thời điểm chạy, không phải cam kết độ trễ. Evidence backup chi tiết chỉ lưu local trong `backups/`.

Toàn bộ 143 backend tests cũng đạt trên PostgreSQL (35,54 giây); smoke test trong lần chạy tổng thể có p95 410,34 ms. Các kết quả tự động này không thay thế nghiệm thu nghiệp vụ của HR/Leader bên dưới.

- Nhân sự/Team: đúng người, mã, Team và Leader; cấp/khóa tài khoản và employment theo [People acceptance](../../testing/people-account-lifecycle-acceptance.md).
- Nghỉ & Công: gửi/duyệt phép, nhập file, preview, mapping và phạm vi xem theo [Leave/Attendance acceptance](../../testing/leave-attendance-acceptance.md).
- Đánh giá/tuyển dụng: Leader chỉ trong Team, ứng viên công khai và HR duyệt theo [HR expansion acceptance](../../testing/hr-expansion-acceptance.md).
- Sao & Đổi thưởng: quota, giữ/hoàn, duyệt/giao quà theo [Phase 3 acceptance](../../testing/phase-3-acceptance.md).
- Công việc: giao/nhận/hoàn thành, file và scope theo [Dashboard/Feed/Task acceptance](../../testing/dashboard-feed-task-acceptance.md).

Ghi kết quả/ngoại lệ vào acceptance tương ứng. CRM hiện là demo dữ liệu giả; không đưa vào dữ liệu vận hành của pilot.

## Tên người trong dữ liệu demo

**Cập nhật theo yêu cầu người dùng ngày 05/10/2026:** dữ liệu mẫu dùng tên người Việt thay tên vai trò hoặc chuỗi test. Ví dụ `leader.demo` là Lê Quốc Huy, `staff.demo` là Nguyễn Minh Anh, `hr.demo` là Trần Thu Trang. Username, mã nhân sự, UUID, Team, quyền và mật khẩu không đổi.

`seed_demo` tạo tên mới cho DB test; không chạy lại seed trên DB đang dùng để đổi tên vì seed reset mật khẩu/quyền. Command `rename_demo_names` chỉ xử lý các hồ sơ mẫu cũ đã nhận diện, không sửa hồ sơ có tên người thật, không đổi snapshot nguồn Excel hoặc lịch sử nghiệp vụ. Command bị chặn ngoài development/test hoặc khi tắt Mock Identity. Chạy mặc định để xem số lượng, dùng `--apply --backup <file-json-mới>` để lưu mapping cũ/mới trước khi đổi tên. File backup chỉ giữ local, không commit.

Ngày 05/10 đã đổi tên 119 hồ sơ nhân sự mẫu và 11 ứng viên trên local; không còn hồ sơ trống họ tên. Mapping khôi phục nằm trong `backups/demo-name-renames-20261005.json` bị Git ignore. Các ứng viên đã chuyển thành Employee giữ cùng tên ở hai màn hình. Chạy lại command không phát sinh đổi tên nữa; 42 People API tests đạt với bộ tên mẫu mới.

## Các quyết định cần chốt trước VPS

- Tài khoản công ty cấp đã chốt về trải nghiệm, **chưa chọn IdP**, subject mapping, provisioning/reset/revoke hoặc hành vi khi IdP lỗi (OD-01/02/19).
- Dùng chung host ASSETCONTROL là hướng người dùng chọn để đánh giá. Cần kiểm kê tài nguyên, dung lượng, backup và kiểm tải; không cam kết VPS hiện tại đủ, không đọc Vault hoặc database chéo product.
- Domain/HTTPS/proxy, secret delivery, backup ngoài host và chỉ tiêu phục hồi cần duyệt (OD-12/15/21 và [deployment](../../operations/deployment.md)).
- Không dùng nguyên Compose local, không bỏ guard Mock Identity, không bật persona demo trên Internet để chạy pilot production.

## Kịch bản demo HR ngày 06/10

Theo [ADR-0021](../../decisions/0021-hr-demo-half-day-and-workflow.md), mở MRERP local và dùng tài khoản demo hoặc tài khoản pilot đã được kiểm tra đúng Team/quyền:

1. **Leader — Đánh giá nhân sự:** chọn tháng và nhân sự trong Team; nhập KPI hoặc sao chép cấu trúc tháng trước. Nhập mức hoàn thành, nhận xét; xem tổng trọng số, điểm và điều kiện chốt. Chốt để nhân sự xem/xác nhận; HR mở lại với lý do khi cần. Lịch sử cũ vẫn còn.
2. **Leader/HR — Tuyển dụng:** Leader tạo bản nháp, xem trước và gửi duyệt; HR duyệt để tin xuất hiện ở `/careers`. Nộp hồ sơ giả có CV rồi kiểm tra pipeline, tìm/lọc, ghi chú và lịch phỏng vấn. Tên người phụ trách nhập tự do; chưa gửi email hay đồng bộ lịch ngoài hệ thống.
3. **Nhân sự/Leader — Nghỉ & Công:** gửi đơn sáng hoặc chiều, Leader duyệt đúng Team. Xem lịch nghỉ đã duyệt; lịch này không hiển thị lý do riêng tư. HR đăng bảng công hoặc thay ảnh hiện tại của đúng Team/tháng; Staff và Leader mở bản mới nhất. Công thực tế nhập Excel được giữ nguyên, ảnh không tự cập nhật số công.

**Bằng chứng kỹ thuật 03/10/2026:** 152 backend tests đạt trên PostgreSQL; sau thay đổi kiểm phạm vi thông báo, 4 tests Interview chạy lại đạt, gồm test mới chặn người có capability nhưng ngoài Team/company scope. Sáu luồng E2E đạt qua các lượt chạy trên database SQLite giả riêng; ba luồng nâng cấp mới chạy lại cùng một lượt sau sửa giao diện, 3/3 đạt. Frontend build đạt, lint không có lỗi (7 warnings React), OpenAPI validate không có lỗi (6 warnings đặt tên enum), migration drift không có và docs/diff checks đạt. Reviewer giao diện chấm hai sửa cuối về ô buổi nghỉ và nhập KPI mobile là resolved; đây là bằng chứng kỹ thuật, chưa thay nghiệm thu HR/Leader.

Docker local đã backup trước khi áp dụng ba migration bổ sung, các dịch vụ đang chạy và không còn migration chờ. Không seed/reset tài khoản hay nhập hồ sơ thật vào database đang dùng trong các bài E2E. Cách chạy lại các luồng giả nằm trong [hướng dẫn fixture E2E](../../../apps/mrerp/frontend/e2e/fixtures/README.md).

## HR đăng bảng công Team (05/10/2026)

**Hướng dẫn cũ 05/10, thay bởi mục 06/10 bên dưới.** Đăng nhập HR → **Nghỉ & Công → Bảng công Team** → chọn Team/tháng → **Đăng bảng công** → nhập tiêu đề, ghi chú và PNG/JPG/XLSX tối đa 10 MB → **Xem trước** → kiểm tra nội dung đúng Team → **Đăng bảng công**. Nhân sự mở cùng mục để xem toàn bộ bảng của Team hiện tại; lịch sử bên cạnh giữ các phiên bản cũ. Excel hiển thị ô nguồn giới hạn, không chạy công thức; có tải file gốc.

Bản xem trước chỉ HR tạo được xem/hủy; bản đã đăng không sửa/xóa trực tiếp. Báo conflict: quay lại và xem trước lại file. Chấm công từng người nhập từ mẫu Excel cũ vẫn ở mục **Chấm công**, độc lập với bảng nguồn chia sẻ này. Chưa có OCR hoặc tính công từ ảnh.

Trước migration `leave_domain.0006/0007`, snapshot local DB + private media đã tạo tại `backups/local-20261005T030000Z-69692ca1` bằng `scripts/local_ops.py snapshot`. Migration chỉ thêm bảng/quyền nhóm, không seed lại tài khoản hoặc đổi mật khẩu. Đây là backup local, không thay backup off-host.

Sửa preview Excel 05/10: file xuất dạng streaming có thể thiếu hoặc khai báo sai kích thước sheet. Bộ đọc lấy vùng XML thực tế có giới hạn, không dùng kích thước đó để bỏ mất dữ liệu. `python manage.py refresh_team_board_previews` làm mới cache Excel cũ từ file private; không đổi file gốc, thời gian đăng hoặc version. Đã sửa bản local vừa đăng: `Chi Tiet` có 200 dòng preview (có chỉ báo giới hạn), `Huong dan` có 10 dòng; không tự chuyển bảng chi tiết thành ma trận tháng. 11 API tests và E2E workbook thiếu dimensions đạt.

Viewer định dạng schema 3 đã cập nhật local ngày 05/10: giữ 2.160 dòng/180 merge của file mẫu; phân trang 100 dòng, đổi sheet và zoom. Đã refresh 1 bản đã đăng, version vẫn 1, không yêu cầu HR upload lại. Backup trước refresh: `backups/local-20261005T032803Z-df4b0c7f`. 13 API tests PostgreSQL và luồng Excel cơ bản/file60nhân sự đạt; review chấm hai sửa màu theme/tint và căn số đều resolved, disposition ship tại phạm vi sửa.

## Giao diện Staff gọn theo mockup B — 05/10/2026

Người dùng chọn B: Staff chỉ có hai thao tác **Xin nghỉ** và **Xem bảng công**. Khi vào Nghỉ & Công mặc định xem bảng công tháng hiện tại; Team lấy theo API scope, không yêu cầu tự chọn khi chỉ một Team. Bảng mở bản mới nhất của tháng; tải file, ghi chú và lịch sử nằm trong menu tùy chọn. Ngày nghỉ đã duyệt nằm trong danh sách đơn ở Xin nghỉ, bỏ tab lịch nghỉ và công riêng khỏi giao diện Staff. Đây là giảm menu, không xóa AttendanceRecord, API hay quyền server. HR/Leader và người có capability quản trị giữ workspace hiện tại.

## Bảng công cả tháng theo Team — 05/10/2026

**Lịch sử giao diện 05/10, đã thay bằng ADR-0025 bên dưới.** Theo [ADR-0024](../../decisions/0024-team-scoped-attendance-month-grid.md), HR vào Nghỉ & Công → Chấm công, chọn Team/tháng → Nhập Excel → ghép dòng chưa khớp trong bảng ngày của cả tháng → Xác nhận cập nhật công. Mẫu hiện hỗ trợ là sheet Chi Tiet theo ADR-0019; không mặc định đọc mọi bảng Excel ngang. Mapping đã lưu dùng lại; không tự ghép tên. Team ngoài phạm vi hoặc tháng khác bị chặn ở server; chuyển Team sau preview cũng phải tải lại. Tổng công giữ từ nguồn, không suy diễn ngày trống thành nghỉ hoặc tự chuyển x/P/tv. Bảng công Team vẫn đăng ảnh/XLSX nguyên bản; đọc ảnh/OCR chưa triển khai vì engine và quy tắc nhận dạng chưa chốt. Staff mở Công của tôi đã cập nhật trong Xem bảng công để xem kết quả riêng; quyền đọc API không mở cho đồng nghiệp.

API bổ sung `GET /api/v1/leave/attendance-imports/options/` chỉ HR có capability nhập, trả UUID/tên Team active. Preview nhận thêm `team_uuid` và `month` tùy chọn để tương thích client cũ; client mới gửi cả hai. Team được giữ trong snapshot source, employee_options giới hạn Team và employment hợp lệ; commit kiểm lại membership. Không có migration trong lần sửa này.

Kiểm chứng ADR-0024 ngày 05/10: 20 backend tests PostgreSQL đạt (SQLite có 1 test concurrency skip), E2E nhập Excel → Leader → Staff và giao diện Staff B đạt; frontend build, OpenAPI validate (6 enum warnings có sẵn), docs check và diff check đạt. Hai phát hiện review về cuộn ngang mobile và bộ lọc Staff đã sửa, reviewer chấm cả hai resolved. Docker backend/frontend đã rebuild và chạy tại localhost:4173, HTTP 200, Django check/makemigrations dry-run sạch. Không migrate, seed/reset hoặc nhập dữ liệu test vào database Docker đang dùng. OCR vẫn chưa triển khai.

## Một mục Bảng công — 06/10/2026

**Đã chốt** theo [ADR-0025](../../decisions/0025-unified-attendance-publication.md), thay các hướng dẫn menu ngày 05/10: Nghỉ & Công có một mục **Bảng công**, gom Bảng công Team và Chấm công. Leader xem Team/tháng, không có nút nhập hoặc đăng. HR chọn Team/tháng và một file ảnh/Excel → Xem trước → Đăng bảng công. Tiêu đề tự đặt; ghi chú tùy chọn. Cập nhật 06/10 theo phản hồi mới: bỏ Công dự kiến và Tham khảo cho HR khỏi giao diện mọi vai trò. Backend dự kiến/điều chỉnh và dữ liệu cũ được giữ; không đưa ước tính vào bảng HR đã đăng. HR có **Thay ảnh** trên ảnh hiện tại → chọn PNG/JPG mới → Xem trước → Lưu thay đổi. Team/tháng giữ nguyên; trước khi lưu Team vẫn thấy bản đang đăng. Lưu tạo bản mới nhất, giữ nguyên ảnh cũ trong **Lịch sử**. Lịch sử là các lần HR đăng bảng cho cùng Team/tháng, để đối chiếu bản cũ; không phải số công hay đơn nghỉ. Không thêm quyền, API xóa hoặc thu hồi bản đã đăng.

Với mẫu **Chi Tiet**, HR ghép những dòng chưa khớp, xác nhận thay thế ngày cũ khi có; một lần đăng cập nhật công cá nhân và phát hành bảng cả tháng cho Team trong cùng transaction. Ảnh và Excel ngoài mẫu chỉ xem nguyên file, không cập nhật số công; UI ghi rõ. File mẫu sai tháng hoặc có lỗi bị chặn. Không OCR, không đổi x/P/tv thành số công, không tính lương. Bản cũ giữ nguyên file/lịch sử; không tự chuyển dữ liệu đã đăng trước thành bảng ngày mới.

Staff vẫn có hai thao tác Xin nghỉ/Xem bảng công; bảng chung chỉ là bản HR đã phát hành. Công của tôi đã cập nhật mở thông tin riêng qua API cũ. API công riêng không mở quyền đọc đồng nghiệp. Homepage và khung MRERP hiện tại giữ nguyên.

Trước migration 0008 đã chụp DB/media: `backups/local-20261006T014230Z-401c1370`, chỉ lưu local. Không seed/reset hoặc nhập fixture vào database Docker đang dùng. Rollback app giữ schema thêm; không reverse migration mất liên kết dữ liệu.

Kiểm chứng 06/10: Docker backend/frontend đã cập nhật; HTTP 200, Django check và migration check đạt; 119 Employee giữ nguyên. 60 PostgreSQL Leave tests, các E2E được nêu tại [Leave acceptance](../../testing/leave-attendance-acceptance.md#bằng-chứng-local-0610--adr-0025) đạt. Khi mở bảng cũ vẫn thấy file nguồn; muốn dùng bảng ngang mới, HR đăng lại mẫu Chi Tiet có ngày đúng tháng. Không tự sửa hoặc gán tháng lại cho tài liệu cũ.

## HR bàn giao tên đăng nhập cho người thay thế

Theo [ADR-0042](../../decisions/0042-account-username-handover.md), tại Nhân sự mở hồ sơ cũ → ghi lý do và Cho nghỉ việc → Bàn giao tên đăng nhập. Nhập tên/mã MRE riêng, ngày nghỉ người cũ, ngày gia nhập người mới, Team (có thể gán sau), ghi chú. Lưu mật khẩu mới hiển thị một lần. Người mới đăng nhập bằng username cũ, có quyền Staff, phải đổi mật khẩu; lịch sử của người cũ giữ nguyên. Sau bàn giao không thể kích hoạt lại account cũ. HR vẫn sửa mã hồ sơ mới nhưng login đã bàn giao giữ nguyên. Chỉ local Mock Identity, chưa hỗ trợ OIDC. Không có tài khoản HR/CEO tự tạo từ chức danh trong file nhập; quyền do người quản trị được ủy quyền cấp.


### Nhãn danh sách chuyển vai trò local

Danh sách Mock Identity chỉ gồm các persona được chọn và còn hoạt động; tài khoản đã nhận bàn giao không xuất hiện. Với tài khoản đã đổi sang mã nhân sự, nhãn lấy vai trò hiện tại và họ tên, sắp xếp CEO → HCNS → Leader → Staff. Nhóm `Local Debug Personas` không có permission; việc chọn persona không tự cấp quyền nghiệp vụ. Cấu hình người cụ thể lưu ở database local, không hard-code tên nhân sự vào source.

### Ký hiệu HR và sửa tổng tháng — 22/10/2026

Đã đưa ADR-0043 lên backend/frontend local, không migration. Backup trước cập nhật: `backups/local-20261022T033823Z-ef797207`; snapshot local chưa có restore drill riêng trong đợt này. Backfill metadata ký hiệu bằng file có SHA-256 khớp batch và dòng tổng HR đã ghép: 3 batch, 1.830 record được bổ sung ký hiệu/tổng muộn-sớm; giữ nguyên 61 nhân sự đã nhập và số record. Không nhập nhân sự còn trong nháp. Có audit `attendance.hr_marks.backfilled`; giờ quẹt, công từng ngày và tổng công/nghỉ nguồn giữ nguyên. Kiểm tra API live xác nhận tổng HR và quyền sửa hoạt động. Test PostgreSQL dùng container riêng, không seed database local.

### Công phép trong bảng HR tháng

Theo [ADR-0044](../../decisions/0044-paid-leave-workday-cap.md), P tính 1 công và đã nằm trong tổng M của mẫu HR. Không cộng P thêm vào M. Công chuẩn B2 giới hạn tổng công hiển thị và chỉnh sửa; ô B2 phải có giá trị cache hợp lệ khi xuất Excel. Nguồn cũ cần bổ sung metadata từ đúng workbook sau snapshot, không tự thay mã/ghép người.

## Tài liệu theo thư mục — 22/10/2026

**Cập nhật 23/10 theo ADR-0046:** đã xóa cứng 12 tài liệu dạng file, version và media theo yêu cầu; còn 26 link trong JD tuyển dụng. Không nhận upload file mới. Snapshot trước cập nhật `backups/local-20261023T012035Z-17d228c2`; checksum snapshot được xác minh, chưa có restore drill riêng cho snapshot này. Đã migrate Leave 0011, thêm người duyệt và quyền CEO duyệt Leader; không seed/reset. Giữ image trước cập nhật với tag `before-link-leave-20261023`. Fingerprint People/account/Team/đơn nghỉ/công/KPI/folder giữ nguyên khi xóa; dữ liệu thật không đưa vào Git. CEO tự xin nghỉ chưa có người duyệt được cấu hình; không tự duyệt. Bản sao lưu phục hồi cũ có file, nên không restore toàn DB để thay đổi thư viện.

Tài liệu → JD tuyển dụng → chọn tài liệu để mở Lark hoặc xem file/version. HR/CEO chọn biểu tượng bút bên thư mục để đổi tên; Tạo thư mục tạo thêm nhóm mới. Tài liệu lưu trữ xuất hiện khi bật Hiện lưu trữ; trạng thái cũ không tự đổi.

Trước migration ADR-0045: snapshot database/media, thử khôi phục vào DB riêng, migrate rồi cập nhật các service ERP. Khôi phục riêng Documents và audit từ snapshot trước cleanup, kiểm file checksum và fingerprint các module còn lại. Không dùng restore toàn DB để sửa thư viện. Rollback app giữ schema bổ sung; giữ snapshot gốc và nhật ký phục hồi local, không đưa dữ liệu thật vào Git.

Đã thực hiện local ngày 22/10: snapshot hiện trạng `backups/local-20261022T100811Z-f752a9e5`; nguồn phục hồi `backups/local-20261022T011641Z-b4994c79`. Khôi phục 38 tài liệu/12 file, giữ 12 tài liệu ở trạng thái lưu trữ; giao chủ sở hữu cho HR hiện hành, giữ tên người tải gốc và provenance trong audit. Các bảng nhân sự/account/công/KPI không thay đổi. Các image trước cập nhật được giữ với tag `before-document-folders-20261022`.
# Cập nhật Đổi thưởng local — 23/10/2026

Theo [ADR-0047](../../decisions/0047-compact-rewards-and-company-ads-ranking.md), áp dụng migration rewards_domain.0003_gift_catalog_permission sau snapshot `backups/local-20261023T020821Z-9d3faa9e`. Bản API ERP/CRM và frontend mang tag compact-rewards-20261023; có image before-compact-rewards-20261023 để rollback app, giữ schema/ledger. Worker/beat CRM tiếp tục image trước đợt này vì không thay jobs, tránh kéo URLs API mới vào baseline worker cũ. [Kết quả kiểm chứng](../testing/rewards-compact-qa-20261023.md).

### Tỷ giá doanh số PHP/VND

Trong Thống kê chọn Team và tháng, CEO/Kế toán sửa ô PHP → VND rồi Enter hoặc rời ô. Mặc định 398. Chỉ phần PHP của kỳ đang chọn được tính lại; đơn nguyên tệ và CPQC giữ nguyên. Mức tháng khác không thay đổi.
