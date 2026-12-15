# AGENTS.md — MRERP Platform

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](docs/product/hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

## 1. Phạm vi repository

Repository này dành cho hệ sinh thái MRERP mới. MRERP Core và MRECRM dự kiến nằm trong cùng monorepo nhưng là các deployable có ranh giới riêng. ASSETCONTROL và repository MREKANBAN hiện tại không được sao chép vào repository này ở Phase 0.

Phase 0 đã hoàn tất. People/HR Foundation của Phase 1 đã được nghiệm thu; các phần mở rộng Phase 1 và Phase 2 giữ trạng thái riêng theo source of truth. Phase 3 đã được hiện thực theo ADR-0013 và đang chờ nghiệm thu. Theo yêu cầu mới nhất, mục tiêu tích hợp tiếp theo là liên kết tài nguyên ASSETCONTROL với MKTLogin qua API theo ADR-0014. Công ty chỉ dùng MKTLogin trong phạm vi này; không đưa MKT City vào dự án và không xây lại đầy đủ MKTLogin. Không mở rộng sang Payroll, máy chấm công, reward redemption/catalog chưa chốt hoặc CRM nếu chưa có yêu cầu mới.

## 2. Thứ tự bắt buộc trước khi làm việc

1. Đọc file này.
2. Đọc [README.md](README.md).
3. Đọc đường đọc chính dành cho người sở hữu sản phẩm theo đúng thứ tự:
   1. [01 — Tổng quan sản phẩm](docs/01-tong-quan-san-pham.md).
   2. [02 — Yêu cầu sản phẩm](docs/02-yeu-cau-san-pham.md).
   3. [03 — Thiết kế kỹ thuật](docs/03-thiet-ke-ky-thuat.md).
   4. [04 — Tiêu chí nghiệm thu](docs/04-tieu-chi-nghiem-thu.md).
   5. [05 — Hướng dẫn và vận hành](docs/05-huong-dan-va-van-hanh.md).
   6. [06 — Kế hoạch triển khai](docs/06-ke-hoach-trien-khai.md).
4. Đọc [docs/README.md](docs/README.md) và các source of truth chuyên sâu liên quan đến task.
5. Đọc [docs/decisions/open-decisions.md](docs/decisions/open-decisions.md).
6. Đọc các ADR đã được chấp nhận có liên quan.
7. Chỉ sau đó mới kiểm tra code hoặc prototype liên quan.

Quy ước branch, commit, pull request và kiểm tra local nằm tại [CONTRIBUTING.md](CONTRIBUTING.md).

Prototype chỉ là tài liệu tham khảo giao diện. Không được dùng prototype để suy ra backend, database, Identity, authorization, security hoặc kiến trúc production.

## 3. Nhãn trạng thái quyết định

- **Đã chốt**: được phép dùng làm yêu cầu hoặc ràng buộc thiết kế.
- **Đề xuất mục tiêu**: hướng đi được lựa chọn để tiếp tục thiết kế, nhưng cần ADR được chấp nhận trước khi hiện thực nếu ảnh hưởng kiến trúc, bảo mật, dữ liệu hoặc vận hành.
- **Chưa quyết định**: không được tự biến thành quyết định. Phải dừng ở thiết kế, nêu lựa chọn và hỏi người dùng.
- **Không làm**: giới hạn chủ động của dự án.

Không được nâng trạng thái từ **Đề xuất mục tiêu** hoặc **Chưa quyết định** lên **Đã chốt** bằng suy luận.

## 4. Ưu tiên nguồn khi có mâu thuẫn

1. Xác nhận trực tiếp mới nhất của người dùng trong task hiện tại.
2. Source of truth chuyên sâu được liệt kê trong `docs/README.md`; các file `01–06` là đường đọc tóm tắt và phải dẫn về nguồn chịu trách nhiệm chính.
3. Code và kết quả chạy thực tế của product tương ứng.
4. ADR đã được chấp nhận và đã được phản ánh hoặc đang yêu cầu phản ánh vào source of truth.
5. Prototype, benchmark và tài liệu đề xuất cũ.
6. Suy luận của AI.

Chỉ viện dẫn “xác nhận trực tiếp mới nhất” khi xác nhận đó thực sự xuất hiện trong task hoặc tài liệu người dùng cung cấp. Khi phát hiện mâu thuẫn, phải nêu rõ các nguồn, trạng thái quyết định và tác động. Không âm thầm chọn một phương án nếu nó ảnh hưởng nghiệp vụ, quyền, dữ liệu, bảo mật, migration hoặc vận hành.

## 5. Ranh giới bắt buộc

- MRERP là nguồn chuẩn của Employee, Team, employment status và Task nghiệp vụ. Cấu hình MRE hiện dùng cơ cấu phẳng `CEO → Team → Employee`; Department không phải tầng tổ chức hoạt động.
- Identity Provider sở hữu credential, quy trình đăng nhập, subject và phiên SSO. Identity Provider cụ thể chưa được chọn.
- MRECRM sở hữu Customer, Order, Product, Channel, connector, FFM, đối soát và báo cáo CRM.
- ASSETCONTROL sở hữu Resource, Grant, Vault và audit tài nguyên; không gửi secret sang MRERP.
- MKTLogin là hệ thống bên ngoài vận hành môi trường/tài khoản Marketing. Mục tiêu cuối là tài nguyên được quản lý trong ASSETCONTROL liên kết với tài nguyên thật trong MKTLogin qua API; MRERP không clone MKTLogin và không sở hữu dữ liệu phiên của nó.
- MKT City không thuộc phạm vi dự án hiện tại.
- Hiện chỉ CEO và Leader được cấp quyền truy cập ASSETCONTROL. Việc mở cho đối tượng khác chưa được quyết định.
- MREKANBAN hiện tại chỉ tham chiếu Task MRERP bằng UUID và có thể sở hữu cấu hình view. Việc retire hay tiếp tục làm client/view chuyên sâu dài hạn chưa được quyết định.
- Không product nào đọc hoặc sửa trực tiếp database của product khác.
- Frontend không phải hàng rào bảo mật. Endpoint nhạy cảm phải fail-closed ở server.

## 6. Giới hạn chủ động

- Không phát triển MRERP trong repository hoặc permanent worktree ASSETCONTROL.
- Không import dữ liệu, secret hoặc Vault của Nhà ZUZU vào MRERP.
- Không chọn Identity Provider, service-to-service authentication, break-glass hoặc policy chưa chốt.
- Không chia microservice theo từng menu/module ở giai đoạn đầu.
- Không dùng link đơn thuần để tuyên bố đã tích hợp product.
- Không truyền access token qua URL hoặc lưu access token dài hạn trong `localStorage`.
- Không hard-code phòng ban, team hoặc cấp bậc MRE vào lõi authorization.
- Không gọi CRM hoặc ASSETCONTROL đồng bộ trong request tải Dashboard.

## 7. Yêu cầu khi thay đổi hệ thống

- Xác định product/module sở hữu dữ liệu trước khi sửa.
- Đọc [glossary](docs/glossary.md) và không tự tạo thuật ngữ cạnh tranh cho cùng một khái niệm.
- Ghi ADR cho quyết định kiến trúc thuộc nhóm **Đề xuất mục tiêu** hoặc khi giải quyết một mục **Chưa quyết định**.
- Nếu phát hiện khoảng trống mới có tác động dài hạn, bổ sung open decision thay vì âm thầm chọn phương án.
- Cập nhật source of truth liên quan khi ADR được chấp nhận.
- Với endpoint nhạy cảm, tối thiểu phải test allowed, thiếu capability, ngoài scope, field redaction và account/employment không hợp lệ.
- Không đưa secret hoặc dữ liệu production vào Git, fixture hay tài liệu công khai.
- Giữ MRERP hoạt động khi integration khác tạm lỗi.
- Trước commit, chạy `python scripts/check_docs.py` và `git diff --check`.

## 8. Definition of Done chung

Source of truth cho điều kiện đạt/không đạt là [docs/04-tieu-chi-nghiem-thu.md](docs/04-tieu-chi-nghiem-thu.md). Chiến lược test kỹ thuật nằm tại [docs/testing/test-strategy.md](docs/testing/test-strategy.md). Agent phải áp dụng hai tài liệu này thay vì tạo một Definition of Done cạnh tranh trong task hoặc code.

**Cập nhật được duyệt 01/10/2026:** [ADR-0019](docs/decisions/0019-attendance-excel-import.md) cho phép nhập kết quả chấm công Excel HR. Kết nối máy và payroll vẫn ngoài phạm vi.

**Cập nhật được duyệt 02/10/2026:** [ADR-0020](docs/decisions/0020-stars-redemption-and-recognition.md) mở catalog/đổi thưởng, hạn mức sao Team và ghi nhận trong Đánh giá nhân sự; thay giới hạn reward chưa chốt ở baseline trên. Ngân sách tiền mặt tổng CEO còn hoãn.

**Cập nhật được duyệt 19/11/2026:** [ADR-0093](docs/decisions/0093-official-request-approval.md) thêm module Yêu cầu chính thức (`approval_domain`) trong MRERP Core: luồng duyệt chi tiền và trình ký, vị trí phê duyệt, Lưu trữ. Không gửi WhatsApp thật (OD-30) và chưa đọc ASSETCONTROL (OD-32).

**Cập nhật được duyệt 20/11/2026:** [ADR-0100](docs/decisions/0100-purchase-approval-and-payment-flow.md) thay "Đề nghị chi tiền" và "Phê duyệt thanh toán" bằng Duyệt chủ trương (có cho mua không) và Đề nghị thanh toán (Kế toán trưởng khoá cuối), giữ nguyên màn hình Yêu cầu. Thủ quỹ tự đề xuất chưa quyết định.

**Cập nhật được duyệt 21/11/2026:** [ADR-0104](docs/decisions/0104-payment-flow-purchase-head-and-assistant.md): Đề nghị thanh toán đi Leader → Trưởng bộ phận mua → KT thanh toán → KT tổng hợp → Kế toán trưởng → Trợ lý → CEO → Thủ quỹ chi → Kế toán trưởng khoá. Ở luồng này Trợ lý có bước riêng, không duyệt thay CEO.

**Cập nhật được duyệt 27/11/2026:** [ADR-0110](docs/decisions/0110-request-stand-in-handler.md): ở Yêu cầu chính thức, bước chưa có người thì người tạo chọn người xử lý (bất kỳ ai đang làm việc, trừ chính mình), thay cho việc chặn gửi.

**Cập nhật được duyệt 28/11/2026:** [ADR-0112](docs/decisions/0112-manual-ad-cost-rows.md): màn CRM Quảng cáo cho thêm/sửa/xóa dòng chi phí nhập tay, cộng vào CPQC. Leader/CEO cả Team; nhân sự Ads chỉ dòng của mình.

**Cập nhật được duyệt 28/11/2026:** [ADR-0113](docs/decisions/0113-leader-adds-ad-accounts.md): Leader/CEO thêm tài khoản quảng cáo Facebook bằng ID ở bảng CPQC (nút + và popup, giao diện giữ nguyên).

**Cập nhật được duyệt 28/11/2026:** [ADR-0116](docs/decisions/0116-connection-search.md): ô Tìm ở Cấu hình kết nối (chỉ Team đang mở; tài khoản QC, ID, page, nhân sự).

**Cập nhật được duyệt 28/11/2026:** [ADR-0117](docs/decisions/0117-payment-without-purchase.md): Đề nghị thanh toán không bắt buộc chủ trương (chọn chủ trương thì vẫn kiểm như ADR-0100).

**Cập nhật được duyệt 01/12/2026:** [ADR-0120](docs/decisions/0120-payment-pick-handlers-per-position.md): Đề nghị thanh toán cho người tạo chọn người từng vị trí như Cài đặt (điền sẵn theo Cài đặt; Leader của người tạo và CEO cố định), chỉ áp cho yêu cầu đó.

**Cập nhật được duyệt 02/12/2026:** [ADR-0121](docs/decisions/0121-ads-code-on-erp-profile.md): hồ sơ nhân sự ERP có ô Mã Ads (HR và Leader sửa); CRM tự điền vào bảng Mã Ads của Team, lệch thì theo ERP.

**Cập nhật được duyệt 02/12/2026:** [ADR-0122](docs/decisions/0122-manual-report-tabs-and-code-orders.md): Leader/CEO thêm tab theo mã Ads hoặc nhân sự ERP ở Báo cáo; đơn có mã chưa ai giữ vào dòng "Nhân sự mới · MÃ" của Team, gắn mã thì chuyển sang người; Facebook không giữ đơn có mã.

**Cập nhật được duyệt 02/12/2026:** [ADR-0123](docs/decisions/0123-report-new-view-and-clean-theme.md): Báo cáo chi phí có nút Cũ / Mới (mặc định Mới), bỏ tab tên nhân sự (bấm tên trong bảng để mở), giao diện sáng. Không đổi cách tính số.

**Cập nhật được duyệt 02/12/2026:** [ADR-0124](docs/decisions/0124-several-facebook-tokens-per-team.md): CPQC Facebook cho mỗi Team nhiều token (Token 1…N như khóa POS), thêm/đổi/xóa được bất kỳ ô nào; tài khoản chỉ ngừng tính khi không token nào thấy. Google gỡ được cả MCC cuối.

**Cập nhật được duyệt 03/12/2026:** [ADR-0125](docs/decisions/0125-team-blacklist-from-sheet.md): Sheet có loại "Danh sách đen" (tab `sdt`, đọc mỗi 10 phút, chỉ áp Team đã dán); blacklist khớp số 639/09/9 như nhau; hồi tố đơn tháng 12 EDU bằng lệnh `apply_team_blacklist`.

**Cập nhật được duyệt 03/12/2026:** [ADR-0126](docs/decisions/0126-sheet-tab-problems-per-sheet.md): tab Sheet của Team mở từng Sheet ra việc cần làm (tính từ dữ liệu CRM, chạy cả khi không có Sheet), vì sao doanh số lệch (tỷ giá trước), đơn chỉ một bên và tài khoản QC Sheet có mà CRM chưa đọc. Chỉ đọc.

**Cập nhật được duyệt 03/12/2026:** [ADR-0127](docs/decisions/0127-utm-nickname-as-ads-code.md): đơn POS không có mã mà link ghi biệt danh (187, 4Dtu01, H1…) thì biệt danh là mã của đơn, vào "Nhân sự mới · BIỆT DANH" cho tới khi Leader gắn người; tính lại tháng hiện tại bằng `apply_utm_nicknames`.

**Cập nhật được duyệt 03/12/2026:** [ADR-0128](docs/decisions/0128-erp-only-ads-identity.md): chỉ hồ sơ ERP gắn mã Ads cho người (CRM thôi thêm/gỡ mã, bỏ tab theo mã); mã chưa có người vào một dòng "Chưa nhận diện" mỗi Team cho CPQC và doanh số, ERP điền mã thì số cũ tự về người.

**Cập nhật được duyệt 03/12/2026:** [ADR-0129](docs/decisions/0129-people-two-views-org-chart.md): Nhân sự còn Danh bạ và Sơ đồ tổ chức (bấm từng người để xem/sửa, quản lý Team và Leader trên sơ đồ; Staff chỉ thấy Team mình); bỏ tab Team và Nhật ký; giao diện mới chỉ module Nhân sự.

**Cập nhật được duyệt 03/12/2026:** [ADR-0130](docs/decisions/0130-pos-marketer-as-ads-code.md): đơn POS lấy mã Ads từ tên marketer (người chạy Ads POS gán) sau ô Ads của form và trước link; luật cũ giữ nguyên; đơn đã tính không tự chuyển người.

**Cập nhật được duyệt 03/12/2026:** [ADR-0131](docs/decisions/0131-feed-tz-layout-highlights.md): Bảng tin theo bố cục tz (ô đăng gọn, dải cảm xúc, bình luận bong bóng) với cột phải sinh nhật (chỉ ngày/tháng), người mới 30 ngày, ghi nhận sao; lọc Chính thức / Team của tôi. Không ghim, @ hay hashtag.

**Cập nhật được duyệt 03/12/2026:** [ADR-0132](docs/decisions/0132-feed-pin-and-edit.md): Bảng tin có Ghim (HR/CEO, tối đa 3 bài) và Chỉnh sửa (tác giả, chỉ chữ) ở menu "⋯"; xóa hỏi bằng hộp xác nhận trong app.

**Cập nhật được duyệt 04/12/2026:** [ADR-0135](docs/decisions/0135-feed-scoreboard-top-sales-and-menu.md): Bảng tin kiểu "Bảng điểm" đầy chiều ngang, khối Top doanh số (3 tên + Team từ bảng Ads Đổi thưởng, CRM `top=3` giữ chung 10 phút), menu trái ERP mới với thẻ tài khoản ở chân; bỏ hộp chờ xác nhận chính thức ở Nhân sự.

**Cập nhật được duyệt 04/12/2026:** [ADR-0136](docs/decisions/0136-winter-effect-newest-newcomer-ranking-redesign.md): bánh răng có công tắc "Hiệu ứng" mùa đông (tuyết, ảnh người tuyết làm nền đầu trang Bảng tin và Đổi thưởng, viền Giáng sinh ở khung phải Bảng tin; không nhận chuột); thẻ quà dùng ảnh thật CC0; Người mới chỉ chào 1 người mới nhất, không phải admin; Đánh giá & Đổi thưởng giao diện mới, Bảng xếp hạng đọc CRM khi đồng bộ tắt.

**Cập nhật được duyệt 04/12/2026:** [ADR-0133](docs/decisions/0133-pos-campaign-as-ads-code.md): đơn POS lấy người theo campaign Google/Facebook của Team trên link (sau ô Ads của form, trước marketer và link); đơn tháng hiện tại đã tính chuyển bằng lệnh `apply_pos_campaigns` có Audit.

**Cập nhật được duyệt 04/12/2026:** [ADR-0134](docs/decisions/0134-pos-canceled-orders-auto-excluded.md): đơn POS đã hủy mà chưa tính thì CRM tự loại ("Tự loại: POS đã huỷ đơn"), không vào Cần kiểm tra; đơn POS còn mới chờ sale đặt giá rồi tự tính; đơn đã tính không đổi; đơn chờ cũ dọn bằng lệnh `apply_pos_canceled`.

**Cập nhật được duyệt 04/12/2026:** [ADR-0137](docs/decisions/0137-recount-counted-pos-orders-changed-on-pos.md): đơn POS đã tính mà sale đổi gói hoặc hủy trên POS được tính lại theo bản POS mới nhất bằng lệnh `apply_pos_updates` (tháng hiện tại, có Audit).

**Cập nhật được duyệt 04/12/2026:** [ADR-0075](docs/decisions/0075-mkt-viewer-sales-display.md): mọi tổng doanh số hiển thị là 90% (cả bảng xếp hạng, Top doanh số, KPI, Quản lý đơn hàng, tab Sheet); giá từng đơn, COD và dữ liệu lưu giữ nguyên.

**Cập nhật được duyệt 04/12/2026:** [ADR-0138](docs/decisions/0138-pos-webcake-orders-for-teams-without-webhook.md): Team chưa nối webhook Webcake (Malaysia) tắt "chỉ nhận đơn LadiPage" để CRM nhận cả đơn Webcake trên POS; đơn cũ nhận bằng lệnh `apply_pos_webcake`.

**Cập nhật được duyệt 04/12/2026:** [ADR-0139](docs/decisions/0139-staff-landing-pages-decide-order-person.md): màn mới "Page theo nhân sự" mở từ dòng tên nhân sự ở Cấu hình kết nối → Doanh số (màn hiện tại giữ nguyên); nhân sự và Leader thêm/sửa/xóa page LadiPage/Webcake (mỗi page một người); đơn không có mã Ads nào thì tính cho người giữ page, chỉ đơn mới.

**Cập nhật được duyệt 05/12/2026:** [ADR-0140](docs/decisions/0140-backend-nodejs.md): backend ERP và CRM chuyển sang Node.js (TypeScript, Fastify, Drizzle, BullMQ) ở `apps/node-backend`, giữ nguyên API; lên prod từng đợt sau khi so khớp với Django; trong lúc chuyển tạm dừng tính năng mới.

**Cập nhật được duyệt 07/12/2026:** [ADR-0143](docs/decisions/0143-node-fresh-data-start.md): Node lên prod một lần với dữ liệu bắt đầu lại (giữ bảng; chép nhân sự, Team, cấu hình CRM; CRM tháng 12 tải lại); thay phần lên từng đợt và so API của ADR-0140.

**Cập nhật được duyệt 07/12/2026:** [ADR-0145](docs/decisions/0145-calendar-and-taskboard-from-work-mrecom.md): thêm "Lịch" và "Quản lý Task" ở nhóm Làm việc, chép y nguyên giao diện và quyền của work.mrecom.vn (không chép dữ liệu). Admin Lịch là CEO và HR, admin Task chỉ là CEO. "Giao việc & Tiến độ" giữ luật cũ.

**Cập nhật được duyệt 08/12/2026:** [ADR-0146](docs/decisions/0146-notes-from-work-mrecom.md): thêm "Ghi chú" ở nhóm Làm việc, chép từ work.mrecom.vn (thư mục, chia sẻ Xem/Sửa, trình soạn thảo); ghi chú là của riêng người tạo; chưa có link công khai.

**Cập nhật được duyệt 10/12/2026:** [ADR-0149](docs/decisions/0149-shopee-ads-and-orders-reader.md): CRM đọc chi phí Shopee Ads và đơn Shopee qua app công ty (bộ đọc riêng, chỉ đọc); Team cấu hình thì Team nhận; mỗi shop gắn một nhân sự; mở lại Team Sàn; đọc từ 01/12; chỉ bật worker Shopee.

**Cập nhật được duyệt 15/12/2026:** [ADR-0151](docs/decisions/0151-two-star-wallets-and-bill-redemption.md): Sao có ví tặng (50 sao/tháng, tối đa 5 sao mỗi lần, sang tháng về đủ) và ví nhận; 1 sao = 1.000đ; bỏ hạn mức sao Team; đổi quà bằng bill, Kế toán thanh toán xác nhận chuyển tiền.

**Cập nhật được duyệt 15/12/2026:** [ADR-0152](docs/decisions/0152-documents-from-work-mrecom-drop-task-screen.md): bỏ màn "Giao việc & Tiến độ"; "Tài liệu" thay bằng bản của work.mrecom.vn (soạn văn bản, nhúng Google Sheet, chia sẻ người hoặc Team); JD Tuyển dụng vẫn ở kho cũ.
