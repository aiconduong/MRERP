# Nghiệm thu HR mở rộng

Áp dụng cổng [04](../04-tieu-chi-nghiem-thu.md) và test strategy. Trạng thái chờ nghiệm thu, không tự đánh dấu Accepted khi test xanh.

Điều chỉnh giữ nguyên JD gốc 23/10/2026: 15 backend tests public/JD đạt trên DB riêng, gồm submit/duyệt/public khi không có text-copy, URL frame giới hạn Lark, query/userinfo/port/scope/lưu trữ và các quyền CV hiện hành. Ba luồng Playwright đã qua: xem iframe gốc/gửi CV/lỗi-thử lại ở desktop và mobile; link gốc/form khi không nhúng được; tạo tin và xem trước từ JD không có bản sao chữ. Đã kiểm trang thật nhúng tài liệu Lark ở trạng thái guest, thấy đúng ảnh bìa, logo, bảng và định dạng nguồn; nút Ứng tuyển đi tới form ERP. Public URL hợp lệ, hash HiringRequest và số Opening/Candidate/Application/CV giữ nguyên trước/sau deploy. Không migration, không gửi hồ sơ giả trên live. Image rollback `before-careers-original-20261023` trên backend/frontend. Đây là bản thay cho phần trình bày text ở kiểm chứng dưới.

Kiểm chứng local 23/10/2026 cho ADR-0050: 14 backend tests public/JD trên SQLite riêng đạt, gồm gửi không liên hệ, CV private, quyền/scope, tin đóng/hết hạn và snapshot không đổi khi nguồn đổi. Playwright form tối giản đạt ở 1440px/390px, kiểm thiếu consent, lỗi/thử lại và multipart chỉ gửi tên/CV/consent. TypeScript/build/lint đạt; docs/diff checks đạt. Phát hành overlay frontend/API lên image hiện hành, không migration hoặc submit hồ sơ giả trên live. Public JD thật HTTP 200 và SHA-256 khớp snapshot trước cập nhật; số Candidate/Application/CV giữ nguyên. Rollback bằng tag `before-careers-minimal-20261023` của backend/frontend, giữ database/media.

- Leader tạo/sửa draft → gửi → HR duyệt → public tin → ứng viên nộp CV → Leader xem và chuyển pipeline → HR convert Employee.
- Legacy opening không public; rejected/closed/expired không xuất hiện; không rò justification/requester/storage path.
- CV định dạng/dung lượng sai bị từ chối; tải file phải qua ACL; ngoài Team/thiếu capability/inactive/terminated bị chặn.
- Theo điều chỉnh ADR-0050, tin gắn JD dùng chính tài liệu gốc để giữ layout, có Mở JD gốc và nút tới form. Tạo/gửi/duyệt tin có JD URL hợp lệ không yêu cầu text-copy; legacy thiếu hạn không tự public. Chỉ Họ tên + CV + consent là gửi được; email/điện thoại trống không chặn, không tự trích liên hệ hoặc lộ Candidate UUID. Desktop/mobile chỉ có hai trường nghiệp vụ, lỗi cho thử lại và giữ dữ liệu đang nhập.
- KPI: công thức Decimal, weight 100, thiếu completion/comment không chốt; unique tháng; stale update trả 409.
- Staff không thấy draft hoặc phiếu người khác, chỉ xác nhận own; HR/CEO xem/mở lại nhưng không tự chấm; Leader ngoài Team bị chặn.
- Reopen giữ snapshot và phản hồi cũ; bắt buộc lý do; chốt lại yêu cầu nhân sự xác nhận lại.
- Backend suite, frontend build, E2E hai luồng, docs checker và git diff --check đạt; giao diện kiểm tra desktop/mobile.

## Bằng chứng kỹ thuật 01/10/2026

- Backend suite SQLite: 114 tests đạt; sau đó bổ sung test cạnh tranh dành riêng PostgreSQL.
- PostgreSQL: 20 tests Recruitment/Performance đạt, gồm hai writer cùng version trả 200/409.
- Public CV validation/audit thay đổi cuối: hai test liên quan chạy lại PostgreSQL đạt.
- Playwright: 5 tests HR mở rộng/Phase 3 đạt; hai luồng mới chạy lại sau sửa giao diện đạt.
- Frontend production build, OpenAPI validate, makemigrations --check, docs checker và diff whitespace đạt.
- Migration đã áp dụng Docker local sau backup; /careers và public API trả HTTP 200. Chưa deploy VPS/Internet và chưa thay thế nghiệm thu người sở hữu sản phẩm.
- Giao diện desktop/mobile đã kiểm tra; reviewer độc lập xác nhận hai điểm sửa (lỗi form tại chỗ và selected row) đạt.

## Demo 06/10 — bổ sung ADR-0021

