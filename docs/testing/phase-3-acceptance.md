# Tiêu chí nghiệm thu Phase 3

## Link-only — 23/10/2026

[ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md) thay các yêu cầu tạo file/version ở baseline. Tạo tài liệu bắt buộc HTTPS; không nhận file kể cả kèm link; endpoint version bị chặn. UI chỉ nhập liên kết. Quyền đọc, tạo/đổi tên thư mục và archive/restore link giữ nguyên. 14 tests Documents đạt trong suite 39 tests Documents/Leave; 2 UI folders/link-only đạt trên bản frontend đã cập nhật. Fixture file cũ chỉ kiểm hồi quy đọc lịch sử, không đi qua API tạo file mới.

Local đã xóa cứng đúng 12 Document, 12 DocumentVersion, 12 DocumentFile và 12 file media sau đối chiếu UUID/checksum và snapshot. Còn 26 link có UUID/title/URL nguyên vẹn. Fingerprint nhân sự, Team, account, đơn nghỉ, công, KPI và thư mục không đổi.

Phase 3 chỉ `Accepted` sau khi người sở hữu sản phẩm nghiệm thu. ADR Accepted hoặc test xanh không tự thay thế bước này.

## Personal Settings

- Người dùng bật/tắt social notification và preference được lưu qua API/database.
- Notification bắt buộc vẫn được tạo khi social notification bị tắt.

## Recruitment

- Leader tạo request trong Team → HR duyệt → opening xuất hiện.
- Leader ngoài Team không thấy candidate/application.
- HR chuyển pipeline đúng state và convert application `hired` thành Employee `Thử việc` đúng một lần.
- Candidate rejected quá sáu tháng được ẩn danh bởi worker.

## Documents

- Leader upload document Team; Staff trong Team tải được, người ngoài Team bị từ chối.
- Version history giữ metadata đúng; archive/soft-delete không làm file public.
- Count, size, MIME, filename và protected download đều được test.

## Recognition và Stars

- Leader gửi Recognition/cấp sao trong Team nhưng không thể tự thao tác hoặc vượt scope.
- Recognition không tự cộng sao.
- Ledger append-only, balance đúng và leaderboard không lộ transaction detail.

## Sao & Đổi thưởng — ADR-0020

**Trạng thái: Implementation hoàn tất / Chờ nghiệm thu sản phẩm.** Bằng chứng baseline ngày 29/08 không thay thế kiểm tra phần mở rộng này.

- Ghi nhận nằm trong pane nhân sự/tháng tại Đánh giá nhân sự; đổi nhân sự/tháng không giữ nhầm nội dung cũ; không đổi KPI hoặc tự cộng sao. Navigation hiển thị Sao & Đổi thưởng.
- HR/CEO ghi nhận theo capability riêng, kể cả không được sửa KPI và nhân sự chưa có phiếu. Staff chưa có phiếu vẫn xem ghi nhận own theo tháng. Danh sách yêu cầu đổi thưởng tải đủ các trang, không âm thầm bỏ yêu cầu sau giới hạn trang đầu.
- HR/CEO tạo/sửa/ngừng quà, đặt hạn mức Team; Staff/Leader bị từ chối endpoint quản trị. Mẫu gợi ý không tự kích hoạt quà/tồn/giá tiền.
- Card voucher đồ ăn, du lịch và ngày nghỉ bấm được bằng chuột hoặc bàn phím; mở chi tiết, đóng bằng Escape và trả focus về card. Gợi ý ghi rõ chưa mở đổi; Staff không có nút tạo quà hoặc xác nhận đổi mẫu. HR dùng mẫu để điền form với số sao/tồn bằng 0 và “Mở đổi” tắt, rồi tự cấu hình trước khi lưu. Card quà thật hiển thị chi phí/tồn, không gửi được khi thiếu sao/hết quà; tìm kiếm có trạng thái không có kết quả, desktop/mobile không tràn ngang.
- Leader chỉ cấp dương cho người khác trong Team có hạn mức tháng, không vượt quota kể cả hai request đồng thời. Hạ quota dưới số đã dùng bị từ chối; HR/CEO giảm sao không làm âm số dư.
- Nhân sự đủ sao/tồn gửi yêu cầu, số dư khả dụng giảm và held tăng; tên/chi phí snapshot đúng. Không đủ sao, hết tồn, quà ngừng hoạt động hoặc chi phí đã thay đổi bị từ chối mà không để lại hold/tồn lệch.
- Retry cùng request key không giữ sao/tồn lần hai; key khác nội dung bị từ chối. Cạnh tranh đổi quà không gây âm số dư/tồn.
- HR/CEO khác duyệt → xác nhận trao; held về 0 mà không trừ lần hai. Không tự duyệt/từ chối/trao, không sai state hoặc xử lý ngoài scope.
- Hủy pending/approved bởi own hoặc manager, từ chối pending bởi manager khác: bắt buộc lý do và hoàn sao/tồn đúng một lần kể cả retry; không hủy fulfilled.
- Staff/Leader chỉ nhận yêu cầu own, HR/CEO nhận company; ledger vẫn own và leaderboard không bị hold/refund làm thay đổi điểm. Account khóa/employment không hợp lệ bị chặn ở mọi endpoint nhạy cảm.
- Có evidence migration forward/reverse/forward trên DB tạm, contract validation, backend authorization/concurrency, lint/build và E2E tạo quà → đổi → duyệt → trao/hủy. Rollback dữ liệu thật giữ schema hoặc restore backup, không reverse xóa yêu cầu/ledger mới.

