# Acceptance — Leave ticket và bảng công

> Lệnh `manage.py` trong file này thuộc bản Django đã xóa ([quyết định](../decisions/20261226-bo-django.md)). Mã hiện hành ở `apps/node-backend`.

## Người duyệt — 23/10/2026

[ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md): tự chọn Leader theo Team của Staff, CEO cho Leader; lưu người được chọn, chỉ gửi notification đến người đó. Chọn ngoài scope/self/không còn quyền bị chặn. Thiếu người hợp lệ hoặc lỗi tải options không cho gửi; có retry. CEO chỉ thấy/duyệt đơn Leader được giao, HR không duyệt thay. Đơn cũ null-assignee theo scope hiện tại; giữ trạng thái/lịch sử. Account/employment, field redaction và xử lý đồng thời kiểm ở server.

Bằng chứng: 39 tests Documents/Leave/routing và một test PostgreSQL hai người duyệt đồng thời đạt; 6 Playwright với API giả đạt trên frontend đã triển khai (4 routing, 2 folders/link-only). Build, migration drift, OpenAPI validate đạt; 6 enum warnings có sẵn. Đối chiếu GET options local 77 nhân sự: 76 người ngoài CEO có người duyệt; Đạt → Thế Anh, Thế Anh → Lưu Hữu Quý. CEO tự xin nghỉ chưa có tuyến được cấu hình theo open decision. Không tạo đơn test trong DB local; một đơn cũ và 1.830 AttendanceRecord giữ nguyên. Đây là kiểm chứng kỹ thuật, không thay nghiệm thu sản phẩm.

**Giao diện hiện hành 06/10:** [ADR-0026](../decisions/0026-weekly-images-monthly-excel.md) thêm ảnh theo tuần, Excel cả tháng và bỏ tab lịch nghỉ; [ADR-0027](../decisions/0027-attendance-source-retention-and-image-replacement.md) bổ sung hạn file ba tháng và khôi phục Thay ảnh tháng cũ. Các tiêu chí trước được giữ để kiểm hồi quy; quy định giữ file vô thời hạn ở bằng chứng cũ được thay bởi ADR-0027.

## File ba tháng và thay ảnh tháng cũ — ADR-0027

- HR có Thay ảnh trên bản ảnh mới nhất ở mọi kỳ, gồm ảnh Cả tháng cũ. Leader/Staff/CEO hoặc người thiếu capability đăng không được thay ảnh. Server kiểm Team/tháng/kỳ và version của nguồn; draft, nguồn ngoài scope hoặc stale bị chặn.
- Team/tháng/kỳ cố định khi thay ảnh; xem trước, hủy hoặc quay lại không đổi bản đang phát hành. Lưu nối version mới, giữ nguồn cũ đến khi hết hạn. Đăng mới Cả tháng vẫn yêu cầu XLSX; PNG/JPG chỉ được chấp nhận khi thay một ảnh tháng cũ hợp lệ.
- File hết hạn sau ba tháng lịch từ ngày đăng (draft từ ngày tạo), giữ giờ và kẹp ngày vào cuối tháng khi cần. Không tính bằng 90 ngày hoặc ba tháng của bảng công. API đọc file/preview đã hết hạn trả 410 sau kiểm scope; Team ngoài phạm vi vẫn 404. UI không tạo ảnh hỏng hoặc nút tải nguồn đã hết hạn.
- Dọn nguồn và cache viewer chỉ trong namespace attendance-team; file dùng chung còn bản chưa hết hạn được giữ. Dry-run không ghi/xóa; chạy thật idempotent và có audit. Không dọn CV/tài liệu/backup.
- Số công, mapping, snapshot import, metadata/version và monthly_grid được giữ. Bảng tháng có số công vẫn đọc được sau khi mất file nguồn; ảnh chưa OCR không tạo số công.
- Account khóa/employment không hợp lệ bị chặn; response không lộ storage key, credential hoặc snapshot nhập riêng. Backup DB/media trước migrate và dọn lần đầu.

### Bằng chứng local 06/10 — ADR-0027

74 tests leave_domain đạt trên PostgreSQL, gồm tám tests retention/thay ảnh tháng cũ. Hai E2E retention và luồng thống nhất đạt 16,8 giây trên DB/media giả riêng: HR thay ảnh tháng cũ, nguồn cũ nguyên byte, stale bị chặn, nguồn hết hạn không có tải/ảnh hỏng, tháng vẫn có đủ ngày và số công 0,5; Leader/Staff không có Thay ảnh. Luồng đăng ảnh tuần, mapping Excel và lịch sử vẫn đạt. Frontend build/lint đạt (warning có sẵn); OpenAPI validate 0 errors và 6 enum warnings có sẵn. Finish reviewer trả disposition ship trên tám captures desktop/mobile của thay ảnh tháng cũ, preview, ảnh hết hạn và bảng tháng giữ số công; chỉ là nghiệm thu giao diện trong phạm vi sửa. Không import fixture vào database local đang dùng.