Theo [ADR-0022](../decisions/0022-short-recruitment-pipeline.md), nghiệm thu thêm: UI không có cột Đề nghị; Phỏng vấn→Đã tuyển trực tiếp, không nhảy Mới→Đã tuyển; kế hoạch sử dụng nhân sự chỉ nội bộ/draft, không vào preview/public. Kiểm tra ACL/khóa account/employment ended và convert vẫn chỉ HR/CEO. Migration offer→interview tăng version, giữ notes/history/CV; trạng thái vẫn chờ nghiệm thu sản phẩm.

Bằng chứng ADR-0022 ngày 03/10: 21 Recruitment tests đạt trên PostgreSQL (8,18 giây), gồm kiểm tra migration dữ liệu/history, chuyển trực tiếp hired, từ chối stage offer và scope/redaction của kế hoạch nội bộ. E2E Leader tạo tin có kế hoạch → HR duyệt → public nộp CV → screening → interview → hired đạt trên DB giả riêng. Build đạt; lint không có lỗi, còn warnings React; OpenAPI validate 0 lỗi/6 warnings enum buổi nghỉ. Docs/diff và migration drift đạt. Backup trước migrate được giữ local; Docker đã áp dụng migration 0004. Reviewer giao diện narrow refinement desktop/mobile trả `ship` không có material fixes; không thay nghiệm thu sản phẩm.

Trạng thái: Implementation / Chờ nghiệm thu sản phẩm.

- Leader sao chép cấu trúc KPI tháng trước, completion/comment trống; ngoài scope/Staff/account khóa bị chặn; không tự tạo phiếu. Lịch sử theo ACL, Staff không thấy draft.
- Chốt → nhân sự nhận thông báo → xác nhận → Leader nhận thông báo; HR mở lại có lý do và snapshot còn nguyên.
- Xem trước tin không xuất bản và không có justification; tìm/lọc và zero-result đúng. Hồ sơ mới vào pipeline, mở CV có ACL.
- Lưu lịch/ghi chú trong Team, stale version trả 409; terminal không sửa, timezone đúng, không tự đổi stage. Notes không vào public/projection không quản lý/audit và được xóa khi ẩn danh.
- Demo ba vai trò Leader/HR/Staff theo docs/04 và test strategy, không dùng test xanh để tự đánh dấu Accepted.

