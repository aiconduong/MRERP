# ADR-0154: Chấm công bằng điện thoại và màn Duyệt chấm công (chép từ work.mrecom.vn)

- Status: `Accepted`
- Date: `2026-12-15`
- Deciders: Người sở hữu sản phẩm MRERP
- Related open decision: OD-13 (giải quyết phần "nguồn chấm công"; công thức lương vẫn mở)
- Supersedes: phần "Không kết nối thiết bị / không tự chấm từ giờ vào/ra" của [ADR-0019](0019-attendance-excel-import.md), chỉ cho nguồn điện thoại
- Approval record: 15/12/2026 người dùng gửi ảnh màn "Hôm nay" của work.mrecom.vn và yêu cầu đưa chấm công + màn duyệt lên mrecom.vn; danh sách phải chấm công từ MRE003 trở đi. Trả lời câu hỏi: chép đủ như work; giờ chấm tự vào bảng công; giữ cả work.mrecom.vn; HR, CEO duyệt, Leader xem Team.

## Decision

`leave_domain` có thêm nguồn chấm công điện thoại, chép hành vi `routes/attendance-clock.js` và hai màn `AttendanceClock` / `AttendanceReview` của work.mrecom.vn:

- Nhân sự bấm Vào / Ra trên điện thoại. Giờ do server ghi. Mỗi lần bấm là một sự kiện chỉ thêm, nối chuỗi băm.
- Các lớp kiểm như work, HR bật/tắt ở Thiết lập: wifi văn phòng (so IP), máy đã đăng ký (mỗi người một máy, đổi máy HR duyệt), Face ID / vân tay (passkey WebAuthn, tên miền mrecom.vn), selfie. Mặc định "Chấm nhanh" (chỉ wifi), giống work đang chạy.
- Bất thường (vào nhiều lần, ra khi chưa vào, ảnh không khớp giờ, máy khác lúc đăng ký) chờ HR duyệt.
- Danh sách phải chấm công là nhân sự đang làm việc có mã từ `MRE003` trở đi. Mốc mã là một ô ở Thiết lập, không viết cứng.
- Duyệt chấm công: HR và CEO xem toàn công ty và duyệt (HR không tự duyệt cho mình). Leader chỉ xem tab Hôm nay của Team mình, không duyệt, không xem ảnh.
- Giờ vào đầu tiên / ra cuối cùng (không tính sự kiện bị từ chối) tự ghi vào bảng công tháng: một `AttendanceRecord` mỗi người/ngày thuộc đợt nhập "Chấm công điện thoại" của tháng đó. Muộn/sớm theo luật hiện có (08:03/17:30). Ngày đã có dữ liệu từ file Excel HR thì giữ số Excel, không ghi đè.
- work.mrecom.vn giữ nguyên; dữ liệu hai nơi riêng, không chép lịch sử.

## Bổ sung 16/12/2026 (người dùng duyệt)

- Bảo mật: chỉ cookie HttpOnly của chính trình duyệt mới nhận ra máy; mã máy trong trình duyệt không đủ để tạo khóa. Mỗi máy tạo khóa Face ID / vân tay một lần; muốn tạo lại phải qua HR "Đặt lại thiết bị". Mã thử thách chỉ dùng được một lần kể cả khi gửi đồng thời. IP wifi IPv4 phải khớp đúng cả địa chỉ, hoặc là tiền tố có dấu chấm cuối.
- Khóa có thể mở bằng Face ID, vân tay hoặc mật mã máy.
- Ngoại lệ "Chỉ cần wifi": HR/CEO cho từng người chấm chỉ bằng wifi công ty (không cần máy đăng ký), bắt buộc lý do và có ngày hết hạn (mặc định 7 ngày). Dùng khi máy không có khóa màn hình, hỏng hoặc mất máy. HR không tự cấp cho mình. Lần chấm có cờ thông tin "HR cho chấm bằng wifi", không vào hàng duyệt. Có nhật ký.
- Lịch sử tháng: mỗi người xem tháng của mình (lịch, giờ vào/ra từng ngày, các lần bấm). HR/CEO xem được mọi người, Leader xem người trong Team mình. Muộn/sớm theo luật bảng công 08:03/17:30. Ngày không có dữ liệu không tính là vắng.
- Khung phạt đi muộn chỉ để xem, không áp dụng, không lưu: lần 1–2 không phạt, lần 3 là 80.000đ, mỗi lần sau gấp đôi, tới lần 10. Không trừ lương.
- Thiết lập hiện ba cách chấm dưới dạng thẻ, mỗi thẻ ghi "Chặn được" và "Nhân sự cần".
- Không chép dữ liệu tháng 11–12 từ work.mrecom.vn.
- Migration: thêm 4 cột vào `clock_domain_workmode` (`schema/erp-clock-wifi-only.sql`).

## Bổ sung 16–17/12/2026 (người dùng duyệt)