Docker local đã snapshot DB/media tại backups/local-20261006T043741Z-77df4a0c trước migrate 0010, rebuild/recreate backend/worker/beat/frontend. Dry-run và chạy thật cùng báo expired/purged/failed = 0; chưa có file local quá hạn. Đối chiếu snapshot giữ số dòng của 48 bảng nghiệp vụ, 119 Employee, 1.800 AttendanceRecord, 5 Publication và 62 file media. Sáu dịch vụ chạy, migration chờ = 0, HTTP 200; worker đăng ký tác vụ retention và Beat có lịch hàng ngày. Snapshot đợt này chưa diễn tập restore; xem runbook local. Đây là kiểm chứng kỹ thuật local, còn nghiệm thu nghiệp vụ HR/Leader.

## Bảng công theo kỳ — ADR-0026

- Một Team/tháng có Đầu tháng nếu cần, mọi tuần thực tế và Cả tháng; thứ Hai–thứ Bảy, không mất đoạn cuối ngắn hoặc tuần thứ năm. Tháng 10/2026 có 01–03, 05–10, 12–17, 19–24, 26–31.
- HR đăng ảnh PNG/JPG ở tuần/Đầu tháng, XLSX ở Cả tháng. Loại file/kỳ sai bị chặn ở server và UI. Kỳ không có bản đăng hiển thị trạng thái trống, không mượn ảnh tuần khác hoặc bảng tháng.
- Thay ảnh giữ Team/tháng/kỳ, preview private, Lưu thay đổi tạo phiên bản mới. Hủy/Quay lại không đổi bản đang đăng; ảnh/bytes cũ giữ nguyên. Conflict và retry riêng theo kỳ.
- Mẫu Chi Tiet tháng vẫn ghi công và phát hành atomic sau ghép Employee; Excel ngoài mẫu chỉ xem nguồn có thông báo. Ảnh không tạo AttendanceRecord.
- Staff/Leader không thấy hành động đăng/thay. Quyền bản/file/preview/options kiểm account/employment/capability/Team; không lộ storage/mapping/import UUID trong published data. Lịch sử chỉ trong kỳ đang xem.
- Đơn của tôi và Bảng công giữ; Leader có Cần duyệt. Tab Lịch nghỉ của tôi/Team bị bỏ; đơn/API nghỉ vẫn hoạt động. Desktop/mobile không tràn trang, control có label/focus, month matrix cuộn trong vùng bảng.
- Migration giữ Board cũ ở period=month cùng UUID/file/version/FK; backup DB/media trước cập nhật Docker. Backend PostgreSQL, frontend build, E2E và docs/diff checker đạt trước báo hoàn tất kỹ thuật. Nghiệm thu HR/Leader vẫn cần trước dùng thật.

### Bằng chứng local 06/10 — ADR-0026

66 tests `leave_domain` đạt trên PostgreSQL. Frontend build và lint đạt; OpenAPI validate không có lỗi, còn sáu cảnh báo tên enum có sẵn. Năm E2E đạt trên SQLite/media scratch riêng: Excel tháng và ảnh/thay ảnh theo tuần qua HR → Leader → Staff, xin nghỉ/duyệt, nhập công riêng qua API, nghỉ nửa ngày thứ Bảy và XLSX ngoài mẫu giữ ký hiệu/đổi sheet/tải file gốc. Luồng theo kỳ kiểm cả Đầu tháng, tuần chưa đăng, không trộn nguồn tháng/tuần, hủy thay ảnh, lịch sử và bytes ảnh cũ. Desktop 1586×992 và mobile 390×844 đã kiểm tra các trạng thái xem, đăng, preview, thay ảnh và lịch sử.

Docker local đã backup DB/media, áp dụng migration 0009 và recreate backend/worker/beat/frontend. HTTP và source frontend mới trả 200; không còn migration chờ. So với snapshot, số bản ghi của 48 bảng nghiệp vụ không đổi; giữ 119 Employee, bốn Board cũ ở `month`, năm Publication và 61 file media. Không seed/reset hoặc nhập fixture vào dữ liệu Docker đang dùng. Đây là kiểm chứng kỹ thuật local, chưa thay nghiệm thu sử dụng thực tế bởi HR/Leader.

