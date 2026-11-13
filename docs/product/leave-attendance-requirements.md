# Yêu cầu Leave và bảng công hiện tại

**Giao diện hiện hành 06/10:** [ADR-0026](../decisions/0026-weekly-images-monthly-excel.md) bổ sung ảnh theo tuần, Excel cả tháng trong một Bảng công. [ADR-0027](../decisions/0027-attendance-source-retention-and-image-replacement.md) giữ file gốc/cache ba tháng liên tục và khôi phục Thay ảnh tháng cũ. Các mô tả trước được giữ làm lịch sử.

## File ba tháng và thay ảnh — ADR-0027

Giữ file nguồn ba tháng lịch từ ngày đăng (draft từ ngày tạo); ngày cuối tháng được kẹp nếu tháng đích ngắn hơn. Worker dọn nguồn/cache hàng ngày. File hết hạn không mở/tải, kể cả khi worker chưa dọn. Số công đã nhập, đợt nhập, mapping và lịch sử version được giữ. Ảnh tuần hết hạn không xem lại được vì chưa OCR; Excel hết hạn vẫn xem monthly_grid đã phát hành. Không tự dọn backup/CV/tài liệu; retention snapshot công và backup còn mở.

HR được Thay ảnh trên mọi bản ảnh mới nhất, bao gồm ảnh tại Cả tháng từ luồng cũ và bản có nguồn đã hết hạn. Xem trước/Lưu thay đổi giữ Team/tháng/kỳ, tạo version và thời hạn mới; không chỉnh bytes bản cũ. Leader/Staff không thay ảnh. Nhập mới Cả tháng vẫn XLSX; chỉ replacement có server kiểm ảnh nguồn mới nhận PNG/JPG tại Cả tháng. Excel toàn công ty nhập một lần vẫn đang đề xuất riêng, chưa triển khai từ xác nhận retention này.

Tài liệu này chịu trách nhiệm chính cho phạm vi nghiệp vụ Leave/Attendance đang triển khai. Công thức lương vẫn thuộc [OD-13](../decisions/open-decisions.md) và không được suy ra từ tài liệu này.

## 1. Phạm vi đã chốt

### Một ô chọn thời gian xin nghỉ — 06/10/2026

Theo yêu cầu trực tiếp của người dùng, form Xin nghỉ chỉ hiển thị một trường **Thời gian nghỉ**, lý do và nút gửi. Bấm trường thời gian để mở lịch ngay trong form, chọn một ngày hoặc ngày đầu/ngày cuối. Một ngày có lựa chọn Cả ngày, Buổi sáng hoặc Buổi chiều; nghỉ nhiều ngày mặc định nguyên ngày, có thể mở phần buổi đầu/cuối khi cần. **Xong** áp dụng lựa chọn vào form; **Hủy**, Escape hoặc bấm ngoài lịch bỏ phần lựa chọn chưa áp dụng. Không tạo/sửa đơn cho đến khi bấm gửi hoặc lưu thay đổi.

Đây là thay đổi giao diện trên quy trình [ADR-0021](../decisions/0021-hr-demo-half-day-and-workflow.md), không thay cách tính nửa ngày, bốn trường ngày/buổi của API, quyền duyệt, kiểm trùng hoặc version khi sửa. Không bổ sung nghỉ theo giờ, loại phép hoặc hạn mức phép.

**Đã chốt ngày 29/08/2026 theo xác nhận trực tiếp của người sở hữu sản phẩm và [ADR-0012](../decisions/0012-phase-2-leave-attendance-foundation.md):**

- Nhân sự có thể tạo một đơn xin nghỉ trên MRERP.
- Đơn trở thành ticket để Leader phụ trách Team duyệt hoặc từ chối.
- HR có thể xem và điều chỉnh bảng công của các nhân sự, nhưng không duyệt thay Leader.
- Quy trình duyệt chỉ có một cấp.
- Nhân sự có thể sửa đơn; foundation giới hạn edit khi đơn còn `Chờ duyệt`.
- Công chuẩn loại các ngày lễ Việt Nam được cấu hình theo năm.
- Máy chấm công đã có sẵn của công ty sẽ được tích hợp sau.