- Bỏ khung phạt đi muộn. Lịch sử có 3 ô Công (trên công chuẩn của tháng), Ngày nghỉ (kèm số chờ duyệt) và Phép còn lại; nút Xin nghỉ mở form xin nghỉ.
- Phép: mỗi tháng 1 ngày, không cộng dồn, chỉ nhân sự Chính thức (theo trạng thái hiện tại vì hồ sơ chưa có ngày lên chính thức); mọi đơn nghỉ đã duyệt đều trừ phép.
- Lịch sử tô đỏ ngày nghỉ, quên chấm hoặc ngày làm việc đã qua mà không chấm; tô vàng ngày đi muộn hoặc về sớm.
- Thẻ thiết bị hiện tên máy và cách xác minh; nút "Đổi" tạo lại khóa trên cùng máy (chứng minh bằng khóa cũ). Máy khác vẫn chờ HR duyệt.
- Bảng công theo mẫu Sheet HR "BẢNG CÔNG THÁNG": một lưới cả công ty (lọc Team/Khối), cột Ngày công chính thức, Ngày công thử việc, Thử việc 3 ngày đầu, Phép SD, Ngày lễ, Tổng, Muộn, Về sớm, Số ngày nghỉ và một cột mỗi ngày. ERP tự điền ký hiệu (x, x/2, m, s, m/s, P, P/2, L, tv, tv/2, t3, ?) từ giờ chấm, file Excel HR, đơn nghỉ đã duyệt, ngày lễ, trạng thái và ngày nhận việc; "t3" là 3 ngày làm việc đầu từ ngày nhận việc. HR/CEO bấm ô để sửa (có ghi chú, có nhật ký, trả về tự động được); Leader xem Team mình, nhân sự xem dòng của mình. Ngày làm việc đã qua không có ký hiệu tính là nghỉ; ngày trước ngày nhận việc không tính. Nhập Excel và màn kiểm tra file giữ nguyên.
- Migration: bảng mới `clock_domain_sheetcell` (`schema/erp-clock-sheet.sql`).
- Thiết lập (17/12): bấm thẻ cách chấm thì hỏi lại rồi lưu ngay; Giờ làm có nút Lưu riêng. Vào ca + "Cho phép muộn" (mặc định 3 phút) và Hết ca là một luật muộn/sớm chung cho Hôm nay, Lịch sử và Bảng công (mặc định vẫn 08:03 / 17:30). File Excel HR nhập theo màn Nghỉ & Công giữ luật 08:03 / 17:30 của nó.
- Mạng văn phòng hiện số người dùng từng mạng (bấm để xem tên); "Mạng nhân sự đang dùng" đổi thành "Mạng ngoài văn phòng": chỉ địa chỉ chưa phải văn phòng trong 7 ngày qua, có nút Thêm vào văn phòng, không tính tài khoản quản trị.
- Bổ sung 19/12/2026 (người dùng yêu cầu): bỏ khung "Mạng ngoài văn phòng" khỏi Thiết lập. Máy chủ vẫn ghi mạng nhân sự dùng; thêm wifi công ty bằng "Thêm mạng này" hoặc gõ IP.
- Người dưới "Chấm từ mã" mà đã đăng ký máy vẫn hiện ở Nhân sự & thiết bị để HR đặt lại.
- Migration: cột `clock_domain_office.late_grace` (`schema/erp-clock-grace.sql`).
- Nửa ngày (17/12): Giờ làm có "Vào ca sáng" (08:00) và "Vào ca chiều" (13:30), hết ca sáng 12:00 theo khung đã chốt ở OD-31. Vào từ 12:00 trở đi là nghỉ buổi sáng, muộn tính từ vào ca chiều + cho phép muộn. Ra trước hoặc đúng vào ca chiều là nghỉ buổi chiều, sớm tính tới 12:00. Ngày đó được 0,5 công. Bảng công ghi P/2 nếu có đơn nghỉ nửa ngày đã duyệt và còn phép, ngược lại ghi x/2 (nửa buổi còn lại là nghỉ không phép); chỉ chấm trong giờ nghỉ trưa thì ghi 0. Đơn nghỉ buổi sáng đã duyệt thì vào lúc nào trước giờ chiều cũng không tính muộn. Áp cho Hôm nay, Lịch sử và Bảng công; file Excel HR nhập ở Nghỉ & Công giữ luật cũ. Migration `schema/erp-clock-halfday.sql` (cột `pm_start`, `am_end`).

## Bổ sung 18/12/2026: Xuất bảng công (người dùng duyệt)

Người dùng yêu cầu (18/12): "HR có thể import/export excel hoặc PNG", "PNG thì chỉ export (theo tuần theo tháng)". Sau khi xem mockup, người dùng bỏ phần nhập: "bỏ tính năng import, chỉ để lại mỗi export". Người dùng duyệt mockup `output/mockups/bang-cong-xuat.html`: "Duyệt, làm thật".