Finish reviewer độc lập trả disposition `ship` ở phạm vi mở rộng Bảng công theo kỳ; đã xem đủ 18 ảnh desktop/mobile và không yêu cầu sửa material. Giữ ảnh HR nguyên bản, lịch sử theo kỳ, bảng tháng và shell/quyền hiện có. Review giao diện không thay kiểm thử tương tác hoặc nghiệm thu nghiệp vụ.

## Trạng thái

### Bằng chứng một ô thời gian — 06/10/2026

Bốn E2E đạt trên SQLite/media test mới, tách khỏi Docker local: gửi đơn nguyên ngày và Leader duyệt; nghỉ sáng thứ Bảy và Leader duyệt; bắt buộc chọn thời gian, gửi sáng/sửa chiều và khoảng nghỉ nửa ngày ở hai đầu qua tháng; hủy, bàn phím, lịch nhuận và desktop/mobile. Sau sửa độ rộng trường tháng trên mobile, bài tương tác/giao diện chạy lại đạt. Frontend build đạt, lint chỉ có warning đã có ở các module khác, detector phạm vi sửa trả `[]`, docs checker và diff check đạt. Reviewer yêu cầu sửa năm bị cắt trên mobile; verdict pass xác nhận riêng lỗi này đã resolved và `ship`.

Frontend Docker được rebuild/recreate riêng; trang và source trường mới trả HTTP 200 tại localhost:4173. Không đổi backend/API/migration, không seed hoặc nhập dữ liệu vào DB Docker đang dùng. Đây là kiểm chứng kỹ thuật local; nghiệm thu sản phẩm vẫn cần người sử dụng.

- **Đã chốt:** nhân sự gửi đơn, Leader duyệt theo Team, HR xem bảng công.
- **Đề xuất mục tiêu:** tự động hóa bằng API tests và một E2E trọng yếu.
- **Chưa quyết định:** policy phép/lương ngoài phạm vi được liệt kê trong yêu cầu.

## Scenarios tối thiểu

- Form xin nghỉ có một ô Thời gian nghỉ; không còn bốn trường ngày/buổi rời. Kiểm lựa chọn nguyên ngày, sáng, chiều, khoảng qua tháng và nửa ngày ở hai đầu; payload ngày/buổi vẫn đúng ADR-0021. Thiếu thời gian không gọi API, có lỗi và focus tại trường. Khi sửa đơn, thời gian cũ được khôi phục; Hủy/Escape/bấm ngoài lịch không thay dữ liệu đã áp dụng. Lịch hỗ trợ bàn phím, tháng nhuận và desktop/mobile không cắt ngày hoặc thao tác.

1. Staff đang hoạt động tạo đơn hợp lệ và thấy ticket `Chờ duyệt`.
2. Server từ chối ngày kết thúc trước ngày bắt đầu và đơn trùng ngày.
3. Leader của Team xem và duyệt ticket; audit chứa status trước/sau nhưng không chứa dữ liệu nhạy cảm.
4. Leader Team khác không thấy và không review được ticket.
5. Người gửi không tự review ticket.
6. HR xem bảng đã đăng theo tháng. Công dự kiến không có trong giao diện theo cập nhật 06/10; contract backend lịch làm/nghỉ/điều chỉnh được giữ và kiểm thử riêng.
7. Staff không truy cập được bảng công toàn công ty.
8. Account khóa hoặc employment không hợp lệ bị từ chối ở mọi endpoint bảo vệ.
9. Payload không thể tự đặt requester, reviewer, status hoặc audit actor.
10. Staff sửa đơn pending của mình; server từ chối đơn đã xử lý, sai owner, stale version và khoảng ngày trùng.
11. Ngày lễ Việt Nam đang hoạt động không được tính vào công chuẩn hoặc ngày nghỉ duyệt bị trừ lặp.
12. HR/CEO adjustment có lý do và audit; Staff/Leader bị từ chối; HR không nhận quyền duyệt Leave.

## Không đạt

- Frontend ẩn nút nhưng API vẫn cho review ngoài Team.
- Đơn đã review bị review lần hai.
- Bảng công rò CCCD, địa chỉ, username hoặc dữ liệu lương.
- Delivery tự thêm loại phép hoặc công thức lương.
# Nhập bảng công Excel — bổ sung ADR-0019

Trạng thái: **In progress / Chờ nghiệm thu**. Fixture phải tổng hợp, không dùng file HR thật.