## 2. Baseline tạm thời của lần triển khai

**Đề xuất mục tiêu được dùng để giới hạn delivery hiện tại:**

- Đơn nghỉ dùng ngày bắt đầu/kết thúc, buổi sáng/chiều và lý do theo ADR-0021. Cùng ngày/cùng buổi = 0,5 ngày; mặc định sáng→chiều giữ đơn cũ nguyên ngày.
- Một nhân sự không thể có hai đơn `Chờ duyệt` hoặc `Đã duyệt` trùng buổi; hai buổi khác nhau không trùng nhau.
- Chỉ Leader được cấu hình là Leader của Team hiện tại của người gửi mới được review; Leader không tự duyệt đơn của mình.
- Đơn chỉ chuyển `Chờ duyệt → Đã duyệt` hoặc `Chờ duyệt → Từ chối`; requester chỉ sửa khi đang `Chờ duyệt`; chưa có hủy hoặc mở lại.
- `Công chuẩn` bằng ngày thứ Hai–thứ Bảy (cả ngày) trừ ngày lễ Việt Nam đang hoạt động. `Công dự kiến` bằng công chuẩn trừ ngày nghỉ đã duyệt và cộng adjustment HR.
- Adjustment là số ngày nguyên theo nhân sự/tháng, có thể âm hoặc dương, bắt buộc lý do và audit.
- Kết quả này là dữ liệu Attendance tạm thời, không phải bảng lương và không tạo khoản tiền.

## 3. Chưa quyết định

- Loại phép, hạn mức phép, nghỉ có lương/không lương và theo giờ. Nửa ngày đã chốt theo ADR-0021.
- Hủy đơn, duyệt thay, đính kèm và lịch làm việc theo ca.
- Kết nối máy chấm công, khóa kỳ công và quy trình điều chỉnh hồi tố chi tiết. Nhập kết quả Excel được chốt riêng tại mục 6.
- Công thức lương, mức lương, quyền xem lương và kỳ lương.

Các mục trên không xuất hiện trong API hoặc UI của lần triển khai này.

## 6. Nhập bảng công HR từ Excel

**Đã chốt ngày 01/10/2026** theo [ADR-0019](../decisions/0019-attendance-excel-import.md): HR nhập kết quả từ file `.xlsx`, Leader xem Team hiện tại, nhân sự xem bản thân; CEO giữ quyền xem toàn công ty. File nguồn là bản xuất từ HR, không mặc định là bảng đã được chốt.

- Nhận mẫu sheet `Chi Tiet`, từng khối mã/tên nhân viên với ngày, ba cặp Vào/Ra, Trễ/Sớm, Công/T.Giờ/T.Ca1–3. Mỗi file một tháng, tối đa 10 MB/20.000 dòng/500 nhân sự; không nhận công thức.
- Xem trước dữ liệu và lỗi; ghép mã chấm công với Employee. Không tự tạo Employee hoặc ghép theo tên. Lần sau nhớ mapping đã nhập, giữ số 0 đầu mã.
- Chỉ xác nhận được khi mọi mã đã ghép duy nhất và không có lỗi. Import atomic, retry không cộng trùng; thay thế ngày cũ cần chọn rõ. Dữ liệu đổi sau preview trả conflict để tải lại.
- Giữ nguyên kết quả nguồn, phân biệt ô trống và số 0; không tính lại ca, tự trừ phép hay cộng adjustment từ công dự kiến. Tổng tháng cộng giá trị ngày đã nhập; có chỉ báo khi thiếu Công/T.Giờ. Không suy ra ngày chưa nhập là nghỉ.
- Bảng theo nhân sự/ngày có tìm kiếm, lọc Team, chi tiết ngày và lịch sử đợt nhập HR. Snapshot nguồn đã phân tích giữ trong database; API nhập cũ không lưu Excel gốc, luồng đăng thống nhất ADR-0025 lưu nguồn private trong publication; không đưa dữ liệu thật vào fixture/Git.
- Không bao gồm sửa ô trực tiếp, khóa kỳ, kết nối thiết bị, export hoặc tính lương. Retention/xóa lịch sử và sửa mapping thuộc OD-13 chưa chốt.

