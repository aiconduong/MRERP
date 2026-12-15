# Yêu cầu Phase 3 — Văn hóa và vận hành nhân sự

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Tài liệu này là source of truth nghiệp vụ cho Personal Settings, Recruitment, Documents, Recognition và Stars trong Phase 3. Quyết định cục bộ được chấp nhận tại [ADR-0013](../decisions/0013-phase-3-culture-operations-baseline.md).

## 1. Trạng thái

**Đã chốt:** ưu tiên Phase 3 trước phần còn lại của Phase 2. Phase 2 không được tự đánh dấu hoàn tất.

**Trạng thái implementation ngày 29/08/2026:** `Implementation hoàn tất / Chờ nghiệm thu`. Không đồng nghĩa `Accepted` hoặc 100%.

## 2. Personal Settings

- Người dùng quản lý notification preference của chính mình.
- Chỉ notification xã hội như Feed/Recognition được phép tắt.
- Notification account, security, Task, Leave và Recruitment liên quan luôn bắt buộc.
- Chỉ có notification trong app ở Phase 3.
- Profile, account, password và theme tiếp tục dùng bề mặt hiện có; không tạo nguồn dữ liệu cạnh tranh.

## 3. Recruitment

Baseline này được mở rộng bởi ADR-0017 ngày 01/10/2026. Quy tắc hiện hành tại [Yêu cầu HR mở rộng](hr-expansion-requirements.md): bản nháp → gửi → HR/CEO duyệt → công khai; Leader được quản lý liên hệ/CV/pipeline trong Team, HR/CEO company scope và độc quyền convert Employee thử việc. Retention từ chối sáu tháng giữ nguyên. Việc xuất bản tin công khai không tự công khai các opening legacy.

## 4. Documents

- Uploader: Leader, HR, CEO.
- Audience: Employee cụ thể, một hoặc nhiều Team, company, hoặc HR confidential.
- Leader chỉ phát hành trong Team lãnh đạo/Employee thuộc Team đó. HR/CEO có company scope; HR confidential chỉ HR/CEO đọc.
- Một document có nhiều version; mỗi version tối đa 10 file, 25 MB/file.
- Download luôn qua endpoint xác thực và kiểm ACL.
- Soft-delete/archived file giữ 30 ngày rồi worker purge.
- Local-media persistent volume là baseline. Object storage production dài hạn **Chưa quyết định**.

## 5. Recognition và Stars

- Leader, HR và CEO được gửi Recognition; không tự gửi cho mình.
- Leader chỉ gửi/cấp sao trong Team lãnh đạo; HR/CEO có company scope.
- Recognition không tự cộng sao.
- Star balance được tính từ append-only ledger. Sao không hết hạn trong baseline.
- Điều chỉnh sai lệch tạo ledger entry mới; không sửa/xóa lịch sử.
- Mọi nhân sự đang hoạt động xem leaderboard tháng/quý/năm; chỉ xem ledger chi tiết của chính mình.

### Mở rộng Sao & Đổi thưởng ngày 02/10/2026

**Đã chốt qua [ADR-0020](../decisions/0020-stars-redemption-and-recognition.md); `Implementation hoàn tất / Chờ nghiệm thu sản phẩm`, riêng với baseline.**

- Ghi nhận đóng góp chuyển vào pane nhân sự trong Đánh giá nhân sự, lọc theo Employee/tháng; không tự đổi điểm KPI hoặc cộng sao. Navigation cũ đổi thành **Sao & Đổi thưởng**.
- HR/CEO quản lý quà (tên, mô tả, nhóm, chi phí sao, tồn khả dụng, hoạt động), duyệt yêu cầu và xác nhận đã trao. Không tự duyệt/từ chối/trao yêu cầu của mình.
- ~~HR/CEO đặt hạn mức cấp sao cho mỗi Team/tháng. Leader chỉ cấp sao dương trong Team, dùng chung hạn mức của Team; chưa có hạn mức hoặc hết hạn mức thì server từ chối. Không hạ hạn mức dưới số đã dùng. HR/CEO cấp và điều chỉnh toàn công ty; điều chỉnh giảm không làm âm số dư khả dụng.~~ Thay bằng [ADR-0151](../decisions/0151-two-star-wallets-and-bill-redemption.md) (15/12/2026): mỗi nhân sự có ví tặng (mặc định 50 sao/tháng, tối đa 5 sao mỗi lần, sang tháng về đủ) và ví nhận; 1 sao = 1.000đ; đổi quà bằng bill, Kế toán thanh toán xác nhận chuyển tiền. HR/CEO vẫn điều chỉnh ví nhận.
- Nhân sự đổi quà đang hoạt động khi đủ sao và còn tồn. Khi gửi, giữ sao bằng bút toán âm và giữ một quà; snapshot tên/chi phí không đổi khi catalog sửa sau đó.
- Yêu cầu đi từ Chờ duyệt → Đã duyệt → Đã trao; Chờ duyệt có thể bị từ chối. Người yêu cầu hoặc HR/CEO hủy trước khi trao, kể cả đã duyệt. Hủy/từ chối cần lý do, hoàn sao và tồn đúng một lần; đã trao không hủy trong phạm vi này.
- Số dư khả dụng đã trừ phần giữ; sao đang giữ hiển thị riêng. Leaderboard tính cấp/điều chỉnh, bỏ qua giữ/hoàn đổi thưởng. Chỉ chủ sở hữu đọc ledger cá nhân; HR/CEO xem yêu cầu company phục vụ xử lý.
- Gợi ý quà hiển thị dạng card bấm xem chi tiết, gồm voucher giảm giá đồ ăn, du lịch, ngày nghỉ và các lựa chọn ăn uống, giải trí, học tập, thiết bị. Card gợi ý ghi rõ “Chưa mở đổi”; chỉ HR/CEO được dùng “Tạo quà từ mẫu” để điền tên, nhóm và mô tả vào form. Không tự đặt giá sao, tồn hoặc mở đổi; catalog thật vẫn cần HR/CEO cấu hình và lưu.
- Card quà đang mở đổi hiển thị số sao, số lượng và trạng thái đủ sao/hết quà. Bấm card mở chi tiết và xác nhận trước khi gửi yêu cầu. Phần thưởng ngày nghỉ hoặc du lịch được HR xử lý theo điều kiện đã công bố; không tự cộng phép, sửa bảng công hay đặt dịch vụ bên ngoài.