- HR preview → ghép mã → commit → xem từng ngày; Leader chỉ thấy Team, Staff chỉ thấy bản thân; HR/CEO thấy toàn công ty.
- Không capability, account khóa, employment không hợp lệ, preview của HR khác đều bị chặn; dữ liệu response không lộ trường nội bộ hoặc hồ sơ nhạy cảm.
- Mã có số 0 đầu, ngày/giờ, công lẻ, blank khác zero và kết quả đã tính được giữ nguyên.
- File hỏng/sai mẫu/quá lớn, công thức, số âm/sai định dạng, nhiều tháng, ngày/mã trùng, mapping thiếu/trùng không thể nhập.
- Preview không ghi công. Nhập lại phải xác nhận thay thế; retry cùng commit không ghi thêm; preview cũ trả 409 sau khi một import khác commit. Snapshot đợt cũ và audit vẫn còn.
- Công dự kiến/Leave cũ không bị thay đổi hoặc trừ lần hai. File thật chỉ đọc để đối chiếu parser, không import tự động.
- Backend test, frontend lint/build, E2E xuyên HR/Leader/Staff, OpenAPI, docs checker và diff check phải đạt trước bàn giao.

## Bằng chứng nhập Excel ngày 01/10/2026

- Parser đọc mẫu người dùng: 15 khối, 450 dòng ngày, không lỗi; chỉ đọc, không nhập dữ liệu thật.
- `docker compose run --rm --no-deps backend python manage.py test people_domain mock_identity leave_domain performance_domain recruitment_domain --noinput`: 102 tests đạt trên PostgreSQL, gồm 33 Leave/Attendance và cạnh tranh hai import trả 200/409.
- Playwright attendance-import và leave-attendance đạt với DB test riêng; fixture tổng hợp. Kiểm tra HR import, scope Leader/Staff, chi tiết công, focus bàn phím và mobile không tràn ngang trang.
- Frontend build, OpenAPI validate, migration drift, docs checker và diff check đạt. Lint không có lỗi; còn warning có sẵn ở PerformanceWorkspace ngoài phạm vi.
- Docker local được backup DB trước migration bổ sung. Đây là bằng chứng kỹ thuật, trạng thái vẫn chờ người sở hữu sản phẩm nghiệm thu.

## Demo 06/10 — bổ sung ADR-0021

Trạng thái: Implementation / Chờ nghiệm thu sản phẩm.

- Xin nghỉ sáng/chiều = 0,5; cùng ngày sáng→chiều = 1; legacy payload giữ nguyên ngày. pm→am cùng ngày bị chặn.
- Hai đơn khác buổi được phép; cùng buổi bị chặn khi create/update. Qua tháng/ngày lễ/Chủ nhật tính đúng. Thứ Bảy cả ngày tính công chuẩn.
- Leader duyệt đúng Team; không tự duyệt, không xem nhân sự đã chuyển khỏi Team gắn với đơn. Từ chối cần lý do.
- Lịch nghỉ chỉ approved theo own/Team, không reason/review_note; thiếu capability/account khóa/employment ended bị từ chối.
- Công thực tế Excel không bị trừ phép hoặc đổi khi thay lịch; công dự kiến là số lẻ và có nhãn lịch thứ Hai–thứ Bảy.
- Migration bảo toàn đơn cũ am→pm; backup trước migrate, rollback không reverse dữ liệu mới.

Bằng chứng tự động ngày 03/10: backend suite PostgreSQL và tests nửa ngày/phạm vi/lịch nghỉ đạt; E2E nhập Excel, nghỉ cả ngày và nghỉ nửa ngày thứ Bảy đạt trên DB giả riêng. Luồng nửa ngày chạy lại sau sửa control mobile đạt; Docker đã backup và migrate, không còn migration chờ. Công Excel không bị tính lại. Xem runbook demo; vẫn chờ HR/Leader nghiệm thu.

## Bảng công Team theo ADR-0023