## 4. Điều kiện đạt

- Nhân sự chỉ xem và gửi đơn của chính mình, trừ người có capability review Team.
- Leader chỉ xem/review ticket của thành viên trong Team mình lãnh đạo.
- HR xem bảng công toàn công ty nhưng không được suy ra quyền duyệt đơn.
- Server kiểm account/employment, capability, scope và object state.
- Tạo và review đơn có audit; endpoint nhạy cảm có automated tests.
- Bảng công không trả CCCD, địa chỉ, credential hoặc field hồ sơ nhạy cảm.

## 5. Tài liệu liên quan

- [Contract Leave/Attendance](../architecture/leave-attendance-contract.md)
- [Acceptance scenarios](../testing/leave-attendance-acceptance.md)
- [Identity và phân quyền](../architecture/identity-and-authorization.md)

## Bổ sung demo 06/10

**Đã chốt 03/10/2026:** [ADR-0021](../decisions/0021-hr-demo-half-day-and-workflow.md) bổ sung nửa ngày, thứ Bảy cả ngày, từ chối bắt buộc lý do, thông báo đơn mới và lịch nghỉ approved own/Team không có lý do nghỉ. Công dự kiến truy vấn lại theo lịch mới cả với tháng cũ, không sửa kết quả công thực tế đã nhập. Quyền duyệt vẫn một cấp Leader; HR không được duyệt thay. Implementation chờ nghiệm thu sản phẩm; mốc 06/10 là demo local.

## Bảng công Team — 05/10/2026

**Đã chốt** theo [ADR-0023](../decisions/0023-team-attendance-publications.md): HR chọn Team/tháng, tải một ảnh PNG/JPG hoặc XLSX tối đa 10 MB → xem trước → đăng bảng. Nhân sự trong Team hiện tại xem toàn bộ bảng đã đăng; Leader thêm Team lãnh đạo, HR/CEO xem toàn công ty. Bản xem trước chỉ người HR tạo được xem/đăng/hủy. File nguồn private, mỗi lần đăng là một phiên bản bất biến. Giữ lịch sử bản cũ; khi phiên bản nền đã đổi, trả conflict và yêu cầu xem trước lại.

Ảnh được hiển thị nguyên bản; Excel xem các ô nguồn, không chạy công thức hoặc tự tính công. Preview bảng lớn được giới hạn và ghi rõ giới hạn, có tải nguyên file. Không tự kiểm chứng file chứa đúng người của Team: HR kiểm nội dung trước khi đăng. Đây là kênh phát hành bảng công, không thay AttendanceRecord, công dự kiến hay quyền đọc công riêng theo ADR-0019. Implementation cần kiểm chứng và nghiệm thu trước sử dụng thật.

### Hiển thị Excel được duyệt sửa 05/10/2026

Người dùng yêu cầu sửa theo kế hoạch giữ định dạng nguồn: ô gộp, màu chữ/nền, đường viền, căn chữ, chiều rộng cột và chiều cao dòng. Cache preview schema 3 lưu giá trị + danh mục style đã chuẩn hóa + indices + vùng merge + kích thước. Không nhận HTML/CSS tùy ý từ file, không chạy công thức. Tối đa 5 sheet hiển thị, 20.000 dòng/40 cột mỗi sheet; UI chỉ render 100 dòng/trang, có chọn trang, phóng to, cuộn ngang và toàn màn hình. File nguồn có thể khác bố cục ảnh mockup; không tự tổng hợp bảng ngang. Màu theme/tint được giữ. Biểu đồ, conditional formatting và định dạng số tùy biến chưa được mô phỏng đầy đủ.

