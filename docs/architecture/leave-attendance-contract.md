# Contract Leave và Attendance hiện tại

**Giao diện hiện hành 06/10:** [ADR-0026](../decisions/0026-weekly-images-monthly-excel.md) bổ sung kỳ ảnh tuần và Excel cả tháng; [ADR-0027](../decisions/0027-attendance-source-retention-and-image-replacement.md) thêm retention ba tháng và replacement ảnh tháng cũ. Contract trước giữ tương thích và được bổ sung bên dưới.

## Nguồn ba tháng và replacement — ADR-0027

TeamAttendancePublication có file_deleted_at nullable. Serializer thêm file_available, file_expires_at; hạn là published_at cộng ba tháng lịch (draft dùng created_at), theo TIME_ZONE và kẹp ngày cuối tháng. List/detail không trả cache nguồn hết hạn, chỉ giữ monthly_grid/attendance_notice. Preview/download hết hạn trả 410 attendance_source_expired sau actor/capability/Team; người ngoài scope vẫn 404/403. Draft hết hạn không thể publish. Số công, mapping, snapshot nhập và version không bị xóa.

Upload-preview nhận replaces_uuid tùy chọn. Server kiểm source là ảnh đã đăng mới nhất thuộc đúng Team/tháng/kỳ có quyền; khác scope/draft 404, sai loại/kỳ 400, stale 409. Replacement chỉ PNG/JPG; ngoại lệ ảnh period=month chỉ khi replacement hợp lệ. Khóa lại Board/version trước tạo draft, publish kiểm baseline. Client thay ảnh gửi read_attendance=false, không nhập lại số công.

Task leave_domain.purge_expired_sources chạy hàng ngày. Command purge_attendance_sources có --dry-run và --limit (1–500). Khóa Board rồi Publication theo cùng thứ tự publish, kiểm hạn chính xác và reference nguồn còn sống; chỉ unlink UUID file namespace attendance-team đã resolve trong MEDIA_ROOT. Giữ metadata, gỡ cache source/style và audit attendance.source.expired không chứa filename/path/nội dung. Retry idempotent; file thiếu hoàn tất metadata, lỗi báo failed để retry. refresh_team_board_previews không tái dựng cache hết hạn. Không thêm public URL/capability hoặc xóa backup.

Tài liệu này chuyên biệt hóa contract nội bộ của MRERP cho [yêu cầu Leave/Attendance](../product/leave-attendance-requirements.md).

## 1. Ownership

**Đã chốt.** MRERP sở hữu đơn nghỉ và bảng công. Leave ghi workflow đơn; Attendance chỉ đọc đơn đã duyệt để tạo projection theo tháng. Leave không ghi trực tiếp dữ liệu lương.

## 2. Capability và scope

| Capability | Phạm vi |
|---|---|
| `leave_domain.submit_leave_request` | Actor đang hoạt động tạo đơn cho chính mình |
| `leave_domain.view_own_leave_request` | Đọc đơn của chính actor |
| `leave_domain.review_team_leave_request` | Leader đọc/review đơn của thành viên Team mình lãnh đạo |
| `leave_domain.view_company_attendance` | HR đọc projection bảng công toàn công ty |
| `leave_domain.adjust_company_attendance` | HR/CEO ghi adjustment theo nhân sự/tháng, bắt buộc lý do |

**Đã chốt.** Capability được lấy từ server. Client không gửi role, Team hoặc employee UUID để tự mở scope.

## 3. Data model

`LeaveRequest` gồm UUID, requester Employee, start/end date, reason, status, reviewer, review note, reviewed time, version và timestamp. `PublicHoliday` giữ ngày lễ theo năm. `AttendanceAdjustment` giữ duy nhất một adjustment Employee/tháng, số ngày, lý do và actor. Audit dùng `AuditEvent` hiện hữu.

## 4. API v1

- `GET /api/v1/leave/requests/`: đơn của actor và, nếu có capability review, ticket thuộc Team actor lãnh đạo.
- `POST /api/v1/leave/requests/`: tạo đơn cho chính actor.
- `PATCH /api/v1/leave/requests/{uuid}/`: requester sửa ngày/lý do khi đơn còn pending, có optimistic version.
- `POST /api/v1/leave/requests/{uuid}/review/`: Leader chọn `approved` hoặc `rejected` và ghi chú tùy chọn.
- `GET /api/v1/leave/attendance/?month=YYYY-MM`: HR đọc projection bảng công.
- `POST /api/v1/leave/attendance/adjust/`: HR/CEO upsert adjustment theo Employee/tháng.