- HR xem trước riêng, đăng bảng đúng Team/tháng; Staff cùng Team và Leader phụ trách đọc bản đã đăng, Staff không có thao tác đăng. HR/CEO xem toàn công ty.
- Team khác bị chặn list/detail/preview/download tại server; tài khoản khóa/nghỉ việc hoặc chuyển Team mất quyền cũ; metadata không trả storage key hay credential.
- PNG/JPG/XLSX tối đa 10 MB, sai chữ ký/định dạng/dung lượng bị chặn. Excel giữ ký hiệu nguồn và công thức dạng chữ, không tính toán; preview có giới hạn, tải file đầy đủ.
- Bản mới giữ lịch sử bất biến; retry đăng không tạo trùng; preview trên version cũ trả 409. Chỉ HR tạo draft được xem/đăng/hủy draft; file hủy xóa sau commit.
- Test tự động: `leave_domain.test_team_attendance` (10 scenarios) và Playwright `e2e/team-attendance.spec.ts` (HR → Staff → Team khác → phiên bản mới). Giao diện desktop/mobile có ảnh kiểm chứng tại `.impeccable/review/team-attendance-*.png` (local, không dữ liệu thật). Nghiệm thu với HR/Leader trên file thật còn riêng.
- Kiểm chứng 05/10/2026: 47 tests `leave_domain` trên PostgreSQL đạt; hai E2E ảnh và Excel (`team-attendance-sheet.spec.ts`) đạt, gồm đổi sheet và tải file đúng byte. Frontend build, OpenAPI validation (0 errors), docs checker và diff check đạt. Migration 0006/0007 đã áp dụng trên Docker local, giữ 119 Employee; dữ liệu kiểm thử bảng công chỉ ở DB riêng.

### Sửa viewer Excel 05/10

12 API tests đạt trên PostgreSQL, thêm workbook thiếu dimensions và preservation merge/style/dòng ngoài giới hạn cũ. E2E `team-attendance-source.spec.ts` nhận `E2E_ATTENDANCE_FILE` trỏ file giả local: HR xem trước/đăng, Staff xem 2.160 dòng tới trang22, đổi sheet và zoom; E2E source cơ bản vẫn giữ công thức nguyên chữ/tải file đúng byte. File thật không đưa vào Git.

## Staff theo mockup B — 05/10/2026

- Staff có hai thao tác Xin nghỉ và Xem bảng công; mặc định mở bảng công tháng hiện tại. Không có tab Lịch nghỉ của tôi, Chấm công hoặc Công dự kiến trong giao diện Staff gọn.
- Tháng chưa có bản đăng hiển thị HR chưa gửi bảng công tháng này. Tải file gốc, ghi chú HR và lịch sử nằm trong menu tùy chọn; chọn bản cũ phải có nhãn Bản cũ.
- Xin nghỉ giữ đơn riêng, trạng thái và sửa đơn chờ duyệt; Leader duyệt, HR xem bảng đã đăng. Cập nhật 06/10 bỏ công dự kiến khỏi giao diện. Không thay đổi capability hoặc dữ liệu công cá nhân.
- Kiểm chứng local trên cơ sở dữ liệu E2E riêng: staff-leave-simple, team-attendance-sheet và leave-attendance đều đạt; có kiểm tra mobile và tải file nguyên byte.

## Bảng công cả tháng theo Team — 05/10/2026

**Lịch sử giao diện 05/10, đã thay bằng ADR-0025 bên dưới.** Theo [ADR-0024](../decisions/0024-team-scoped-attendance-month-grid.md), HR vào Nghỉ & Công → Chấm công, chọn Team/tháng → Nhập Excel → ghép dòng chưa khớp trong bảng ngày của cả tháng → Xác nhận cập nhật công. Mẫu hiện hỗ trợ là sheet Chi Tiet theo ADR-0019; không mặc định đọc mọi bảng Excel ngang. Mapping đã lưu dùng lại; không tự ghép tên. Team ngoài phạm vi hoặc tháng khác bị chặn ở server; chuyển Team sau preview cũng phải tải lại. Tổng công giữ từ nguồn, không suy diễn ngày trống thành nghỉ hoặc tự chuyển x/P/tv. Bảng công Team vẫn đăng ảnh/XLSX nguyên bản; đọc ảnh/OCR chưa triển khai vì engine và quy tắc nhận dạng chưa chốt. Staff mở Công của tôi đã cập nhật trong Xem bảng công để xem kết quả riêng; quyền đọc API không mở cho đồng nghiệp.

API bổ sung `GET /api/v1/leave/attendance-imports/options/` chỉ HR có capability nhập, trả UUID/tên Team active. Preview nhận thêm `team_uuid` và `month` tùy chọn để tương thích client cũ; client mới gửi cả hai. Team được giữ trong snapshot source, employee_options giới hạn Team và employment hợp lệ; commit kiểm lại membership. Không có migration trong lần sửa này.

## Một mục Bảng công — 06/10/2026