Làm mới cache bằng `refresh_team_board_previews` không đổi file gốc, tác giả, thời điểm đăng hoặc phiên bản; quyền xem/tải và AttendanceRecord giữ nguyên. Dùng đúng file giả 60 nhân sự (2.160 dòng/180 vùng merge) kiểm tra trang cuối và đổi sheet.

## Giao diện Staff gọn theo mockup B — 05/10/2026

Người dùng chọn B: Staff chỉ có hai thao tác **Xin nghỉ** và **Xem bảng công**. Khi vào Nghỉ & Công mặc định xem bảng công tháng hiện tại; Team lấy theo API scope, không yêu cầu tự chọn khi chỉ một Team. Bảng mở bản mới nhất của tháng; tải file, ghi chú và lịch sử nằm trong menu tùy chọn. Ngày nghỉ đã duyệt nằm trong danh sách đơn ở Xin nghỉ, bỏ tab lịch nghỉ và công riêng khỏi giao diện Staff. Đây là giảm menu, không xóa AttendanceRecord, API hay quyền server. HR/Leader và người có capability quản trị giữ workspace hiện tại.

## Bảng công cả tháng theo Team — 05/10/2026

**Lịch sử giao diện 05/10, đã thay bằng ADR-0025 bên dưới.** Theo [ADR-0024](../decisions/0024-team-scoped-attendance-month-grid.md), HR vào Nghỉ & Công → Chấm công, chọn Team/tháng → Nhập Excel → ghép dòng chưa khớp trong bảng ngày của cả tháng → Xác nhận cập nhật công. Mẫu hiện hỗ trợ là sheet Chi Tiet theo ADR-0019; không mặc định đọc mọi bảng Excel ngang. Mapping đã lưu dùng lại; không tự ghép tên. Team ngoài phạm vi hoặc tháng khác bị chặn ở server; chuyển Team sau preview cũng phải tải lại. Tổng công giữ từ nguồn, không suy diễn ngày trống thành nghỉ hoặc tự chuyển x/P/tv. Bảng công Team vẫn đăng ảnh/XLSX nguyên bản; đọc ảnh/OCR chưa triển khai vì engine và quy tắc nhận dạng chưa chốt. Staff mở Công của tôi đã cập nhật trong Xem bảng công để xem kết quả riêng; quyền đọc API không mở cho đồng nghiệp.

API bổ sung `GET /api/v1/leave/attendance-imports/options/` chỉ HR có capability nhập, trả UUID/tên Team active. Preview nhận thêm `team_uuid` và `month` tùy chọn để tương thích client cũ; client mới gửi cả hai. Team được giữ trong snapshot source, employee_options giới hạn Team và employment hợp lệ; commit kiểm lại membership. Không có migration trong lần sửa này.

## Một mục Bảng công — 06/10/2026

**Đã chốt** theo [ADR-0025](../decisions/0025-unified-attendance-publication.md), thay các hướng dẫn menu ngày 05/10: Nghỉ & Công có một mục **Bảng công**, gom Bảng công Team và Chấm công. Leader xem Team/tháng, không có nút nhập hoặc đăng. HR chọn Team/tháng và một file ảnh/Excel → Xem trước → Đăng bảng công. Tiêu đề tự đặt; ghi chú tùy chọn. Cập nhật 06/10 theo phản hồi mới: bỏ Công dự kiến và Tham khảo cho HR khỏi giao diện mọi vai trò. Backend dự kiến/điều chỉnh và dữ liệu cũ được giữ; không đưa ước tính vào bảng HR đã đăng. HR có **Thay ảnh** trên ảnh hiện tại → chọn PNG/JPG mới → Xem trước → Lưu thay đổi. Team/tháng giữ nguyên; trước khi lưu Team vẫn thấy bản đang đăng. Lưu tạo bản mới nhất, giữ nguyên ảnh cũ trong **Lịch sử**. Lịch sử là các lần HR đăng bảng cho cùng Team/tháng, để đối chiếu bản cũ; không phải số công hay đơn nghỉ. Không thêm quyền, API xóa hoặc thu hồi bản đã đăng.