Mọi lỗi dùng error envelope chung có `code`, `detail` và `correlation_id`.

## 5. Projection bảng công

**Đã chốt theo ADR-0012.** Mỗi dòng chỉ trả Employee UUID/code/name/Team, tháng, công chuẩn sau ngày lễ, số ngày lễ, ngày nghỉ đã duyệt, adjustment và công dự kiến. Không trả field HR nhạy cảm hoặc tiền lương.

## 6. Chưa quyết định

Contract không chọn loại phép, entitlement, ca làm, nguồn máy chấm công, payroll calculation hoặc cơ chế khóa kỳ. Cách quản trị holiday calendar production theo năm vẫn cần refinement vận hành.

## 7. Contract nhập Excel theo ADR-0019

**Đã chốt:** dữ liệu thuộc `leave_domain`, độc lập với projection hiện hữu.

| Capability | Actor/scope |
|---|---|
| `leave_domain.import_attendance` | HR upload, xem trước, ghép mã, xác nhận và xem lịch sử |
| `leave_domain.view_own_actual_attendance` | Staff/Leader/HR/CEO xem bản thân |
| `leave_domain.view_team_actual_attendance` | Leader đọc nhân sự thuộc Team hiện tại mình lãnh đạo |
| `leave_domain.view_company_attendance` | HR/CEO đọc toàn công ty như baseline |

- `AttendanceImport`: UUID, filename, SHA-256, month, source JSON, baseline versions, mappings, imported_by, committed_at, replaced_count. Giữ snapshot bản nhập cũ, preview chỉ người tạo được commit.
- `AttendanceEmployeeMapping`: source_code dạng chuỗi unique, Employee one-to-one; bản đầu không đổi mapping đã lưu.
- `AttendanceRecord`: Employee/date unique, data nguồn, batch, version; row hiện hành tham chiếu đợt nhập mới nhất.
- POST `/api/v1/leave/attendance-imports/preview/`: multipart `file`; 201 trả source/errors, employee_options chỉ UUID/code/name/Team, mappings và existing_days. Không ghi bản công khi preview.
- POST `/api/v1/leave/attendance-imports/{uuid}/commit/`: `{mappings: {source_code: employee_uuid}, replace_existing: boolean}`. 200 summary; 400 validation, 403 capability, 404 preview người khác, 409 dữ liệu stale/mapping xung đột/chưa xác nhận thay thế.
- GET `/api/v1/leave/attendance-imports/`: tối đa 100 đợt đã commit mới nhất, summary HR.
- GET `/api/v1/leave/actual-attendance/?month=YYYY-MM`: danh sách Employee cơ bản, days và totals; không trả source_code/name, mapping, filename, importer hoặc hồ sơ nhạy cảm. Scope theo capability và Team hiện tại.
- Decimal nguồn lưu chuỗi hoặc null; giờ vào/ra giữ chuỗi hoặc null. Không đổi `3.48` thành giờ:phút; không có quy tắc diễn giải giờ mới.
- Commit khóa batch và Employee theo thứ tự UUID, so sánh version đã chụp khi preview. Chỉ thay ngày xuất hiện trong file; không xóa ngày khác. Audit chỉ số dòng/thay thế, không log nội dung công/PII.
- Migration thêm bảng/quyền cho group chuẩn đang có, không seed lại user và không đổi mật khẩu.

## Bổ sung ADR-0021

LeaveRequest có start_period/end_period am/pm, mặc định am→pm. API create/update giữ tương thích payload cũ, cùng ngày không cho pm→am, giới hạn 366 ngày/đơn. Overlap kiểm khoảng buổi pending/approved; create/update khóa Employee để chống đua tạo khoảng trùng. Các trường ngày công projection trả số lẻ theo 0,5 ngày. review rejected bắt buộc note; không thay ACL của HR.

GET `/api/v1/leave/requests/calendar/?month=YYYY-MM` trả uuid/name/employee_code/team_name/start_date/end_date/start_period/end_period chỉ approved trong own hoặc Team đang lãnh đạo; không reason/review_note. Employee phải còn ở Team gắn với đơn để Leader xem/duyệt. Công chuẩn thứ Hai–thứ Bảy cả ngày trừ holiday theo ADR-0021; không cập nhật AttendanceRecord.