Bằng chứng tự động ngày 03/10: 152 backend tests PostgreSQL đạt; 4 Interview tests chạy lại sau sửa phạm vi notification đạt. Các luồng E2E tuyển công khai/CV/pipeline, KPI chốt–xác nhận–mở lại và lưu lịch phỏng vấn/tìm kiếm đã đạt trên DB giả riêng; hai luồng nâng cấp HR chạy lại sau sửa UI mobile đạt. Build/OpenAPI/docs/diff và migration drift đã kiểm tra. Hướng dẫn thao tác/evidence đầy đủ ở [local pilot](../archive/operations/local-pilot.md#kịch-bản-demo-hr-ngày-0610). Trạng thái vẫn chờ nghiệm thu sản phẩm.


## Hồi quy QA ngày 07/10/2026

[Báo cáo kiểm thử toàn diện MRERP](../archive/testing/mrerp-qa-20261007.md) ghi 207 backend và 33 E2E đạt trên môi trường Docker QA riêng, cùng kiểm tra cạnh tranh PostgreSQL, tải 5–10 phiên, worker/Redis và restore DB/media giả. Không seed/reset database local/demo; trạng thái nghiệm thu sản phẩm giữ riêng, không tự chuyển Accepted.

## Gia hạn tin - 17/10/2026

Tin hết hạn/đóng không có link công khai, xem được nội dung nội bộ. Gia hạn hợp lệ mở lại cùng slug; không mất ứng viên. Chặn thiếu quyền, ngoài Team, tài khoản khóa/nghỉ việc, tin chưa duyệt, hạn quá khứ/không tăng và request stale; public không lộ nội dung nội bộ.

## Giao diện đánh giá C — 22/10/2026

- Danh sách hẹp và phiếu ba tab; mobile đóng phiếu trở về danh sách, không tràn ngang. Điều hướng tab bằng bàn phím.
- Sửa KPI, lưu/chốt và sao chép giữ API/version hiện có; bản mới chỉ tạo khi lưu. Phiếu stale báo lỗi và giữ nội dung chưa lưu.
- Tổng kết giữ nhận xét, Task, lịch sử, Staff xác nhận và HR/CEO mở lại có lý do theo quyền server.
- Điểm/tiền thưởng phạt chưa cấu hình, không có số mẫu hoặc thao tác ghi chế tài; không thay tổng KPI.

Bằng chứng: `e2e/performance-compact.spec.ts` đạt 5/5 bằng API giả (không ghi DB local), bao gồm lưu/chốt, sao chép, stale, HR và Staff. TypeScript/Vite build đạt. Đây là kiểm thử giao diện, không thay nghiệm thu backend/ACL hay duyệt chính sách thưởng phạt.


## JD toàn văn và gửi gọn — 23/10/2026

- Chọn vị trí hiển thị toàn văn JD trong xem trước; bản public sau HR duyệt giữ cùng nội dung.
- Không có lý do, hạn nhận, Lưu nháp trên form. Gửi một lần tạo pending atomic, không tự công khai.
- Thiếu nội dung, JD ngoài quyền hoặc lưu trữ bị chặn; rollback không để yêu cầu rỗng.
- Tin JD không hạn được mở khi approved/published, đóng thì không nhận hồ sơ; tin legacy thiếu hạn không bị mở lại, tin cũ hết hạn vẫn ẩn.
- Đổi nội dung nguồn không thay snapshot tin đã duyệt; public không lộ lý do/kế hoạch nội bộ.

## Bản thử JD tĩnh — 23/10/2026

Theo [ADR-0052](../decisions/0052-local-static-jd-trial.md), một JD local giữ toàn bộ text/định dạng HR và ảnh local; không phụ thuộc tải Lark. Box Họ tên/CV/consent giữ API hiện hành, kiểm đóng tin, lỗi/giữ input và không gửi CV giả vào DB. Đạt desktop/mobile, 3 unit tests làm sạch HTML và 3 E2E bằng API giả. [Bằng chứng dung lượng và tốc độ](../archive/testing/static-jd-trial-qa-20261023.md); chờ người sở hữu sản phẩm xem bản thử, chưa chuyển hàng loạt.

## JD tĩnh tại link ERP — 26/10/2026

Đã áp dụng tin được chọn theo [ADR-0053](../decisions/0053-static-jd-on-erp-careers.md). Giữ text/layout HR và box Họ tên/CV/consent; kiểm trạng thái qua API ở server trước trang/asset, chặn nguồn không khớp, tin đóng và API lỗi. Sáu Node tests server, năm Playwright flows bằng dữ liệu giả, TypeScript/build và kiểm desktop/mobile/đi từ danh sách đạt. Không thay dữ liệu nghiệp vụ hoặc gửi CV giả vào DB đang dùng. [Bằng chứng QA và phép đo trên đúng URL 4173](../archive/testing/static-careers-qa-20261026.md); không tự coi là nghiệm thu sản phẩm hoặc chuyển mọi JD.

## Thư viện JD tĩnh — 26/10/2026

ADR-0054 mở rộng thành 26 template: text toàn văn/bảng/ảnh được đối chiếu nguồn và kiểm desktop/mobile, không tải Lark. Kiểm tin mới gửi duyệt → HR duyệt → slug bất kỳ tự dùng template tương ứng, thiếu catalog bị chặn ở submit/approve, tin lưu trữ không còn public. Preview kiểm allowed, thiếu capability, thiếu quyền Documents/ngoài scope, field redaction và account khóa/nghỉ việc. Chín Node tests, chín Playwright flows và 22 backend tests liên quan đạt với dữ liệu tách biệt; không tạo tin/CV giả trên DB đang dùng. [Bằng chứng catalog và rollout](../archive/testing/static-jd-catalog-qa-20261026.md).

## KPI mốc tháng — 23/10/2026

Theo ADR-0051, đã triển khai local. 11 tests performance/milestone đạt, gồm bậc biên, 150 triệu = 5,25 triệu, mốc đăng ký không chi phối thưởng, thiếu dữ liệu khác 0, projection lỗi tạm tính, staff chỉ xem mình, ngoài scope/mất capability/inactive, return-resubmit-approve và version cũ. Frontend build đạt; lint component có cảnh báo set-state-in-effect (không lỗi), bundle warning kích thước hiện hữu. OpenAPI sinh thành công (0 errors, 6 enum warnings hiện hữu); docs checker đạt. Đã kiểm tra UI Leader và Staff local: staff chọn mốc thì nút gửi được bật; không tạo đăng ký thật thay nhân sự trong lúc kiểm tra. Backup DB trước migration 0003; không thay lương hoặc ghi trả thưởng.

### Kết quả KPI gọn — 03/11/2026

- Nhân sự chưa đăng ký vẫn đọc được thực đạt/thưởng từ snapshot, GET không tạo MonthlyMilestone.
- Staff không đọc nhân sự khác; Leader chỉ Team hiện hành; thiếu capability/account không hợp lệ bị từ chối. Nhân sự ngoài official/probation không có trong overview.
- Không thay bonus theo target; thiếu dữ liệu hiện dấu gạch, không thành 0; bảng sắp thực đạt giảm dần, null cuối.
- Chuyển Kết quả tháng / Phiếu đánh giá giữ tháng và phiếu cũ; duyệt hoặc trả lại dùng API/version hiện hành.