Với mẫu **Chi Tiet**, HR ghép những dòng chưa khớp, xác nhận thay thế ngày cũ khi có; một lần đăng cập nhật công cá nhân và phát hành bảng cả tháng cho Team trong cùng transaction. Ảnh và Excel ngoài mẫu chỉ xem nguyên file, không cập nhật số công; UI ghi rõ. File mẫu sai tháng hoặc có lỗi bị chặn. Không OCR, không đổi x/P/tv thành số công, không tính lương. Bản cũ giữ nguyên file/lịch sử; không tự chuyển dữ liệu đã đăng trước thành bảng ngày mới.

Staff vẫn có hai thao tác Xin nghỉ/Xem bảng công; bảng chung chỉ là bản HR đã phát hành. Công của tôi đã cập nhật mở thông tin riêng qua API cũ. API công riêng không mở quyền đọc đồng nghiệp. Homepage và khung MRERP hiện tại giữ nguyên.

## Bảng công theo kỳ — 06/10/2026

**Đã chốt** theo [ADR-0026](../decisions/0026-weekly-images-monthly-excel.md): giữ Đơn của tôi và Bảng công cho mọi vai trò, Leader thêm Cần duyệt. Bỏ tab Lịch nghỉ của tôi/Team, không xóa đơn nghỉ hoặc API lịch nghỉ.

Bảng công chọn Team → tháng → Kỳ xem. Server tự chia Đầu tháng (nếu có ngày làm trước thứ Hai đầu tiên), Tuần 1 trở đi (thứ Hai–thứ Bảy, tuần cuối có thể ngắn), Cả tháng. Không cố định bốn tuần hoặc bỏ ngày ở tháng có năm tuần; Chủ nhật không thuộc ảnh tuần, vẫn có trong Excel tháng. Tháng 10/2026: Đầu tháng 01–03/10, Tuần 1 05–10/10, Tuần 2 12–17/10, Tuần 3 19–24/10, Tuần 4 26–31/10.

HR chọn kỳ tuần/Đầu tháng → Đăng ảnh tuần → PNG/JPG → Xem trước → Đăng bảng công. Ảnh nguyên bản, HR kiểm đúng Team và khoảng ngày; không tự biết công của ai hoặc cập nhật số công. Chọn Cả tháng → Nhập Excel tháng → XLSX; mẫu Chi Tiet được ghép Employee và cập nhật công atomic như ADR-0025, ngoài mẫu chỉ xem nguồn có thông báo. File tối đa 10 MB.

HR thay ảnh mới nhất trong kỳ bằng Thay ảnh → Xem trước → Lưu thay đổi. Team/tháng/kỳ cố định trong thay ảnh. Lịch sử/conflict riêng từng kỳ; ảnh tuần không thay Excel cả tháng hoặc tuần khác. Bản tháng cũ giữ UUID/file/version và nằm trong Cả tháng, kể cả ảnh trước đây. Chỉ HR đăng; Leader/Staff xem các Team có quyền như trước. Không mở OCR, máy, payroll hoặc sửa mapping. Implementation cần nghiệm thu nghiệp vụ trước dùng thật.


## Excel công tháng — 21/10/2026

**Đã chốt** theo [ADR-0039](../decisions/0039-hr-month-import.md): HR nhập Excel tháng toàn công ty vào bản xem trước riêng, ghép mã nguồn với Employee lần đầu, nhớ sau xác nhận nhập. Giữ tổng công và số nghỉ HR, đối chiếu ngày muộn sau 08:03/về sớm trước 17:30; giờ thiếu tách riêng. Màn hình tổng hợp và chi tiết từng người theo mockup duyệt. Không KPI/lương hoặc chia sẻ file toàn công ty với Team. Dòng tổng HR chưa nối chắc chắn được HR chọn trong xem trước.