**Đã chốt** theo [ADR-0025](../decisions/0025-unified-attendance-publication.md), thay các hướng dẫn menu ngày 05/10: Nghỉ & Công có một mục **Bảng công**, gom Bảng công Team và Chấm công. Leader xem Team/tháng, không có nút nhập hoặc đăng. HR chọn Team/tháng và một file ảnh/Excel → Xem trước → Đăng bảng công. Tiêu đề tự đặt; ghi chú tùy chọn. Cập nhật 06/10 theo phản hồi mới: bỏ Công dự kiến và Tham khảo cho HR khỏi giao diện mọi vai trò. Backend dự kiến/điều chỉnh và dữ liệu cũ được giữ; không đưa ước tính vào bảng HR đã đăng. HR có **Thay ảnh** trên ảnh hiện tại → chọn PNG/JPG mới → Xem trước → Lưu thay đổi. Team/tháng giữ nguyên; trước khi lưu Team vẫn thấy bản đang đăng. Lưu tạo bản mới nhất, giữ nguyên ảnh cũ trong **Lịch sử**. Lịch sử là các lần HR đăng bảng cho cùng Team/tháng, để đối chiếu bản cũ; không phải số công hay đơn nghỉ. Không thêm quyền, API xóa hoặc thu hồi bản đã đăng.

Với mẫu **Chi Tiet**, HR ghép những dòng chưa khớp, xác nhận thay thế ngày cũ khi có; một lần đăng cập nhật công cá nhân và phát hành bảng cả tháng cho Team trong cùng transaction. Ảnh và Excel ngoài mẫu chỉ xem nguyên file, không cập nhật số công; UI ghi rõ. File mẫu sai tháng hoặc có lỗi bị chặn. Không OCR, không đổi x/P/tv thành số công, không tính lương. Bản cũ giữ nguyên file/lịch sử; không tự chuyển dữ liệu đã đăng trước thành bảng ngày mới.

Staff vẫn có hai thao tác Xin nghỉ/Xem bảng công; bảng chung chỉ là bản HR đã phát hành. Công của tôi đã cập nhật mở thông tin riêng qua API cũ. API công riêng không mở quyền đọc đồng nghiệp. Homepage và khung MRERP hiện tại giữ nguyên.

### Tiêu chí luồng thống nhất

- Một tab Bảng công; HR một form Team/tháng/file. Leader không thấy điều khiển đăng; Staff hai thao tác. Không duplicate selector khi chỉ một Team.
- Excel hợp lệ: preview đầy đủ ngày tháng, ghép trong Team, xác nhận cập nhật + đăng trong một transaction. Sai mapping, tháng, capability/account/employment, stale hoặc thay thế chưa xác nhận không cập nhật/broadcast. Retry idempotent; history và bản cũ giữ nguyên.
- Published chỉ trả shared matrix tối thiểu; không mappings/options/import UUID hoặc punches của đồng nghiệp. Roster chưa đăng Staff chỉ bản thân; private actual API vẫn own/Team/company như trước.
- Ảnh nguyên bản; XLSX không mẫu giữ định dạng/ký hiệu nguồn và nhãn chưa cập nhật công. Có xem/tải file có kiểm quyền. Desktop/mobile không tràn trang; bảng dài cuộn trong vùng bảng.
- Kiểm backend trên PostgreSQL, build, E2E Excel/ảnh/raw sheet/Staff/Leave, docs checker và diff check. Nghiệm thu nghiệp vụ bởi HR/Leader vẫn cần trước dùng thật.

### Bằng chứng local 06/10 — ADR-0025

60 tests `leave_domain` đạt trên PostgreSQL (8,05 giây); sáu tests luồng thống nhất chạy lại sau ràng buộc roster TeamLeadership đạt. Các E2E Excel atomic → Leader → Staff, ảnh/historic/out-of-Team, Staff xin nghỉ, Leave projection và source XLSX đổi sheet/tải file đạt trên SQLite scratch riêng. Bảng source giả 60 nhân sự vẫn xem tới trang cuối; bản thống nhất dùng tám nhân sự và đủ 30 ngày. Sau sửa mapping mobile, E2E thống nhất đạt 7,3 giây. Frontend build và OpenAPI validate đạt (0 errors; 6 enum warnings có sẵn). Finish reviewer chấm F1 mapping mobile resolved, disposition ship ở phạm vi sửa; không thay nghiệm thu nghiệp vụ HR/Leader.

Docker local đã backup DB/media trước migration 0008, rebuild backend/frontend và chạy HTTP 200 tại localhost:4173; 119 Employee được giữ, không seed/reset hoặc import fixture vào DB đang dùng. Bảng cũ vẫn hiển thị nguồn; HR đăng lại mẫu đúng tháng nếu muốn bảng ngày mới. OCR chưa triển khai.