## 6. Ngoài phạm vi

**Chưa quyết định và không hiện thực:** ngân sách tiền mặt tổng của CEO, quy đổi sao/tiền, email/SMS/push, object storage product cụ thể. Catalog và redemption đã được mở qua ADR-0020.

**Không làm:** CRM achievement ingestion, ASSETCONTROL integration, Payroll, máy chấm công hoặc workflow Approval tổng quát trong Phase 3.

## Liên kết tài liệu Lark - 17/10/2026

**Đã chốt theo yêu cầu người dùng:** mỗi JD là một mục Tài liệu; bấm mở trực tiếp Lark trong tab mới. Tài liệu liên kết dùng cùng audience/quyền hiện có; không sao chép nội dung hay thay quyền tại Lark. Các tài liệu mẫu được lưu trữ theo quy trình hiện có.

## Thư mục tài liệu — 22/10/2026

**Đã chốt qua [ADR-0045](../decisions/0045-document-folders-and-recovery.md):** Tài liệu mở bằng danh sách thư mục; chọn thư mục mới thấy tài liệu. HR/CEO tạo và đổi tên; thư mục đầu tiên là **JD tuyển dụng**, chứa toàn bộ tài liệu cũ được phục hồi. Phạm vi xem, link Lark, file, version và lưu trữ 30 ngày giữ nguyên. Thư mục không cấp thêm quyền đọc.

Tài liệu trước đây đang lưu trữ tiếp tục nằm trong mục Hiện lưu trữ; không phát hành lại các mẫu cũ. Chủ tài liệu đã xóa được bàn giao cho HR hiện tại, có audit nguồn; lịch sử giữ tên người tải ban đầu. Không khôi phục lại nhân sự/account hoặc chấm công cũ.

## Tài liệu chỉ dùng link — 23/10/2026

Theo [ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md), Tài liệu chỉ nhận liên kết HTTPS, giữ thư mục/metadata/audience. Không tải file hoặc thêm version file. Người dùng yêu cầu xóa cứng đúng 12 tài liệu file local và bytes tương ứng; giữ 26 JD link. Nội dung ở nguồn ngoài không được sao chép vào ERP. Thay baseline upload ở các phần cũ.

## Đổi thưởng gọn và bảng Ads — 23/10/2026

Đã chốt qua [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md): chỉ hai tab Đổi thưởng/Bảng xếp hạng. Các thao tác quản lý và lịch sử mở từ nút; chỉ HR quản lý danh mục, quyền cấp sao/hạn mức/duyệt quà giữ nguyên. Mọi nhân sự hợp lệ xem Ads toàn công ty từ CRM, gộp UUID rồi phân hạng doanh số trừ CPQC hoặc %CPQC như Thống kê. Test theo mã win để sau; không tự thưởng tiền/sao từ hạng.

## Bảng Test theo mã win — yêu cầu tiếp theo 23/10/2026

**Đã triển khai API Kanban VPS và MRERP local, chờ nghiệm thu sản phẩm:** người dùng mở phạm vi Test đã hoãn trong ADR-0047. Bảng Test nằm cùng mục Bảng xếp hạng với Ads, tổng hợp tất cả Team. Nguồn là cột **Mã win** trong MREKANBAN; Team căn cứ workspace, mã thuộc người viết bình luận chứa mã. Người có nhiều mã hơn xếp trên. Không lấy người tạo thẻ hoặc người quản lý workspace thay cho tác giả bình luận; không tự cấp sao/tiền.

Theo [ADR-0048](../decisions/0048-kanban-test-ranking.md), mỗi thẻ là một mã; nhiều bình luận cùng tác giả không cộng thêm. Nhiều tác giả, thiếu tác giả hoặc chưa ghép Employee để Cần xác nhận, không tự cấp cho ai. Chọn tháng như Ads, kỳ nguồn cấu hình theo bảng Kanban; tổng kết cuối tháng. Một Employee nhiều Team có một dòng tổng; đồng hạng như Ads. MREKANBAN có cả bình luận Trello chưa ánh xạ tác giả; không tự ghép bằng tên hiển thị. Người dùng đã duyệt kết nối projection chỉ đọc qua HTTPS/Ed25519 và triển khai sau kiểm thử; không đọc chéo database.

## Đồng bộ hai bảng xếp hạng — 23/10/2026

**Nghiệp vụ đã duyệt:** sau khi CRM công bố dữ liệu thành công, tự cập nhật Ads từ CRM và Test từ Kanban cho tháng liên quan. Giữ Làm mới; nguồn lỗi giữ kết quả gần nhất và báo trạng thái, không chặn bảng còn lại hoặc Đổi thưởng. Khi đang xem, bảng tự cập nhật mỗi 30 giây và khi quay lại cửa sổ. Ads mặc định API trực tiếp, vẫn có Sheet. Không tự cấp thưởng, không thay cách tính hạng hoặc kỳ nguồn Kanban. Thiết kế triển khai tại [ADR-0049](../decisions/0049-ranking-publication-sync.md) đã được duyệt để kích hoạt local ngày 23/10/2026.