## 8. Bảng công Team theo ADR-0023

[ADR-0023](../decisions/0023-team-attendance-publications.md) bổ sung `TeamAttendanceBoard` (unique Team/tháng, version hiện hành) và `TeamAttendancePublication` (file private, tiêu đề/ghi chú, preview, người tạo, thời điểm đăng, baseline_version, version). Bản đã đăng bất biến; metadata lịch sử và nguồn file được giữ. Chỉ xóa được draft của người tạo.

- `view_team_attendance_board`: Staff/Leader/HR/CEO; scope Team hiện tại + Team đang lãnh đạo, Team phải active.
- `view_company_attendance_board`: HR/CEO thêm scope toàn công ty.
- `publish_team_attendance_board`: chỉ HR trong cấu hình hiện tại; upload/đăng/hủy draft của chính mình. HR có cả capability đọc company.
- `GET /api/v1/leave/team-boards/options/`: Team được xem và `can_publish`.
- `GET /api/v1/leave/team-boards/?team_uuid={uuid}&month=YYYY-MM`: metadata các bản đã đăng, mới nhất trước, không trả preview ô Excel hay đường dẫn lưu trữ.
- `POST .../team-boards/upload-preview/`: multipart `team_uuid`, `month`, `title`, `note`, `file`; tạo draft 201. PNG/JPG/XLSX tối đa 10 MB; snapshot xem trước Excel chỉ tối đa 5 sheet hiển thị, 20.000 dòng/40 cột mỗi sheet, không tính công thức. UI ghi giới hạn; file gốc không bị cắt.
- `GET .../team-boards/{uuid}/`: metadata và preview ô nguồn trong scope; draft chỉ người HR tạo.
- `POST .../team-boards/{uuid}/publish/`: lock Board + Publication, so phiên nền, append version; retry bản đã đăng trả cùng version; stale trả 409. Audit metadata, không nội dung bảng/ghi chú.
- `DELETE .../team-boards/{uuid}/`: chỉ draft của người tạo; xóa file sau transaction commit, không xóa bản đã đăng.
- `GET .../team-boards/{uuid}/download/` và `preview-file/`: kiểm lại scope; private/no-store/nosniff; ảnh preview inline, XLSX tải attachment, không public media URL.

File do HR chọn có thể chứa sai Team; chưa có OCR/kiểm chứng danh sách người. Chuyển Team/khóa account/nghỉ việc làm đổi quyền đọc tại server. Không thay scope AttendanceRecord theo ADR-0019.

### Hiển thị Excel được duyệt sửa 05/10/2026

Người dùng yêu cầu sửa theo kế hoạch giữ định dạng nguồn: ô gộp, màu chữ/nền, đường viền, căn chữ, chiều rộng cột và chiều cao dòng. Cache preview schema 3 lưu giá trị + danh mục style đã chuẩn hóa + indices + vùng merge + kích thước. Không nhận HTML/CSS tùy ý từ file, không chạy công thức. Tối đa 5 sheet hiển thị, 20.000 dòng/40 cột mỗi sheet; UI chỉ render 100 dòng/trang, có chọn trang, phóng to, cuộn ngang và toàn màn hình. File nguồn có thể khác bố cục ảnh mockup; không tự tổng hợp bảng ngang. Màu theme/tint được giữ. Biểu đồ, conditional formatting và định dạng số tùy biến chưa được mô phỏng đầy đủ.

Làm mới cache bằng `refresh_team_board_previews` không đổi file gốc, tác giả, thời điểm đăng hoặc phiên bản; quyền xem/tải và AttendanceRecord giữ nguyên. Dùng đúng file giả 60 nhân sự (2.160 dòng/180 vùng merge) kiểm tra trang cuối và đổi sheet.

## Bảng công cả tháng theo Team — 05/10/2026

**Lịch sử giao diện 05/10, đã thay bằng ADR-0025 bên dưới.** Theo [ADR-0024](../decisions/0024-team-scoped-attendance-month-grid.md), HR vào Nghỉ & Công → Chấm công, chọn Team/tháng → Nhập Excel → ghép dòng chưa khớp trong bảng ngày của cả tháng → Xác nhận cập nhật công. Mẫu hiện hỗ trợ là sheet Chi Tiet theo ADR-0019; không mặc định đọc mọi bảng Excel ngang. Mapping đã lưu dùng lại; không tự ghép tên. Team ngoài phạm vi hoặc tháng khác bị chặn ở server; chuyển Team sau preview cũng phải tải lại. Tổng công giữ từ nguồn, không suy diễn ngày trống thành nghỉ hoặc tự chuyển x/P/tv. Bảng công Team vẫn đăng ảnh/XLSX nguyên bản; đọc ảnh/OCR chưa triển khai vì engine và quy tắc nhận dạng chưa chốt. Staff mở Công của tôi đã cập nhật trong Xem bảng công để xem kết quả riêng; quyền đọc API không mở cho đồng nghiệp.