### Thay ảnh và bỏ công dự kiến — 06/10/2026

- HR thấy Thay ảnh chỉ trên bản ảnh hiện tại; Leader/Staff không có nút này.
- Team/tháng không sửa trong luồng thay ảnh; chỉ PNG/JPG tối đa 10 MB. Hủy hoặc quay lại không thay bản Team đang thấy.
- Xem trước không phát hành. Lưu thay đổi tạo version mới nhất; file cũ tải được với nội dung nguyên vẹn và được mở qua Lịch sử. Bản cũ không có Thay ảnh.
- Ghi chú cũ được giữ mặc định. Công dự kiến và Tham khảo cho HR không còn trong UI; Excel cập nhật công và xin nghỉ/duyệt vẫn hoạt động.
- Kiểm tra desktop/mobile, tải ảnh, lịch sử và quyền hiển thị trên database/media test cô lập. Không sửa dữ liệu local đang dùng.

Bằng chứng cập nhật: frontend build 60 modules đạt; E2E thống nhất Excel/ảnh và thay ảnh đạt 9,2 giây, xin nghỉ/duyệt đạt 5,8 giây, nửa ngày thứ Bảy/lịch riêng đạt 2,4 giây trên SQLite/media scratch. Tests xác minh preview chưa phát hành, hủy/quay lại giữ nguồn, version mới nhất, byte file cũ nguyên vẹn, lịch sử chọn bản cũ và Leader/Staff không có Thay ảnh. Mobile history bị tràn trong lần đầu đã sửa và kiểm tra lại đạt; finish reviewer disposition ship trên tám captures desktop/mobile ở phạm vi refinement. Docs checker (96 Markdown files) và diff check đạt. Frontend Docker được cập nhật tại localhost:4173, không migration hoặc thay database/media local.


## Hồi quy QA ngày 07/10/2026

Báo cáo kiểm thử toàn diện MRERP ghi 207 backend và 33 E2E đạt trên môi trường Docker QA riêng, cùng kiểm tra cạnh tranh PostgreSQL, tải 5–10 phiên, worker/Redis và restore DB/media giả. Không seed/reset database local/demo; trạng thái nghiệm thu sản phẩm giữ riêng, không tự chuyển Accepted.


## Nghiệm thu nhập tháng — ADR-0039

- Ngày đảo chỉ sửa khi kỳ/thứ/chuỗi ngày đồng ý; sai thứ hoặc thiếu ngày chặn nhập.
- Tổng công/nghỉ giữ HR; không dùng tổng công ngày thay tổng HR.
- HR ghép ERP và dòng tổng chưa xác định, lưu nháp/tải lại; xác nhận mới công bố, mapping dùng lại lần nhập sau.
- Đúng 08:03/17:30 không đánh dấu; nhiều cặp giờ lấy đầu/cuối; không suy thiếu thành 0.
- Nháp chỉ người nhập; Staff/Leader không xem nguồn toàn công ty. Own/Team/company giữ đúng quyền và kiểm account/employment.
- Chọn người, lọc muộn/sớm/thiếu, đóng bằng nút ghim/Escape, kiểm desktop/mobile.

## QA mã hồ sơ — 22/10/2026

24 tests liên quan mã nhân sự, mã chấm công và Excel tháng đạt. Kiểm số 0 đầu/trùng/version/quyền/redaction/account inactive, refresh preview và giữ lịch sử khi đổi mã. Frontend build đạt. Không gán mã thật để làm thử. Không thay KPI hoặc số công HR.

### Phân nhóm và lọc Team — 22/10/2026

- File chứa nhiều Team: tải từ Team bất kỳ không gửi Team đó vào batch; xác nhận lưu theo Employee, HR thấy đúng `team_uuid`, Leader chỉ Team và Staff chỉ bản thân.
- Preview tách đã khớp/chưa khớp; lọc Team chỉ lọc nhóm đã khớp, chưa khớp vẫn có mục riêng. Ghép bổ sung chuyển đúng nhóm/Team; nếu dòng rời bộ lọc, focus về bộ lọc Team. Thiếu tổng HR không trở thành đủ điều kiện chỉ vì đã ghép ERP.
- Đổi Team bên ngoài giữ ghép đang sửa. Tìm kiếm/lọc Team không giảm tập `selected_codes` khi xác nhận toàn file. Sau nhập, đổi Team hiển thị đúng tập nhân sự, không kèm tài khoản HR thuộc Team khác.
- Kiểm tra `attendance-month-preview.spec.ts` dùng API giả hoàn toàn trên desktop 1440 và mobile 390, không ghi dữ liệu HR thật. Backend `test_company_month_import_routes_records_to_each_employees_team` dùng database test cô lập.