- Bảng công có nút **Xuất**, cạnh nút Nhật ký. Chỉ người sửa được bảng thấy nút này (`can_edit`: HR, CEO, admin).
- **Ảnh PNG**: một tuần (thứ Hai – Chủ nhật, cắt theo tháng) hoặc cả tháng. Có xem trước trong hộp.
- **Excel (.xlsx)**: cả tháng. Gồm STT, mã, họ tên, Team, từng ngày, các cột tổng; dòng tiêu đề được cố định.
- Chỉ xuất những người đang xem theo bộ lọc Team, khối và ô tìm.
- Cột tổng: bản cả tháng lấy đúng số đang hiện trên Bảng công (số HR gõ tay được ưu tiên). Bản một tuần tự tính từ các ngày trong tuần.
- File được tạo ngay trên trình duyệt từ dữ liệu bảng đã tải (`src/leave/SheetExport.tsx`, `sheetImage.ts`, `xlsx.ts`). Không thêm API, không thêm thư viện.
- Không có nhập Excel vào bảng công.
- Cùng đợt: Nhật ký bảng công gọn lại (nhóm theo ngày, mỗi dòng: giờ, người, ô đổi). Dòng ký hiệu dưới bảng gom thành nhóm.

## Bổ sung 22/12/2026: Máy đã có khoá tự xác minh lại (người dùng duyệt)

Mất cookie máy (mở từ biểu tượng màn hình chính, xóa dữ liệu trang, tab ẩn danh) thì máy cũ bị coi là máy mới. Người dùng chọn "Cho tự xác minh", không phải chờ HR.

- Trình duyệt chưa được nhận ra, đang chờ duyệt hoặc đã bị thay: nếu người đó có máy đã duyệt và đã tạo khoá thì xác minh bằng khoá đó để dùng tiếp (`device/rekey/`, `recover`). Yêu cầu đổi máy mà chính trình duyệt này đã gửi được rút lại. Có nhật ký `device_recovered`.
- `status/` trả thêm `device.can_recover` để màn Chấm công hiện nút xác minh.
- Vẫn chờ HR: máy chưa từng tạo khoá và máy không có khoá cũ. Máy HR đã từ chối thì không tự xác minh được.
- Giới hạn đã chấp nhận: khoá có thể đồng bộ qua iCloud, nên iPhone khác dùng chung Apple ID cũng có thể xác minh được.
- Bỏ giới hạn 3 lần mỗi ngày khi gửi yêu cầu đổi máy và nhờ HR đặt lại (người dùng: "yêu cầu bao nhiêu lần cũng được"). Mỗi người vẫn chỉ có một yêu cầu đổi máy đang chờ, HR vẫn duyệt từng yêu cầu.

## Bổ sung 22/12/2026: Giao diện cho máy cũ và máy không có khoá

- Màn Chấm công hiện nút "Xác minh" khi `device.can_recover`; "Đổi sang máy này" vẫn chờ HR duyệt.
- Chrome trên Android báo `NotSupportedError: Not implemented` khi thiếu Google Play Services hoặc bản quá cũ: hiện cách xử lý bằng tiếng Việt.
- "Nhân sự & thiết bị" có nút "Cho chấm bằng wifi" cho từng người (API "Chỉ cần wifi" đã có từ 16/12 nhưng chưa có nút): lý do, ngày hết hạn, ghi nhật ký ai bật và đến ngày nào.
- Chấm bằng wifi trên máy đã đăng ký cho người khác có cờ `other_device` và chờ HR duyệt. Giới hạn: chỉ nhận ra khi trình duyệt còn cookie máy của người kia.
- Bổ sung 22/12/2026 (người dùng duyệt mockup): điện thoại đi qua iCloud Private Relay hoặc Cloudflare 1.1.1.1 / WARP thì màn Chấm công báo "Máy đang ẩn địa chỉ mạng" và chỉ cách tắt, thay cho "Không phải wifi công ty". Chỉ đổi lời báo: vẫn phải đúng wifi công ty mới chấm được. VPN khác có thể không nhận ra.
- Giao diện biên dịch CSS cho Safari 15 (`build.cssTarget`): iPhone dưới iOS 16.4 không đọc được media query dạng `width >= 1024px`, nên menu luôn che trang.

## Trade-offs và giới hạn

Passkey gắn theo tên miền: máy đã đăng ký ở work.mrecom.vn phải đăng ký lại trên mrecom.vn. Ảnh selfie lưu trong CSDL, xóa sau 90 ngày. Không trừ tiền, không tính lương, không đổi công thức công từ Excel.

## Migration và kiểm chứng

Chỉ thêm bảng mới (`schema/erp-clock.sql`), không sửa bảng cũ. Test: chấm khi đúng/sai wifi, chưa có máy, máy người khác, bất thường vào hàng duyệt, HR không tự duyệt, Leader chỉ thấy Team và không duyệt được, nhân sự không vào màn duyệt, danh sách từ MRE003, giờ chấm vào bảng công và không đè số Excel.