API bổ sung `GET /api/v1/leave/attendance-imports/options/` chỉ HR có capability nhập, trả UUID/tên Team active. Preview nhận thêm `team_uuid` và `month` tùy chọn để tương thích client cũ; client mới gửi cả hai. Team được giữ trong snapshot source, employee_options giới hạn Team và employment hợp lệ; commit kiểm lại membership. Không có migration trong lần sửa này.

## Một mục Bảng công — 06/10/2026

**Đã chốt** theo [ADR-0025](../decisions/0025-unified-attendance-publication.md), thay các hướng dẫn menu ngày 05/10: Nghỉ & Công có một mục **Bảng công**, gom Bảng công Team và Chấm công. Leader xem Team/tháng, không có nút nhập hoặc đăng. HR chọn Team/tháng và một file ảnh/Excel → Xem trước → Đăng bảng công. Tiêu đề tự đặt; ghi chú tùy chọn. Cập nhật 06/10 theo phản hồi mới: bỏ Công dự kiến và Tham khảo cho HR khỏi giao diện mọi vai trò. Backend dự kiến/điều chỉnh và dữ liệu cũ được giữ; không đưa ước tính vào bảng HR đã đăng. HR có **Thay ảnh** trên ảnh hiện tại → chọn PNG/JPG mới → Xem trước → Lưu thay đổi. Team/tháng giữ nguyên; trước khi lưu Team vẫn thấy bản đang đăng. Lưu tạo bản mới nhất, giữ nguyên ảnh cũ trong **Lịch sử**. Lịch sử là các lần HR đăng bảng cho cùng Team/tháng, để đối chiếu bản cũ; không phải số công hay đơn nghỉ. Không thêm quyền, API xóa hoặc thu hồi bản đã đăng.

Với mẫu **Chi Tiet**, HR ghép những dòng chưa khớp, xác nhận thay thế ngày cũ khi có; một lần đăng cập nhật công cá nhân và phát hành bảng cả tháng cho Team trong cùng transaction. Ảnh và Excel ngoài mẫu chỉ xem nguyên file, không cập nhật số công; UI ghi rõ. File mẫu sai tháng hoặc có lỗi bị chặn. Không OCR, không đổi x/P/tv thành số công, không tính lương. Bản cũ giữ nguyên file/lịch sử; không tự chuyển dữ liệu đã đăng trước thành bảng ngày mới.

Staff vẫn có hai thao tác Xin nghỉ/Xem bảng công; bảng chung chỉ là bản HR đã phát hành. Công của tôi đã cập nhật mở thông tin riêng qua API cũ. API công riêng không mở quyền đọc đồng nghiệp. Homepage và khung MRERP hiện tại giữ nguyên.

### Contract API thống nhất

- `GET /api/v1/leave/team-boards/roster/?team_uuid={uuid}`: mảng code/name/days rỗng/total null của nhân sự thử việc hoặc chính thức. HR/Leader có scope được xem roster Team; Staff chỉ chính mình. Không trả hồ sơ HR. Kiểm account/employment và Team active.
- `POST /api/v1/leave/team-boards/upload-preview/`: multipart cũ cộng `read_attendance` tùy chọn (default false để tương thích). UI thống nhất gửi true. Mẫu Chi Tiet tạo `AttendanceImport` private liên kết bằng FK nullable, chưa ghi AttendanceRecord. `attendance_preview` chỉ trả cho creator có capability nhập và bản chưa đăng; list/published không trả mapping/options/batch UUID.
- `POST /api/v1/leave/team-boards/{uuid}/publish/`: JSON `mappings`, `replace_existing` cho bản có import; bản nguồn thuần vẫn chấp nhận request cũ. Khóa board/publication rồi commit import và publication cùng transaction. Stale board/AttendanceRecord hoặc mapping sai không ghi cả hai. Retry không phát sinh phiên bản/công mới.
- `preview.monthly_grid`: shared snapshot tối thiểu code/name/days(date/workdays)/total sau mapping, thuộc quyền đọc Team board; không punches/hours/late hay dữ liệu HR riêng. Bản đã phát hành không tự đổi khi import riêng hoặc membership thay đổi. Quyền truy cập bản/file vẫn kiểm membership hiện tại mỗi request.