## Mã chấm công trên hồ sơ — 22/10/2026

HR cấu hình mã chấm công riêng mã nhân sự theo ADR-0041. Mở lại preview Excel để nhận mã hiện tại; mã chưa có giữ chờ, không dò tên. Thay mã không di chuyển công đã công bố. Mã nhân sự sửa theo ADR-0040.

### Phân nhóm và lọc Team trong bản nhập tháng — 22/10/2026

Theo xác nhận trực tiếp của người sở hữu sản phẩm: tải Excel cả công ty từ bất kỳ Team nào đều nhập theo Employee đã ghép và Team hiện tại của Employee trong ERP. Bản xem trước tách “Chưa khớp nhân sự” và “Đã khớp nhân sự”, có số lượng và bộ lọc Team riêng. Dòng chưa ghép chưa xác định được Team, luôn nằm riêng khi lọc Team (vẫn áp dụng tìm tên/mã). Nhân sự đã ghép ERP nhưng chưa có dòng tổng HR vẫn được đánh dấu chưa đủ điều kiện nhập.

Lọc Team/tìm kiếm chỉ thay phần hiển thị; xác nhận nhập áp dụng toàn bộ người đủ điều kiện trong file, không chỉ các dòng đang thấy. Đổi Team đang xem không làm mất liên kết nháp chưa lưu. Sau nhập, bảng từng Team chỉ hiện công của nhân sự thuộc Team đó; quyền đọc vẫn do API kiểm tra theo ADR-0039.

Theo [ADR-0043](../decisions/0043-hr-attendance-marks-and-summary-edits.md), tổng ngày muộn/về sớm lấy từ ký hiệu M/S trong bảng HR; giờ quẹt chỉ để đối chiếu. HR có nút bút cạnh mỗi nhân sự để sửa riêng công/nghỉ/muộn/sớm, ghi lý do và lịch sử, hoặc trả từng số về nguồn. Nhập lại giữ chỉnh sửa HR.

## Công phép và công tối đa — 22/10/2026

**Đã chốt** theo [ADR-0044](../decisions/0044-paid-leave-workday-cap.md): P là ngày phép tính 1 công. Tổng M của mẫu HR đã cộng phép ở K, nên không cộng P hai lần. Công hiển thị bị giới hạn bởi Công chuẩn B2 của chính file tháng; preview/đã nhập/sửa tổng áp dụng cùng giới hạn. Thiếu B2 hợp lệ thì báo lỗi trước nhập. Các số nghỉ, muộn, sớm giữ nguồn/quy tắc hiện tại. Đây là bổ sung cho nguyên tắc giữ tổng HR ở ADR-0043, không mở payroll hoặc hạn mức phép.

## Người duyệt tự chọn — 23/10/2026

[ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md) thay quy tắc chỉ Leader duyệt ở baseline: Staff gửi Leader Team; Leader gửi CEO, vẫn một cấp và không tự duyệt. Form có Người duyệt được tự điền, chọn trong danh sách hợp lệ nếu có nhiều người. Không có người hợp lệ thì chặn gửi và hướng dẫn liên hệ HR. Không tạo đơn thay, không mở quyền HR duyệt thay. Đơn mới giữ người được chọn; notification chỉ gửi người đó. Đơn cũ chưa gán người theo scope hiện tại; trạng thái và lịch sử giữ nguyên.

## Mở đơn từ chuông — 23/10/2026

Theo [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md), chuông tự cập nhật 30 giây khi trang hiện và khi quay lại cửa sổ. Bấm thông báo mở đúng UUID đơn bằng API kiểm quyền hiện tại; đơn bị thu hồi scope báo lỗi, không mở một đơn thay thế. Giữ thông báo kết quả, chưa thêm email/push.

