# Tóm tắt các quyết định tới 24/12/2026

Các dòng này trước đây nằm trong `AGENTS.md`, chuyển sang đây nguyên văn. File đã đóng: **không thêm dòng mới**. Quyết định sau ngày này là các file riêng trong thư mục, tên bắt đầu bằng ngày. "Baseline ở trên" hay "phần bên dưới" trong các dòng này là nói tới `AGENTS.md`.

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](../product/hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

**Cập nhật được duyệt 01/10/2026:** [ADR-0019](0019-attendance-excel-import.md) cho phép nhập kết quả chấm công Excel HR. Kết nối máy và payroll vẫn ngoài phạm vi.

**Cập nhật được duyệt 02/10/2026:** [ADR-0020](0020-stars-redemption-and-recognition.md) mở catalog/đổi thưởng, hạn mức sao Team và ghi nhận trong Đánh giá nhân sự; thay giới hạn reward chưa chốt ở baseline trên. Ngân sách tiền mặt tổng CEO còn hoãn.

**Cập nhật được duyệt 19/11/2026:** [ADR-0093](0093-official-request-approval.md) thêm module Yêu cầu chính thức (`approval_domain`) trong MRERP Core: luồng duyệt chi tiền và trình ký, vị trí phê duyệt, Lưu trữ. Không gửi WhatsApp thật (OD-30) và chưa đọc ASSETCONTROL (OD-32).

**Cập nhật được duyệt 20/11/2026:** [ADR-0100](0100-purchase-approval-and-payment-flow.md) thay "Đề nghị chi tiền" và "Phê duyệt thanh toán" bằng Duyệt chủ trương (có cho mua không) và Đề nghị thanh toán (Kế toán trưởng khoá cuối), giữ nguyên màn hình Yêu cầu. Thủ quỹ tự đề xuất chưa quyết định.

**Cập nhật được duyệt 21/11/2026:** [ADR-0104](0104-payment-flow-purchase-head-and-assistant.md): Đề nghị thanh toán đi Leader → Trưởng bộ phận mua → KT thanh toán → KT tổng hợp → Kế toán trưởng → Trợ lý → CEO → Thủ quỹ chi → Kế toán trưởng khoá. Ở luồng này Trợ lý có bước riêng, không duyệt thay CEO.

**Cập nhật được duyệt 27/11/2026:** [ADR-0110](0110-request-stand-in-handler.md): ở Yêu cầu chính thức, bước chưa có người thì người tạo chọn người xử lý (bất kỳ ai đang làm việc, trừ chính mình), thay cho việc chặn gửi.

**Cập nhật được duyệt 28/11/2026:** [ADR-0112](0112-manual-ad-cost-rows.md): màn CRM Quảng cáo cho thêm/sửa/xóa dòng chi phí nhập tay, cộng vào CPQC. Leader/CEO cả Team; nhân sự Ads chỉ dòng của mình.

**Cập nhật được duyệt 28/11/2026:** [ADR-0113](0113-leader-adds-ad-accounts.md): Leader/CEO thêm tài khoản quảng cáo Facebook bằng ID ở bảng CPQC (nút + và popup, giao diện giữ nguyên).

**Cập nhật được duyệt 28/11/2026:** [ADR-0116](0116-connection-search.md): ô Tìm ở Cấu hình kết nối (chỉ Team đang mở; tài khoản QC, ID, page, nhân sự).

**Cập nhật được duyệt 28/11/2026:** [ADR-0117](0117-payment-without-purchase.md): Đề nghị thanh toán không bắt buộc chủ trương (chọn chủ trương thì vẫn kiểm như ADR-0100).

**Cập nhật được duyệt 01/12/2026:** [ADR-0120](0120-payment-pick-handlers-per-position.md): Đề nghị thanh toán cho người tạo chọn người từng vị trí như Cài đặt (điền sẵn theo Cài đặt; Leader của người tạo và CEO cố định), chỉ áp cho yêu cầu đó.

**Cập nhật được duyệt 02/12/2026:** [ADR-0121](0121-ads-code-on-erp-profile.md): hồ sơ nhân sự ERP có ô Mã Ads (HR và Leader sửa); CRM tự điền vào bảng Mã Ads của Team, lệch thì theo ERP.

**Cập nhật được duyệt 02/12/2026:** [ADR-0122](0122-manual-report-tabs-and-code-orders.md): Leader/CEO thêm tab theo mã Ads hoặc nhân sự ERP ở Báo cáo; đơn có mã chưa ai giữ vào dòng "Nhân sự mới · MÃ" của Team, gắn mã thì chuyển sang người; Facebook không giữ đơn có mã.

**Cập nhật được duyệt 02/12/2026:** [ADR-0123](0123-report-new-view-and-clean-theme.md): Báo cáo chi phí có nút Cũ / Mới (mặc định Mới), bỏ tab tên nhân sự (bấm tên trong bảng để mở), giao diện sáng. Không đổi cách tính số.

**Cập nhật được duyệt 02/12/2026:** [ADR-0124](0124-several-facebook-tokens-per-team.md): CPQC Facebook cho mỗi Team nhiều token (Token 1…N như khóa POS), thêm/đổi/xóa được bất kỳ ô nào; tài khoản chỉ ngừng tính khi không token nào thấy. Google gỡ được cả MCC cuối.

**Cập nhật được duyệt 03/12/2026:** [ADR-0125](0125-team-blacklist-from-sheet.md): Sheet có loại "Danh sách đen" (tab `sdt`, đọc mỗi 10 phút, chỉ áp Team đã dán); blacklist khớp số 639/09/9 như nhau; hồi tố đơn tháng 12 EDU bằng lệnh `apply_team_blacklist`.

**Cập nhật được duyệt 03/12/2026:** [ADR-0126](0126-sheet-tab-problems-per-sheet.md): tab Sheet của Team mở từng Sheet ra việc cần làm (tính từ dữ liệu CRM, chạy cả khi không có Sheet), vì sao doanh số lệch (tỷ giá trước), đơn chỉ một bên và tài khoản QC Sheet có mà CRM chưa đọc. Chỉ đọc.

**Cập nhật được duyệt 03/12/2026:** [ADR-0127](0127-utm-nickname-as-ads-code.md): đơn POS không có mã mà link ghi biệt danh (187, 4Dtu01, H1…) thì biệt danh là mã của đơn, vào "Nhân sự mới · BIỆT DANH" cho tới khi Leader gắn người; tính lại tháng hiện tại bằng `apply_utm_nicknames`.

**Cập nhật được duyệt 03/12/2026:** [ADR-0128](0128-erp-only-ads-identity.md): chỉ hồ sơ ERP gắn mã Ads cho người (CRM thôi thêm/gỡ mã, bỏ tab theo mã); mã chưa có người vào một dòng "Chưa nhận diện" mỗi Team cho CPQC và doanh số, ERP điền mã thì số cũ tự về người.

**Cập nhật được duyệt 03/12/2026:** [ADR-0129](0129-people-two-views-org-chart.md): Nhân sự còn Danh bạ và Sơ đồ tổ chức (bấm từng người để xem/sửa, quản lý Team và Leader trên sơ đồ; Staff chỉ thấy Team mình); bỏ tab Team và Nhật ký; giao diện mới chỉ module Nhân sự.

**Cập nhật được duyệt 03/12/2026:** [ADR-0130](0130-pos-marketer-as-ads-code.md): đơn POS lấy mã Ads từ tên marketer (người chạy Ads POS gán) sau ô Ads của form và trước link; luật cũ giữ nguyên; đơn đã tính không tự chuyển người.

**Cập nhật được duyệt 03/12/2026:** [ADR-0131](0131-feed-tz-layout-highlights.md): Bảng tin theo bố cục tz (ô đăng gọn, dải cảm xúc, bình luận bong bóng) với cột phải sinh nhật (chỉ ngày/tháng), người mới 30 ngày, ghi nhận sao; lọc Chính thức / Team của tôi. Không ghim, @ hay hashtag.

**Cập nhật được duyệt 03/12/2026:** [ADR-0132](0132-feed-pin-and-edit.md): Bảng tin có Ghim (HR/CEO, tối đa 3 bài) và Chỉnh sửa (tác giả, chỉ chữ) ở menu "⋯"; xóa hỏi bằng hộp xác nhận trong app.

**Cập nhật được duyệt 04/12/2026:** [ADR-0135](0135-feed-scoreboard-top-sales-and-menu.md): Bảng tin kiểu "Bảng điểm" đầy chiều ngang, khối Top doanh số (3 tên + Team từ bảng Ads Đổi thưởng, CRM `top=3` giữ chung 10 phút), menu trái ERP mới với thẻ tài khoản ở chân; bỏ hộp chờ xác nhận chính thức ở Nhân sự.

**Cập nhật được duyệt 04/12/2026:** [ADR-0136](0136-winter-effect-newest-newcomer-ranking-redesign.md): bánh răng có công tắc "Hiệu ứng" mùa đông (tuyết, ảnh người tuyết làm nền đầu trang Bảng tin và Đổi thưởng, viền Giáng sinh ở khung phải Bảng tin; không nhận chuột); thẻ quà dùng ảnh thật CC0; Người mới chỉ chào 1 người mới nhất, không phải admin; Đánh giá & Đổi thưởng giao diện mới, Bảng xếp hạng đọc CRM khi đồng bộ tắt.

**Cập nhật được duyệt 04/12/2026:** [ADR-0133](0133-pos-campaign-as-ads-code.md): đơn POS lấy người theo campaign Google/Facebook của Team trên link (sau ô Ads của form, trước marketer và link); đơn tháng hiện tại đã tính chuyển bằng lệnh `apply_pos_campaigns` có Audit.

**Cập nhật được duyệt 04/12/2026:** [ADR-0134](0134-pos-canceled-orders-auto-excluded.md): đơn POS đã hủy mà chưa tính thì CRM tự loại ("Tự loại: POS đã huỷ đơn"), không vào Cần kiểm tra; đơn POS còn mới chờ sale đặt giá rồi tự tính; đơn đã tính không đổi; đơn chờ cũ dọn bằng lệnh `apply_pos_canceled`.

**Cập nhật được duyệt 04/12/2026:** [ADR-0137](0137-recount-counted-pos-orders-changed-on-pos.md): đơn POS đã tính mà sale đổi gói hoặc hủy trên POS được tính lại theo bản POS mới nhất bằng lệnh `apply_pos_updates` (tháng hiện tại, có Audit).

**Cập nhật được duyệt 04/12/2026:** [ADR-0075](0075-mkt-viewer-sales-display.md): mọi tổng doanh số hiển thị là 90% (cả bảng xếp hạng, Top doanh số, KPI, Quản lý đơn hàng, tab Sheet); giá từng đơn, COD và dữ liệu lưu giữ nguyên.

**Cập nhật được duyệt 04/12/2026:** [ADR-0138](0138-pos-webcake-orders-for-teams-without-webhook.md): Team chưa nối webhook Webcake (Malaysia) tắt "chỉ nhận đơn LadiPage" để CRM nhận cả đơn Webcake trên POS; đơn cũ nhận bằng lệnh `apply_pos_webcake`.

**Cập nhật được duyệt 04/12/2026:** [ADR-0139](0139-staff-landing-pages-decide-order-person.md): màn mới "Page theo nhân sự" mở từ dòng tên nhân sự ở Cấu hình kết nối → Doanh số (màn hiện tại giữ nguyên); nhân sự và Leader thêm/sửa/xóa page LadiPage/Webcake (mỗi page một người); đơn không có mã Ads nào thì tính cho người giữ page, chỉ đơn mới.

**Cập nhật được duyệt 05/12/2026:** [ADR-0140](0140-backend-nodejs.md): backend ERP và CRM chuyển sang Node.js (TypeScript, Fastify, Drizzle, BullMQ) ở `apps/node-backend`, giữ nguyên API; lên prod từng đợt sau khi so khớp với Django; trong lúc chuyển tạm dừng tính năng mới.

**Cập nhật được duyệt 07/12/2026:** [ADR-0143](0143-node-fresh-data-start.md): Node lên prod một lần với dữ liệu bắt đầu lại (giữ bảng; chép nhân sự, Team, cấu hình CRM; CRM tháng 12 tải lại); thay phần lên từng đợt và so API của ADR-0140.

**Cập nhật được duyệt 07/12/2026:** [ADR-0145](0145-calendar-and-taskboard-from-work-mrecom.md): thêm "Lịch" và "Quản lý Task" ở nhóm Làm việc, chép y nguyên giao diện và quyền của work.mrecom.vn (không chép dữ liệu). Admin Lịch là CEO và HR, admin Task chỉ là CEO. "Giao việc & Tiến độ" giữ luật cũ.

**Cập nhật được duyệt 08/12/2026:** [ADR-0146](0146-notes-from-work-mrecom.md): thêm "Ghi chú" ở nhóm Làm việc, chép từ work.mrecom.vn (thư mục, chia sẻ Xem/Sửa, trình soạn thảo); ghi chú là của riêng người tạo; chưa có link công khai.

**Cập nhật được duyệt 09/12/2026:** [ADR-0147](0147-org-chart-blocks-logo-views.md): Sơ đồ tổ chức chỉ hiện người đang làm việc, theo Thị trường → Nhóm → khối (Nhóm gộp Team như Trend; chia Ads/Test hoặc Google/Facebook), logo Team do Leader/HR/CEO đặt ở bánh răng, 4 kiểu xem như Lark; Bảng tin chọn được từng người.

**Cập nhật được duyệt 09/12/2026:** [ADR-0148](0148-page-holder-backend-and-unheld-codes.md): đơn không mã hoặc mã không ai giữ trên ERP tính cho người giữ page (gắn bằng lệnh, chưa có màn); áp cả tháng 12; homepana.top/homemelo.top cho MRE015.

**Cập nhật được duyệt 10/12/2026:** [ADR-0149](0149-shopee-ads-and-orders-reader.md): CRM đọc chi phí Shopee Ads và đơn Shopee qua app công ty (bộ đọc riêng, chỉ đọc); Team cấu hình thì Team nhận; mỗi shop gắn một nhân sự; mở lại Team Sàn; đọc từ 01/12; chỉ bật worker Shopee.

**Cập nhật được duyệt 11/12/2026:** [ADR-0150](0150-stock-tool-outside-crm-first.md): tool tồn kho là chương trình riêng ngoài CRM (chỉ đọc POS, gộp nhiều Team, trang web riêng đăng nhập bằng ERP, Team nào xem Team đó), sau này nhập vào CRM; ngoại lệ của quy tắc không chia microservice, chưa lên prod.

**Cập nhật được duyệt 15/12/2026:** [ADR-0151](0151-two-star-wallets-and-bill-redemption.md): Sao có ví tặng (50 sao/tháng, tối đa 5 sao mỗi lần, sang tháng về đủ) và ví nhận; 1 sao = 1.000đ; bỏ hạn mức sao Team; đổi quà bằng bill, Kế toán thanh toán xác nhận chuyển tiền.

**Cập nhật được duyệt 15/12/2026:** [ADR-0152](0152-documents-from-work-mrecom-drop-task-screen.md): bỏ màn "Giao việc & Tiến độ"; "Tài liệu" thay bằng bản của work.mrecom.vn (soạn văn bản, nhúng Google Sheet, chia sẻ người hoặc Team); JD Tuyển dụng vẫn ở kho cũ.

**Cập nhật được duyệt 15/12/2026:** [ADR-0153](0153-hiring-request-without-jd.md): yêu cầu tuyển không có JD chỉ cần tên vị trí để gửi và duyệt; tin không có hạn vẫn công khai. Form giữ nguyên.

**Cập nhật được duyệt 15/12/2026:** [ADR-0154](0154-phone-clock-in-from-work-mrecom.md): chấm công bằng điện thoại và màn Duyệt chấm công chép từ work.mrecom.vn (từ MRE003); giờ chấm tự vào bảng công, không đè ngày từ Excel; HR/CEO duyệt, Leader xem Team. Máy chấm công và payroll vẫn ngoài phạm vi.

**Cập nhật được duyệt 15/12/2026:** [ADR-0155](0155-add-employee-name-join-date-cv-source.md): Thêm nhân sự chỉ bắt buộc mã + họ tên; thêm ngày nhận việc, link CV, nguồn tuyển (danh mục) và chọn trạng thái Thử việc/Chính thức/Tạm nghỉ.

**Cập nhật được duyệt 16/12/2026:** [ADR-0156](0156-person-sales-targets-week-month.md): Báo cáo chi phí có nút Mục tiêu tuần / Mục tiêu tháng cho từng nhân sự (Leader/CEO đặt; tuần mặc định chia từ tháng; chưa đặt thì hiện gợi ý).

**Cập nhật được duyệt 16/12/2026:** [ADR-0157](0157-test-ranking-cost-tie-break-and-trello-name.md): bảng Test xếp theo số mã win, cùng mã thì chi phí mỗi mã thấp hơn xếp trên; bục xếp hạng ở Ads và Test; app Trello công ty hiện tên MRE Trello. API chung hệ sinh thái chưa quyết định.

**Cập nhật được duyệt 16/12/2026:** [ADR-0158](0158-feed-rail-newest-codes-top3-stars.md): cột phải Bảng tin: người mới là 2 mã MRE cao nhất, sinh nhật từ hồ sơ, Ghi nhận chỉ 3 người (bỏ MRE0/MRE001/MRE002).

**Cập nhật được duyệt 16/12/2026:** [ADR-0159](0159-one-star-wallet-opening-and-monthly-stars.md): Sao còn một ví một số dư (mở ví 100 sao, mỗi tháng +50; tặng chuyển sao từ số dư, đổi quà trừ cùng số dư); khối Bảng tin đổi thành "Ngôi sao tháng" (sao nhận trong tháng).

**Cập nhật được duyệt 16/12/2026:** [ADR-0160](0160-ads-ranking-money-tiers-and-estimated-profit.md): Bảng xếp hạng Ads và Top doanh số hiện tiền theo mốc 100M (máy chủ chỉ trả mốc); tab Doanh số − CPQC có số tạm tính.

**Cập nhật được duyệt 16/12/2026:** [ADR-0161](0161-admin-panel-permission-matrix.md): trang Quản trị hệ thống có ma trận phân quyền (cột cấp bậc và chức danh, bấm ô đổi thật, có nhật ký); CEO, Quản trị và HR mới đưa người vào vai trò có quyền nhạy cảm.

**Cập nhật được duyệt 17/12/2026:** [ADR-0162](0162-late-arrival-request.md): một form chung Nghỉ / Đến muộn / Về sớm (công tắc 3 loại; ngày + buổi hoặc số phút; duyệt và HR theo dõi như đơn nghỉ); đơn muộn/sớm không bao giờ là nghỉ, bảng công vẫn tính muộn/sớm dù duyệt hay không.

**Cập nhật được duyệt 18/12/2026:** [ADR-0163](0163-profile-contact-bank-and-first-login-confirm.md): hồ sơ có SĐT, email, ngân hàng, số tài khoản, ảnh QR (chỉ HCNS/CEO và chính người đó); mỗi người xác nhận hồ sơ một lần khi đăng nhập; HCNS sửa ngày ở Bảng công phải ghi lý do.

**Cập nhật được duyệt 18/12/2026:** [ADR-0164](0164-company-days-remote-unpermitted-carry-leave.md): HR/CEO khai Ngày nghỉ chung (Thử việc / Chính thức; 1, 1,5, 2 công hoặc trừ phép); Leader mở trước thì nhân sự mới có nút Làm remote; Lịch sử chấm công có M/S KP và Nghỉ KP; phép cộng dồn từ 01/2027, về 0 đầu năm. Ngày nghỉ chung chọn được cả từng nhân sự (chỉ chọn người thì người khác đi làm bình thường). Remote mở và xin được cả ngày, buổi sáng hoặc buổi chiều.

**Cập nhật được duyệt 18/12/2026:** [ADR-0165](0165-phone-stays-signed-in.md): đăng nhập trên điện thoại giữ tới khi đăng xuất (đổi mật khẩu, khóa hoặc nghỉ việc thì hết ngay); máy tính vẫn 8 giờ / 30 phút không dùng.

**Cập nhật được duyệt 18/12/2026:** [ADR-0166](0166-pause-crm-switch.md): Quản trị hệ thống có nút Tạm dừng CRM; mọi người trừ CEO và Admin thấy CRM mờ và "CRM tạm khóa"; việc chạy nền vẫn chạy.

**Cập nhật được duyệt 18/12/2026:** [ADR-0167](0167-campaign-name-rules.md): Cấu hình kết nối có tab Tên camp (mỗi Team đặt rule tên camp; Kế toán, Leader, CEO, Admin sửa; chỉ kiểm tên, không đổi cách tính chi phí); Nhân sự có thẻ lọc Ads Google / Ads Facebook / Tester / Vị trí khác.

**Cập nhật được duyệt 18/12/2026:** [ADR-0168](0168-second-team-ads-and-test-career-log.md): một người có Team thứ hai (HR/CEO đặt; chấm công, nghỉ, duyệt vẫn theo Team chính; CRM tính đơn và chi phí ở Team nào cho người đó ở Team ấy); Ads + Test cùng lúc; hồ sơ có Nhật ký sự nghiệp (tự ghi, giai đoạn cũ HR/CEO nhập tay).

**Cập nhật được duyệt 18/12/2026:** [ADR-0162](0162-late-arrival-request.md): Nghỉ phép có nút Hủy đơn: người gửi tự hủy đơn của mình (chờ hoặc đã duyệt, từ đầu tháng này); người duyệt và HCNS theo dõi hủy đơn đã duyệt, phải ghi lý do.

**Cập nhật được duyệt 19/12/2026:** [ADR-0169](0169-reward-funds.md): Đánh giá & Đổi thưởng có tab Quỹ (tên, còn lại, người giữ, ngân sách, kỳ cấp, nguồn tiền, dùng cho, chi tối đa, trạng thái, ghi chú, ảnh; thêm/sửa/xóa); chỉ CEO, HCNS, Kế toán và Leader của BackOffice thấy; sẵn Quỹ trà sữa 0đ; không có sổ thu chi.

**Cập nhật được duyệt 19/12/2026:** [ADR-0170](0170-work-reports.md): menu Làm việc có Báo cáo ngày / tuần / tháng cho mọi nhân sự (danh sách việc tích được, lặp lại được, kế hoạch, vấn đề + tệp; mỗi kỳ một báo cáo); chia sẻ y như Tài liệu, chưa chia sẻ thì Leader, HCNS, CEO cũng không thấy. Lịch có loại Check-in bắt buộc lặp ngày / tuần / tháng, mỗi lần kèm báo cáo của kỳ đó gửi người tạo.

**Cập nhật được duyệt 19/12/2026:** [ADR-0171](0171-late-fines-into-milk-tea-fund.md): tiền phạt đi muộn của tháng tự cộng vào Quỹ trà sữa ngày 1 tháng sau (lần 1–2 không phạt, lần 3 là 80.000đ, mỗi lần sau gấp đôi tới lần 10; mọi lần muộn đều tính; chỉ Quỹ trà sữa nhận); không trừ lương.

**Cập nhật được duyệt 19/12/2026:** [ADR-0172](0172-reports-owed-to-leader-from-task-board.md): báo cáo ngày / tuần / tháng là việc phải gửi Leader (Leader gửi CEO), hạn là giờ hết ca; danh sách việc lấy thẳng từ Quản lý Task, hoặc chọn Viết tự do; Leader thấy ai chưa gửi và nhắc. Thay phần báo cáo của ADR-0170, giữ Check-in.

**Cập nhật được duyệt 19/12/2026:** [ADR-0173](0173-todo-view-in-task-board.md): Quản lý Task có thêm kiểu xem To do (việc nhỏ, tích là xong); không hiện ở Trello/Danh sách nhưng có trong Báo cáo; chỉ người làm tích được; người nhận báo cáo xem việc đã hoàn thành và giao việc. Bấm vào việc mở chi tiết (bước, nhắc, hạn, lặp, tệp, ghi chú, quan trọng); màn có hai tab To do / Task, Trello và Danh sách là cách xem của Task.

**Cập nhật được duyệt 19/12/2026:** [ADR-0174](0174-ads-and-test-daily-report.md): màn Báo cáo có tab Báo cáo Ads / Báo cáo Test theo vị trí trên hồ sơ (ảnh + chữ, mỗi ngày làm việc một báo cáo, nghỉ cả ngày thì không phải gửi, cả Team và Leader đọc); báo cáo ngày / tuần / tháng gom vào Báo cáo khác và không còn bắt buộc.

**Cập nhật được duyệt 19/12/2026:** [ADR-0175](0175-one-report-list-for-leaders.md): Leader và CEO xem báo cáo trong một danh sách chung (Chưa gửi / Đã gửi / Nghỉ, gộp Ads, Test và vị trí khác, có lọc theo vị trí); nhắc được cả người chưa gửi báo cáo không bắt buộc, lời nhắc không ghi hạn. Màn viết của nhân sự giữ nguyên.

**Cập nhật được duyệt 22/12/2026:** [ADR-0177](0177-feedback-and-bug-reports.md): thêm "Góp ý & Báo lỗi" cho mọi nhân sự; CEO duyệt theo quyền "Duyệt góp ý", quyền "Xử lý góp ý" đổi trạng thái; mọi người chỉ thấy góp ý sau khi được duyệt (trước đó chỉ người gửi và người duyệt).

**Cập nhật được duyệt 22/12/2026:** [ADR-0162](0162-late-arrival-request.md): form Nghỉ / Đến muộn / Về sớm / Ra ngoài điền sẵn hôm nay và số phút (muộn 20; về sớm 30 và ra ngoài 15, cũng là mức ít nhất); ô Hành chính nhân sự lấy người từ bảng `leave_domain_hrfollower`; Chấm công có nút Xin đến muộn.

**Cập nhật được duyệt 22/12/2026:** [ADR-0179](0179-employee-avatar.md): mỗi người tự đổi ảnh đại diện ở Hồ sơ của tôi (JPG/PNG/WebP, cạnh ngắn từ 400 px, cắt về 400 × 400, chặn ảnh quá tối, quá sáng hoặc một màu; ảnh thật, rõ mặt); hiện ngay, HCNS/CEO gỡ ảnh sai quy định kèm lý do.

**Cập nhật được duyệt 22/12/2026:** [ADR-0178](0178-personal-permission-grants-and-tech-title.md): thêm chức danh `Tech` cho Team `EDU` (quyền "Xử lý góp ý") và cho phép cấp thêm quyền riêng từng người có hạn/thu hồi mềm (`people_domain_permissiongrant`, thay một phần ADR-0161).

**Cập nhật được duyệt 22/12/2026:** [ADR-0180](0180-screen-lock-key-and-one-phone-wifi-clock.md): máy không vân tay / Face ID chấm công bằng mã hình hoặc PIN của máy; không được thì HR cho chấm wifi, chỉ trên một điện thoại và trình duyệt đã đăng ký cho người đó (không ảnh, không máy chung).

**Cập nhật được duyệt 22/12/2026:** [ADR-0181](0181-start-screen.md): Hồ sơ của tôi có ô "Màn hình khi mở app" (10 màn ai cũng có, mặc định Bảng tin), lưu theo tài khoản cho mọi thiết bị.

**Cập nhật được duyệt 22/12/2026:** [ADR-0182](0182-captain-decides-when-team-has-no-leader.md): Team không có Leader (Trend Ads, Trend Test) thì Trưởng nhóm duyệt mọi đơn nghỉ/muộn/sớm/ra ngoài, mở remote và bước Leader của Yêu cầu; đơn của Trưởng nhóm gửi CEO; không thêm quyền khác.

**Cập nhật được duyệt 23/12/2026:** [ADR-0183](0183-monthly-payroll.md): mở Bảng lương tháng tính trên Bảng công; HCNS và CEO nhập và chốt, mỗi người chỉ xem phiếu của mình sau khi chốt. Phạt đi muộn trừ vào lương.

**Cập nhật được duyệt 23/12/2026:** [ADR-0184](0184-phone-push-notifications.md): thông báo ERP hiện ngoài màn hình khoá điện thoại (Web Push); mỗi người tự bấm Bật một lần và chọn loại ở Cài đặt; đăng xuất hoặc đổi mật khẩu thì máy thôi nhận.

**Cập nhật được duyệt 23/12/2026:** [ADR-0185](0185-task-steps-and-progress.md): Task có Bước 1, 2, 3…; tiến độ tự tính theo số bước đã tick (4 bước, xong 1 là 25%), hiện ở chi tiết, thẻ, Danh sách và To do; đủ 100% không tự đổi trạng thái.

**Cập nhật được duyệt 23/12/2026:** [ADR-0186](0186-fund-ledger.md): Quỹ có sổ thu chi, số còn lại được âm; người giữ quỹ xem quỹ và sổ của mình, không sửa. Vị trí "Sếp duyệt" (chọn ở Cài đặt Yêu cầu) quản lý mọi quỹ.

**Cập nhật được duyệt 23/12/2026:** luồng làm việc mới cho ba người: nhánh task → test ở máy → `Staging` → dev.mrecom.vn → `main` → production. Production chỉ dựng từ `main` trên GitHub. Chi tiết ở [.claude/CLAUDE.md](../../.claude/CLAUDE.md).

**Cập nhật được duyệt 23/12/2026:** [ADR-0187](0187-computer-stays-signed-in-7-days.md): đăng nhập trên máy tính giữ 7 ngày kể từ lần dùng gần nhất (bỏ luật 8 giờ / 30 phút không dùng); đổi mật khẩu, khóa hoặc nghỉ việc thì hết ngay; điện thoại không đổi.

**Cập nhật được duyệt 23/12/2026:** [ADR-0188](0188-register-phone-without-hr-for-one-person.md): bật theo từng người đang chấm bằng wifi: đăng ký điện thoại dùng được ngay, không chờ HR duyệt (có nhật ký; trình duyệt của người khác vẫn bị từ chối).

**Cập nhật được duyệt 24/12/2026:** [ADR-0192](0192-one-task-board-no-todo.md): bỏ To do, việc To do cũ hiện như Task thường; lọc Tôi làm / Tôi giao / Chờ duyệt và theo hạn; Task gắn được tệp, tài liệu, link; menu ERP thu/mở ở mép, điện thoại có thanh dưới.

**Cập nhật được duyệt 23/12/2026:** [ADR-0190](0190-feedback-handler-cannot-close.md): Góp ý — người xử lý chỉ `start` (khi `approved`) và `done` (chỉ khi `in_progress`, chưa đóng bài), không được `close`/`reopen`; người duyệt (`REVIEW_FEEDBACK`) kiểm rồi `close` hoặc `reopen` (`Làm lại`).

**Cập nhật được duyệt 24/12/2026:** [ADR-0190](0190-feedback-handler-cannot-close.md): Góp ý — người xử lý "Báo xong" thì góp ý Chờ nghiệm thu; người duyệt "Duyệt hoàn thành" mới là Đã xong; người duyệt không đóng góp ý chưa làm xong.

**Cập nhật được duyệt 24/12/2026:** [ADR-0191](0191-number-filters-and-team-today.md): ô số trên màn Nghỉ phép và Nhân sự chính là bộ lọc (số luôn bằng số dòng hiện ra); tab "Team hôm nay" cho mọi nhân sự xem ai đi làm, ai nghỉ trong Team mình, không hiện lý do nghỉ và giờ chấm.

**Cập nhật được duyệt 24/12/2026:** [ADR-0193](0193-shadcn-style-select.md): ô chọn dùng Radix Select (`Dropdown`) kiểu shadcn, thay dần theo đợt (đợt 1 ở màn Góp ý); ô chưa đổi giữ `<select>`.

**Cập nhật được duyệt 24/12/2026:** [ADR-0194](0194-chat-in-erp.md): menu Làm việc có "Tin nhắn" (tin riêng, nhóm tự tạo, nhóm Team và Toàn công ty đi theo ERP); chỉ thành viên đọc được, CEO và Admin không đọc tin người khác; chữ giữ mãi, tệp 12 tháng; thu hồi trong 15 phút.

**Cập nhật được duyệt 24/12/2026:** [ADR-0195](0195-personal-wall.md): mỗi nhân sự có Trang cá nhân (bấm tên hoặc ảnh để mở); bài viết lên trang chỉ hiện ở trang đó, không lên Bảng tin; "Chúc mừng sinh nhật" lên trang người đó; nút Nhắn tin mở tin riêng; không hiện SĐT, email, ngân hàng.

**Cập nhật được duyệt 24/12/2026:** [ADR-0196](0196-chat-reactions-stickers-forward.md): Tin nhắn có menu trên từng tin (6 cảm xúc, Trả lời, Chuyển tiếp tới tối đa 10 nơi, Sao chép, Thu hồi, Xóa ở phía tôi) và 24 nhãn dán có sẵn; xóa chỉ ở phía mình, thu hồi vẫn 15 phút.

**Cập nhật được duyệt 24/12/2026:** [ADR-0197](0197-wall-tabs-notes-and-stars.md): Trang cá nhân bỏ dòng Vào công ty và Sinh nhật; bốn tab là Dòng thời gian, Lưu bút, Sao, Ảnh; tab Sao cho mọi người có quyền xem Đổi thưởng thấy ai tặng sao và lời nhắn trong năm (số dư ví vẫn riêng tư).

**Cập nhật được duyệt 24/12/2026:** [ADR-0198](0198-feed-interactions.md): Bảng tin nhắc tên bằng @ (bài và bình luận), bình chọn, bình luận ảnh/nhãn dán, lưu bài, HCNS/CEO xem ai chưa xem thông báo chính thức và nhắc; khung bài gọn 680px. Hashtag, story, video chưa làm.

**Cập nhật được duyệt 24/12/2026:** [ADR-0199](0199-chat-group-settings-mentions-photo-viewer.md): Tin nhắn có Cài đặt nhóm (người lập nhóm đổi tên, ảnh, thêm/mời ra; màu, hình nền, kiểu chữ chung cho cả cuộc trò chuyện; nhóm Team do Leader đổi giao diện), xóa lịch sử ở phía mình, giải tán nhóm, nhắc tên bằng @ có thông báo riêng và khung xem ảnh.

**Cập nhật được duyệt 24/12/2026:** [ADR-0200](0200-phone-frame.md): khung điện thoại ERP mới: thanh dưới Bảng tin, Tin nhắn, Chấm công, Task, Thêm (thu gọn được); Thêm là danh sách theo nhóm; mở cuộc trò chuyện thì ẩn thanh trên và thanh dưới; từ 768px menu ở bên trái. CRM chưa đổi.

**Cập nhật được duyệt 24/12/2026:** [ADR-0201](0201-chat-like-messenger.md): Tin nhắn giống Messenger: ai trong nhóm cũng đổi tên, ảnh, màu và thêm người (mời ra vẫn chỉ quản lý nhóm, nhóm có nhiều quản lý); nút ba chấm ở từng cuộc trò chuyện (Tắt thông báo, Ẩn, Xóa); biệt danh trong tin riêng và nhóm tự lập; xem lại ảnh, tệp, link đã gửi.

**Cập nhật được duyệt 24/12/2026:** [ADR-0205](0205-request-kinds-and-limits.md): Yêu cầu có 4 loại mua (Nguyên liệu, Thiết bị, Đồ dùng hành chính, Khoản khác) và 3 loại trình ký; bước duyệt theo loại và theo người tạo, trong mốc 500k (nhân sự) hoặc 1 triệu (Leader) thì không qua Sếp duyệt; chọn đã chi / chưa chi; HCNS chi và up bill; trình ký chọn một người duyệt.

**Cập nhật được duyệt 24/12/2026:** [ADR-0206](0206-fund-deduction-reimburse-advance.md): Đề nghị tạm ứng, và yêu cầu tự ghi sổ thu chi quỹ: HCNS chọn quỹ ở bước chi (kể cả Đồ dùng hành chính), Sếp duyệt chọn quỹ cấp khi duyệt tạm ứng.

**Cập nhật được duyệt 24/12/2026:** [ADR-0202](0202-fund-roles-and-director-rights.md): chỉ Sếp duyệt tạo, sửa, xoá, chuyển và điều chỉnh quỹ (CEO, HCNS, Kế toán, Leader BackOffice chỉ xem); quỹ có vai trò gốc / nguyên liệu / hành chính; số dư chỉ đổi bằng Chuyển hoặc Điều chỉnh có chứng từ; quỹ con không được âm.

**Cập nhật được duyệt 24/12/2026:** [ADR-0203](0203-fund-per-request-kind.md): mỗi loại mua trừ đúng một quỹ (nguyên liệu, hành chính, thiết bị là quỹ gốc; Khoản khác HCNS chọn; Sếp duyệt tự chọn) và người giữ quỹ đó chi, riêng thiết bị HCNS mua; tạm ứng lấy từ mọi quỹ đang dùng trừ quỹ nhận.

**Cập nhật được duyệt 24/12/2026:** [ADR-0204](0204-auto-advance.md): đơn mua tới bước chi mà quỹ thiếu tiền thì app tự tạo Đề nghị tạm ứng đúng số thiếu, gửi thẳng Sếp duyệt (chỉ đồng ý hoặc từ chối hẳn); bị từ chối thì người chi xin lại được; quỹ gốc không bao giờ tạm ứng.

## Bổ sung khi gộp (25/12/2026)

Các quyết định ghi vào `AGENTS.md` trước khi quy tắc mới có hiệu lực.

**Cập nhật được duyệt 25/12/2026:** [ADR-0207](0207-request-recipient-beneficiary-vat.md): yêu cầu mua bắt buộc có người nhận món đồ, Team thụ hưởng (hoặc Toàn công ty) và có VAT hay không; chỉ nhập VND; phân loại chi là 4 loại mua sẵn có.

**Cập nhật được duyệt 25/12/2026:** [ADR-0208](0208-bill-mismatch-and-duplicate.md): số thực chi khác số duyệt (cao hoặc thấp hơn) thì người chi ghi lý do và chờ Sếp duyệt đồng ý hoặc trả lại người chi, đồng ý mới trừ quỹ; một tệp bill đã dùng ở yêu cầu khác thì bị chặn.

**Cập nhật được duyệt 25/12/2026:** [ADR-0209](0209-request-stand-in-approver.md): người duyệt nghỉ cả ngày hoặc đơn chờ quá 24 giờ (tính cả ngày nghỉ, cuối tuần) thì Sếp duyệt duyệt thay bước Leader, CEO duyệt thay Sếp duyệt (kể cả bill lệch); không áp cho Đề nghị tạm ứng.

**Cập nhật được duyệt 25/12/2026:** [ADR-0210](0210-recurring-expenses.md): Nguyên liệu và Khoản khác chưa chi chọn được Lặp lại hằng tháng / hằng năm; duyệt một lần, 5 ngày trước hạn mỗi kỳ app tạo yêu cầu thẳng ở bước chi theo số đã chi kỳ gần nhất; người tạo, người chi hoặc Sếp duyệt dừng được.

**Cập nhật được duyệt 25/12/2026:** [ADR-0211](0211-spending-reports.md): Yêu cầu có Tổng chi theo tháng (theo người, loại, Team thụ hưởng) và Chi trong tuần có tải Excel, chỉ Sếp duyệt, CEO và Kế toán BackOffice xem; sáng thứ Hai app báo CEO và Kế toán có danh sách tuần trước.

**Cập nhật được duyệt 25/12/2026:** [ADR-0212](0212-searchable-combobox.md): ô chọn danh sách dài (người, Team) dùng `src/ui/combobox.tsx` trên `@base-ui/react`, gõ tại ô và tìm không dấu qua `src/ui/search.ts`; bổ sung ADR-0193 (danh sách ngắn vẫn dùng `Dropdown`).

**Cập nhật được duyệt 25/12/2026:** [ADR-0213](0213-keep-screen-after-reload.md): tải lại trang (F5) ở nguyên màn đang đứng, giữ tab và bộ lọc ở Quản lý Task và Báo cáo; mở mới vẫn vào "Màn hình khi mở app" (thay một phần ADR-0181).

**Cập nhật được duyệt 25/12/2026:** [ADR-0214](0214-leave-reminder.md): khi tạo đơn mới loại Nghỉ hoặc Đến muộn, bấm "Gửi đơn" (sau khi qua kiểm tra nhập liệu) hiện hộp nhắc số ngày đã xin nghỉ (`leave + leave_pending`) và số buổi đi muộn (`late`, mốc 2 lần/tháng khớp ADR-0171) từ Bảng công tháng hiện tại; `Tiếp tục` gửi đơn, `Hủy` quay lại form, chỉ nhắc không chặn gửi.

**Cập nhật được duyệt 25/12/2026:** [ADR 20261225](20261225-admin-dung-tin-nhan.md): tài khoản quản trị dùng được Tin nhắn như mọi người đang làm việc; vẫn không đọc tin của người khác, "xem với tư cách" vẫn bị chặn.

**Cập nhật được duyệt 25/12/2026:** [ADR 20261225](20261225-admin-sua-gio-cong.md): chỉ tài khoản Admin sửa được giờ vào/ra của một ngày ở Bảng công (có lý do, có Nhật ký, "Về giờ máy" trả lại); HCNS và CEO vẫn chỉ đổi ký hiệu.

**Cập nhật được duyệt 25/12/2026:** [ADR 20261225](20261225-nhap-excel-thang-dang-chay.md): Nhập Excel nhận bảng công HR khi tháng chưa hết (ô "Chấm đến"); ngày từ Excel tính công, muộn, sớm theo ký hiệu HR.

**Cập nhật được duyệt 25/12/2026:** [ADR-0215](0215-report-only-named-recipients.md): Báo cáo Ads / Test chỉ Leader và người được chọn ở "Gửi cho" đọc (người cùng Team hết tự xem); màn viết mới: câu tình trạng, dải 7 ngày, form 3 bước, khối "Gửi cho bạn", người nhận hiện đã xem hay chưa.