Migration 0008 thêm FK nullable; backup DB/media trước migrate, giữ dữ liệu cũ. Cache viewer schema 3 vẫn dùng khi xem file nguồn. Endpoint nhập Excel cũ giữ tương thích và phạm vi riêng, không thêm nút nhập cạnh tranh trong UI mới.

## Bảng công theo kỳ — ADR-0026

**Đã chốt:** TeamAttendanceBoard thêm `period` (`month`, `head`, `week-1` trở đi); unique `(team, month, period)`. Server sở hữu danh sách kỳ theo lịch (ảnh thứ Hai–thứ Bảy, Đầu tháng nếu cần, cả tháng đủ ngày); client dùng danh sách từ options. Publication/FK/ACL/private storage giữ nguyên. Version, baseline, idempotency và conflict thuộc riêng Board theo kỳ, không chung toàn tháng.

- `GET team-boards/options/?month=YYYY-MM`: month tùy chọn, mặc định tháng hiện tại Asia/Bangkok; thêm `periods` gồm key/label/start_date/end_date/file_kind. Vẫn trả teams/can_publish theo quyền server.
- `GET team-boards/?team_uuid=...&month=...&period=...`: mặc định period=month cho client cũ; kỳ không hợp lệ trả 400; chỉ trả publications đã đăng của đúng kỳ.
- `POST team-boards/upload-preview/`: thêm period tùy chọn. Kỳ tuần/head chỉ nhận PNG/JPG, không tạo AttendanceImport. Client mới gửi rõ month chỉ nhận XLSX. Client cũ thiếu period giữ đăng nguồn tháng theo ADR-0023. File/kỳ sai bị chặn trước lưu file/draft. Mẫu Chi Tiet tháng giữ read_attendance/transaction/field redaction theo ADR-0025.
- Detail/list/publish thêm period/period_label/start_date/end_date; không trả thêm hồ sơ nhân sự. Publish không nhận đổi Team/tháng/kỳ, dùng Board của draft; source download/preview tiếp tục kiểm scope.

Migration 0009 đặt mọi Board cũ period=month, giữ UUID/version/file/FK. Backup DB/private media trước migrate; không reverse khi đã có tuần cùng Team/tháng. Rollback bằng app hiểu schema kỳ hoặc phục hồi DB/media cùng mốc. Không tự chuyển ảnh cũ thành tuần hoặc suy ra dữ liệu từ ảnh.


## Excel tháng và giờ — ADR-0039

POST attendance-imports/preview/ hỗ trợ mẫu Bảng công + Thử việc + Chính thức, không cần team_uuid cho HR nhập toàn công ty. source thêm format=hr-month-v1, date_corrections, summary_options (row/name/workdays/leave_days), employees[].summary_row/hr_month_total/hr_leave_days. Ngày nguồn giữ trong JSON; chuẩn hóa theo tháng/thứ/chuỗi ngày; errors chặn commit.

GET attendance-imports/pending/?month=YYYY-MM trả nháp mới nhất của HR hiện tại. POST attendance-imports/{uuid}/save_mapping/ nhận mappings và summary_mappings; lưu nháp của chính HR, không ghi AttendanceRecord/global mapping. Commit nhận thêm summary_mappings tùy chọn, kiểm đủ và không trùng dòng HR, lưu tổng công/nghỉ vào dòng đầu tháng. saved_mappings trong preview là liên kết toàn cục đã xác nhận, tách khỏi bản nháp.

GET actual-attendance/ thêm hr_month_total, hr_leave_days, has_hr_month_summary và days[].timing (first_in/last_out/late_minutes/early_minutes/missing_punch/rule). timing_counts là số ngày, khác totals.late/early là phút nguồn. Nguồn cũ thiếu tổng HR không suy số nghỉ. API giữ ACL riêng own/Team/company, không trả batch source hoặc tên người khác. Không migration.
## Nhập từng phần của bảng tháng (ADR-0039)