## Bằng chứng chung cho mọi slice

- PostgreSQL tests, migration forward/reverse/forward, OpenAPI validation, frontend lint/build và Playwright.
- Audit cho hành động nhạy cảm và không có password/token/PII payload/file path trong audit.
- UI có loading, empty, error, forbidden và trạng thái đang lưu.

## Bằng chứng implementation ngày 29/08/2026

- 100 backend tests toàn MRERP; riêng `preferences_domain`, `recruitment_domain`, `documents_domain`, `rewards_domain` có 13 tests xanh.
- 3 Playwright E2E Phase 3 xanh: pipeline/convert Employee, Documents Team ACL và Recognition/Star/notification preference.
- OpenAPI sinh và validate không có error/warning; migration Phase 3 đã chạy forward → reverse → forward trên database tạm.
- Frontend lint/build xanh. Trạng thái vẫn là `Chờ người sở hữu sản phẩm nghiệm thu`, không tự chuyển `Accepted`.

## Bằng chứng mở rộng ngày 02/10/2026

- Hai Playwright E2E dùng backend thực trên SQLite cô lập đạt: HR cấu hình quà/hạn mức → Leader cấp sao/ghi nhận → Staff đổi quà → HR duyệt/trao; luồng Recognition/preferences hiện có đã cập nhật và đạt.
- PostgreSQL: lượt cuối đạt 18/18 test Rewards, không bỏ qua test; gồm cạnh tranh hạn mức và đơn vị tồn cuối. SQLite E2E không thay thế kiểm chứng khóa đồng thời PostgreSQL.
- Frontend build đạt. Finish review desktop/mobile đạt sau sửa quyền Recognition độc lập KPI và đọc đủ trang yêu cầu đổi quà.
- Docker local đã cập nhật sau backup và migration.
- Đây là bằng chứng kỹ thuật trong task, không tự chuyển sang nghiệm thu sản phẩm `Accepted`.

## Bằng chứng card quà ngày 06/10/2026

- Hai Playwright E2E trên backend thực/SQLite cô lập đạt: card gợi ý → HR cấu hình và mở quà → Staff xem/kiểm tra thiếu sao; luồng cấp sao → đổi quà → HR duyệt và trao vẫn đạt. Sau chỉnh màu lựa chọn và góc card theo DESIGN.md, test card quà chạy lại đạt.
- Kiểm tra card voucher đồ ăn, du lịch, ngày nghỉ; tìm kiếm không có kết quả; bàn phím/Escape/trả focus; HR điền mẫu với số sao/tồn bằng 0 và tắt mở đổi; Staff không tạo hoặc đổi mẫu. Desktop/mobile, nền sáng/tối và giá sao dài có ảnh kiểm tra, không tràn ngang.
- Frontend build/lint và checker tài liệu đạt; lint giữ các cảnh báo effect sẵn có. Phạm vi là giao diện và mẫu gợi ý, không thay API/schema/quyền nghiệp vụ hay tự thêm phép, tồn hoặc dịch vụ đối tác.
- Bằng chứng kỹ thuật này không tự thay thế nghiệm thu sản phẩm của người sở hữu.


## Hồi quy QA ngày 07/10/2026

[Báo cáo kiểm thử toàn diện MRERP](../archive/testing/mrerp-qa-20261007.md) ghi 207 backend và 33 E2E đạt trên môi trường Docker QA riêng, cùng kiểm tra cạnh tranh PostgreSQL, tải 5–10 phiên, worker/Redis và restore DB/media giả. Không seed/reset database local/demo; trạng thái nghiệm thu sản phẩm giữ riêng, không tự chuyển Accepted.

## Liên kết JD - 17/10/2026

Kiểm tra link HTTPS mở thẳng Lark; từ chối URL nguy hiểm, link kèm file và upload version cho link. Giữ kiểm quyền tạo/đọc ngoài audience; tài liệu mẫu archive không xuất hiện mặc định.

## Thư mục tài liệu — 22/10/2026

Theo [ADR-0045](../decisions/0045-document-folders-and-recovery.md): HR tạo/đổi tên, chống trùng/stale, audit; Staff/Leader không ghi. Folder/count và tài liệu theo ACL; account khóa/nghỉ việc/thiếu capability bị chặn. Upload giữ scope, tài liệu phân trang được đọc đủ. Mobile không tràn ngang, giữ breadcrumb và tên thư mục dài. Phục hồi phải giữ đủ metadata/file/checksum, không làm đổi fingerprint nhân sự/account/công/KPI.

Bằng chứng local: 13 API tests Documents trên PostgreSQL và 2 UI tests với API giả. Diễn tập khôi phục riêng 38 tài liệu (26 active, 12 archived) cùng 12 file; fingerprint Employee, Team, leadership, account, AttendanceRecord, publication và KPI không đổi. Nghiệm thu sản phẩm giữ riêng.

Sau cập nhật ERP local: xác nhận 38 tài liệu thuộc JD tuyển dụng, đối chiếu 12 checksum file, URL và tên người tải bản gốc. API đọc bằng HR/CEO/Staff trả đúng số tài liệu và số đếm thư mục theo quyền. Phục hồi giữ nguyên fingerprint 77 nhân sự, 6 Team, 7 liên kết Leader, 77 account và 1.830 bản ghi chấm công. Build frontend, kiểm migration drift và checker tài liệu đạt.