### Xem trước nhập công — 03/11/2026
Theo yêu cầu người dùng: tách khung Đã khớp chắc chắn (đủ liên kết nhân sự hợp lệ và dòng tổng HR) và HR cần ghép. Desktop hiển thị hai khung cạnh nhau, màn hình hẹp xếp dọc. Các dòng thiếu tổng HR thuộc khung cần ghép dù đã khớp ERP; ghép đủ tự chuyển sang nhóm sẵn sàng. Sửa ghép tạm loại dòng khỏi nhóm nhập đến khi HR bấm Xong. Bộ lọc Team không ẩn các dòng cần xử lý; nút nhập chỉ lấy toàn bộ dòng sẵn sàng trong file. Không thay thuật toán tự nhận mã hoặc ghi dữ liệu chấm công trong thay đổi giao diện này. Kiểm thử E2E dữ liệu giả desktop/mobile đạt cho phân nhóm, lọc Team, sửa ghép, lỗi commit và nhập chọn nhóm.

### Tự ghép mã nhân sự trong file tháng HR — 03/11/2026
Theo xác nhận trực tiếp: mã MRE và họ tên cùng khớp duy nhất với nhân sự đủ điều kiện thì tự đề xuất liên kết khi tải preview, kể cả bản nháp đã lưu. Chuẩn hóa Unicode NFC, hoa/thường và khoảng trắng; không bỏ dấu tên, không suy theo tên gần giống hoặc đổi mã số thuần thành MRE. Không ghi đè liên kết HR/cấu hình hiện có, không dùng cùng một nhân sự cho nhiều dòng, không ghép mã nguồn hoặc mã ERP trùng sau chuẩn hóa. Chỉ thay preview; chưa ghi công hoặc liên kết lâu dài trước xác nhận nhập. Thiếu tổng HR vẫn ở khung cần HR ghép. 13 kiểm thử parser/API/nhận diện đạt; bản nháp tháng 10 thực tế có 65 dòng sẵn sàng và 18 dòng còn cần HR xử lý.
Bổ sung bước commit cùng ngày: mã MRE + tên được kiểm lại khi khóa Employee; không coi đây là thay đổi mã chấm công đã lưu và không tạo liên kết máy chấm công MRE mới. Liên kết cùng mã nguồn trỏ sang người khác vẫn bị chặn. 14 kiểm thử đạt, gồm nhập MRE trong khi đã có mã chấm công khác, không đổi mã cũ, retry không trùng và xung đột thật. Đã chạy xác nhận 65 dòng của bản nháp thật trong giao dịch rollback: đi qua commit thành công, số record/link/import trước và sau không đổi; chưa ghi công thật.


### Nhập bổ sung phần còn lại (03/11/2026)

- Sau khi nhập từng nhóm, giao diện tải lại bản nháp và mở phần còn lại để HR tiếp tục ghép, không yêu cầu tải lại file.
- Tự ghép vẫn yêu cầu mã MRE và tên khớp. Khi HR chọn thủ công người có cùng mã MRE duy nhất, khác cách viết tên không biến thao tác nhập thành đổi mã chấm công; giữ liên kết máy chấm công đã có. Xung đột mã nguồn đã thuộc người khác vẫn bị chặn.
- Kiểm thử API hai lượt trên cùng bản nháp: nhóm đầu, người còn lại do HR ghép với mã MRE và tên nguồn khác; giữ mã máy cũ, gọi lại không nhân đôi công. Bộ kiểm thử liên quan: 14 ca đạt.

- HR được bỏ một dòng đang chờ khỏi đợt nhập của mình. Lưu dòng bị loại trong bản nháp và audit; không xóa Employee, liên kết mã hoặc AttendanceRecord. Giao diện gộp người nhận công và số liệu Excel trong một mục ghép.