Commit nhận `selected_codes` tùy chọn cho mẫu HR tháng. Chỉ các mã đã chọn được công bố, các mã còn lại giữ trong bản xem trước riêng HR. Nhập lại cùng tập mã trả receipt cũ, không cộng trùng. Mapping đã xác nhận được dùng lại tháng sau; bản nháp chưa công bố không trở thành mapping toàn hệ thống.

### Bộ lọc bản nhập tháng — 22/10/2026

UI nhập tháng toàn công ty không gửi `team_uuid` từ Team đang mở. Bộ lọc Team xem trước dựa trên `employee_options[].team` của Employee đã ghép, không lấy Bộ phận trong Excel để gán Team. Dòng chưa ghép tách riêng và không bị bộ lọc Team che khuất. `selected_codes` được tính từ toàn bộ nguồn đủ điều kiện, độc lập với bộ lọc hiển thị và tìm kiếm. Khi đổi Team ngoài panel, giữ state bản xem trước cùng tháng; không tạo batch mới hoặc commit tự động. Bảng đã nhập lọc theo `employees[].team_uuid` do API trả về; không thêm nhân sự đăng nhập vào bảng của Team khác. API scope, transaction, partial-import và nguồn dữ liệu chuẩn giữ nguyên.

`summary_mappings` chấp nhận chuỗi rỗng cho dòng chưa ghép hoặc thao tác bỏ ghép trong nháp. Khi nhập một phần, những dòng chưa chọn và chưa có tổng HR không chặn các dòng đã đủ điều kiện. Dòng được chọn vẫn bắt buộc có tổng HR hợp lệ; lỗi phải rollback cả lượt nhập.

Theo [ADR-0043](../decisions/0043-hr-attendance-marks-and-summary-edits.md): `summary_options` thêm `hr_daily_marks`, `late_days`, `early_days`; record giữ `hr_daily_mark`, tổng nguồn và `hr_summary_override` riêng. GET trả `month_summary` hiệu lực và danh sách trường đã chỉnh; HR thêm `summary_source`, `summary_revision`, `summary_edit`. PATCH `actual-attendance/{employee_uuid}/month-summary/` nhận month, revision, changes (workdays/leave_days decimal 0..số ngày tháng; late_days/early_days nguyên 0..số ngày tháng), reason. Giá trị null trả trường về nguồn; không chấp nhận trường lạ. Server kiểm quyền nhập + đọc mã, account/employment, khóa Employee/records và revision, audit trước/sau. Nhập lại giữ override. Metadata người sửa/lý do không trả Staff/Leader/CEO thiếu quyền sửa.

### Giới hạn công phép — ADR-0044

`summary_options` giữ `workdays` nguồn và thêm `credited_workdays=min(workdays,max_workdays)`, `max_workdays` từ B2 (giá trị cache >0 và <= số ngày tháng). Record đầu tháng thêm `hr_max_workdays`, giữ `hr_month_total` nguyên nguồn đã gồm phép. GET thêm `max_workdays`; `month_summary.workdays` và `summary_source.workdays` là số sau giới hạn. PATCH từ chối workdays vượt trần, reset lấy nguồn sau giới hạn; override cũ vẫn lưu nhưng hiệu lực không vượt trần. Các trường khác/quyền/redaction/revision không thay. Preview client dùng `credited_workdays`. Nguồn chưa có metadata không tự suy giới hạn; rollout bổ sung từ workbook đúng SHA-256.

## Người duyệt — ADR-0046

Capability review_leader_leave_request cấp cho CEO; runtime xét capability, không tên group. GET requests/approver-options/ yêu cầu submit_leave_request, trả route team/ceo, approvers (uuid, employee_code, display_name), default_approver_uuid. POST/PATCH nhận approver_uuid tùy chọn để tương thích client cũ; server kiểm danh sách hợp lệ và giữ assigned_approver Employee nullable. Response thêm approver_uuid/approver_name.

Staff: người duyệt có capability review_team_leave_request và TeamLeadership tại Team active của requester. Leader (capability review Team hoặc có TeamLeadership active) gửi người có review_leader_leave_request. Cả hai cần account/employment và quyền xem đơn hợp lệ, không self-review. List/detail/calendar/review áp dụng cùng tuyến; người không được chọn không thấy đơn, trừ requester. Legacy null-assignee dùng scope hiện tại. Review khóa đơn và kiểm quyền lại sau lock; edit có version và có thể chọn lại người hợp lệ/Team hiện tại. Mất scope/quyền chặn ở server, không fallback HR. Xem [ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md).