Kết quả local 22/10/2026: 8 test backend HR-month đạt trong container không mạng, SQLite test riêng; 2 kiểm tra trình duyệt trên 1440/390 px đạt; build TypeScript/Vite, check_docs và diff whitespace đạt. Kiểm tra ảnh xác nhận hai nhóm tách biệt, bộ lọc rõ phạm vi, bảng cuộn ngang trong panel và hành động nhập trên mobile không che nhóm. Không nhập công hoặc sửa nháp thật trong quá trình kiểm tra.

Sửa lỗi nhập một phần 22/10/2026: payload UI chứa `summary_mappings` rỗng cho người chưa ghép không bị serializer từ chối toàn bộ. Test API kiểm lưu nháp, không nhập được dòng được chọn khi thiếu tổng HR, nhập riêng dòng đủ điều kiện, giữ phần còn lại và retry không trùng. Bộ HR-month + attendance-import: 29 test, 28 đạt và 1 concurrency test PostgreSQL bỏ qua trên SQLite; kiểm tra ownership bổ sung quyền xem mã chấm công cho tài khoản HR thứ hai để thực sự đến bước kiểm chủ nháp. Hai E2E desktop/mobile đạt, gồm thông báo lỗi cạnh nút nhập và giữ mapping để thử lại.

### Ký hiệu HR và sửa tổng tháng — ADR-0043 (22/10/2026)

- M/S không phân biệt hoa thường: M tăng một ngày muộn, S tăng một ngày sớm, M/S tăng cả hai; X/2, TV/2, phép/lễ/ô trống không tự coi là vi phạm. Thiếu lịch hoặc ký hiệu lạ hiện thiếu số liệu, không dùng giờ quẹt thay thế.
- Ghép tổng HR cập nhật cả ký hiệu theo ngày và tổng M/S, gồm luồng lưu nháp/nhập từng phần. Tách số liệu nguồn khỏi tổng do HR chỉnh.
- HR chỉnh riêng bốn số, có lý do/audit trước-sau; null trả riêng trường về nguồn. Chặn giá trị âm, ngày lẻ cho muộn/sớm, vượt số ngày trong tháng, NaN, trường lạ và revision cũ. Không đổi punches/công từng ngày; nhập lại giữ override.
- Kiểm thiếu quyền, actor ngừng hoạt động/nghỉ việc, target nghỉ việc, Staff own/Leader Team/HR company; người chỉ đọc không thấy reason/actor/revision.
- `test_attendance_summary.py`, `test_hr_month.py`, `test_attendance_import.py`: 35 test đạt trên PostgreSQL QA riêng. E2E `attendance-month-preview.spec.ts` đạt trên 1440/390 px, kiểm pencil, sửa riêng số, trả về nguồn và thông báo lỗi. Ảnh desktop/mobile được kiểm tra; không dùng nhân sự thật làm fixture.

### Công phép P và giới hạn — ADR-0044

- P đã có trong M được tính đúng một lần, không cộng trùng; nguồn M vẫn truy vết được.
- Công hiệu lực và xem trước không vượt B2, kể cả nguồn/override cũ vượt trần; đọc giới hạn theo file, không cố định 26.
- B2 thiếu/sai/không cache chặn preview. PATCH vượt trần trả 400; bằng trần hợp lệ; reset đúng số sau giới hạn.
- Nhập lại giữ override và các chỉ số nghỉ/muộn/sớm; phân quyền, scope, redaction và revision tiếp tục đạt.
- UI có giải thích P, giới hạn tháng và input max; kiểm desktop/mobile bằng dữ liệu giả.

Kiểm chứng local 22/10/2026: 38 tests backend liên quan, 37 đạt và 1 concurrency test chỉ dành PostgreSQL bỏ qua trên SQLite cô lập. Hai E2E desktop 1440/mobile 390 đạt, kiểm nhãn P và giới hạn input; ảnh đã xem. Build TypeScript/Vite đạt, docs checker 172 file và diff whitespace đạt. Sau snapshot local, bổ sung metadata cho 3 batch/61 record đầu tháng, giữ 1.830 record; API xác minh 61 người đều không vượt 26 công, giữ tổng nguồn đã gồm phép, nháp dùng cùng giới hạn. Không import người còn thiếu hoặc thay source Excel. Không có tổng nguồn tháng 9 đang nhập nào vượt trần nên không thay số công hiện tại.
