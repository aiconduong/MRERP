# QA — CPQC campaign và tổng kỳ, 14/10/2026

Phạm vi theo [ADR-0036](../../decisions/0036-campaign-cpqc-report.md), local EDU trước. Hướng dẫn: [CPQC campaign](../../operations/campaign-cpqc.md).

## Kết quả kỹ thuật

- PostgreSQL QA cô lập: toàn bộ 127 test CRM đạt; sau đó bổ sung case Decimal 0.000000000001 và malformed commit, chạy lại 11 test CPQC đạt. 7 test ERP bridge đạt.
- Bao phủ một ngày trong tháng, null/0, Decimal nhiều tiền tệ, account/campaign filter, thay snapshot không cộng trùng, preview riêng, conflict nguồn/Sheet/policy, commit lặp, rollback audit, trace theo quyền và unknown campaign không lộ chi tiết.
- Cạnh tranh PostgreSQL: 2 commit policy cùng baseline cho kết quả 1 thành công/1 conflict; 4 reader đồng thời đọc 4 lần mỗi phiên chỉ nhận bản chưa công bố hoặc tổng hoàn chỉnh.
- E2E CPQC giả đạt: preview → xác nhận → tổng tháng chỉ có 1 ngày, đổi cửa sổ không đổi tổng, đủ 31 cột, reload/panel đóng, trace, Escape, toàn màn hình và mobile; CSRF bị từ chối khi thiếu.
- 8 E2E hồi quy Sheet/business đạt sau cập nhật assertion cho metadata ratio_applicable và tổng thiếu phạm vi theo yêu cầu mới. Không bỏ kiểm số tiền. Lần đầu QA Vite giữ module cũ, restart frontend; fixture dùng account đã ngừng cấp nên đổi sang account giả đang được cấp; selector select đổi sang role. Không dùng dữ liệu thật trong QA.
- Build frontend đạt; lint không lỗi, còn warnings effect hiện hữu và CpqcTrace đồng bộ trạng thái request. Bundle warning trên 500KB còn tồn tại.
- Migration drift và OpenAPI validate đạt. Docs checker/diff check đạt trước bàn giao.

## Local

Backup CRM trước migration tại thư mục private ignored `backups/cpqc-20261014/`. Migration 0009 chỉ bổ sung policy; cập nhật backend/worker/beat/frontend. Không đổi tài khoản, token, grants hoặc nguồn Meta; không seed local. Số bản ghi Order/AdCost/SheetDay/CampaignCoverage trước-sau giữ nguyên. Không publish policy EDU khi thiếu bằng chứng.

Đã kiểm UI local: Sheet EDU tháng 10 có 11 ngày đã công bố, tổng kỳ hiển thị và 20 ngày còn lại “—”. Chọn Facebook+Sheet giữ nguyên số đơn/doanh số, CPQC “—” cùng thông báo chưa có quy tắc. Panel CEO nhận đúng tài khoản đã cấp. Kiểm tra từ bên trong backend/worker: không có mount token/Docker socket, không kết nối Meta/IP Internet hoặc các cổng host đã thử.

## Chưa đạt nghiệm thu tiền thật

EDU mới có một account được cấp. Chưa xác nhận tỷ giá toàn kỳ, điều kiện campaign/sản phẩm và danh sách nguồn đầy đủ. Sheet cache cũng chưa được Kế toán chốt đối chiếu độc lập. Vì vậy **chưa kết luận CPQC Facebook khớp Sheet**, chưa công bố quy tắc thật. Snapshot đã đọc giữ nguyên; không lấy số QA làm bằng chứng tiền thật.

## Nghiệm thu cấu hình thật sau xác nhận người dùng

Đã áp dụng policy tháng 10 cho EDU qua giao diện CEO theo xác nhận mới (26.250 VND/USD, tất cả campaign nhận diện đúng người). Giữ phạm vi chưa đầy đủ vì chỉ một tài khoản được cấp. Cộng độc lập từng dòng snapshot đang được coverage trỏ tới và nhân tỷ giá: tổng cùng các tổng cá nhân khớp preview. Commit thành công và kiểm tra báo cáo sau reload; đơn/doanh số Sheet giữ nguyên. Không gọi Meta, không sửa nguồn hoặc credential trong bước này. Đây là kiểm chứng phép nối/tính từ snapshot thật, **chưa phải đối chiếu khớp toàn Team với Sheet**. Bằng chứng số tiền/screenshot lưu private trong tmp, không đưa dữ liệu thật vào fixture.

## Xử lý phiên báo cáo bị từ chối (14/10)

Log local xác nhận ERP từ chối xác minh context trước khi CRM tính báo cáo. Giao diện trước đây chỉ đọc session khi khởi động nên vẫn giữ tên CEO cũ; bridge gộp lỗi phiên, quyền và CSRF vào cùng thông báo. Chưa xác định được nguyên nhân cookie của trình duyệt người dùng mất hiệu lực; không coi phiên kiểm tra riêng đang hoạt động là bằng chứng phiên người dùng đã phục hồi.

Bridge nay phân biệt mã lỗi phiên/quyền và CSRF từ ERP bằng danh sách cho phép, không trả lỗi thô. Frontend kiểm tra lại session khi API trả 401/403; phiên không còn hiệu lực quay về đăng nhập, giữ URL/bộ lọc. Quyền bị thu hồi vẫn bị chặn; dịch vụ identity tạm lỗi không tự đăng xuất hoặc cấp quyền. Không thay cookie, password, grant, token Meta hoặc số liệu.

Kiểm chứng: 15 bài identity/CPQC đạt; E2E QA xóa cookie giữa phiên, đổi nguồn báo cáo, đăng nhập lại và giữ bộ lọc đạt. Lint/build đạt với warnings hiện hữu.

Full regression CRM đạt 131/131 trên test database QA tạo mới. Lần chạy `--keepdb` trước đó thất bại do test database cũ thiếu WriteLock seed; không phải lỗi dữ liệu local. Bản sửa đã cập nhật CRM backend/frontend local; reload phiên kiểm tra hợp lệ tải được báo cáo EDU.


## Reset trong Thống kê và số 0 khi thiếu nguồn

Đã kiểm thử 12 ca CPQC, gồm thiếu nguồn không khẳng định 0 và đủ nguồn có thể hiển thị 0. E2E QA dùng Meta giả kiểm tra nút trong Thống kê, chọn tài khoản, cắt ngày tương lai, poll/publish rồi tải lại báo cáo. Build, lint component, docs và diff check đạt. Local thực hiện reset qua giao diện với tài khoản đang được cấp, lấy từ đầu tháng đến ngày hiện tại thành công; cộng độc lập nguồn Decimal nhân tỷ giá khớp tổng hiển thị. Không cấp thêm account hoặc thay token. Bằng chứng tiền và screenshot giữ private trong tmp.

Theo xác nhận dọn local của người dùng: backup ERP trước xử lý, dùng dịch vụ employment/membership và audit, lưu trữ Team ngoài EDU sau khi bỏ gán nhân sự. Giữ CEO quản trị và sáu nhân sự EDU. Hồ sơ cũ là terminated, không xóa cứng lịch sử hoặc phá ràng buộc dữ liệu. Không áp dụng việc dọn này vào QA/pilot hay migration.


## Thu gọn panel và mở rộng nguồn theo xác nhận

Người dùng xác nhận quét toàn bộ 126 tài khoản hiện được token đọc. Đã cấp rõ danh sách này qua giao diện CEO, quy tắc USD 26.250 và nhận diện mã nhân sự giữ nguyên; không suy Team từ tên account. Nâng giới hạn cấu hình lên 1000, giữ giới hạn kiểm kê connector. Panel mặc định đóng, Đóng/Escape thu gọn, các công cụ nằm cùng thanh; giữ bảng hiện có khi đang lấy và chỉ tải lại sau đợt.

Full CRM regression 133 bài đạt trước bổ sung mã lỗi công khai; các mã lỗi đều lấy từ danh sách đã làm sạch. E2E cập nhật nhiều nguồn, nguồn lỗi, thu gọn/mở, cắt ngày tương lai và dừng phần còn lại khi rate_limit đạt. Build, schema validation và kiểm tra desktop/mobile đạt.

Lần lấy thật gặp rate_limit, đã dừng gửi thêm, không gọi lại hàng loạt hoặc coi lỗi là 0. Đã bổ sung chốt dừng tự động khi rate_limit/token/revision và chuyển cập nhật tuần tự. Đợt 126 nguồn chưa hoàn tất, không nghiệm thu tổng Team hoặc tuyên bố khớp Sheet. Chi tiết lần lấy giữ trong database/ảnh local private.


## Tiếp tục 126 nguồn và chặn tổng thiếu

- CRM regression: 137 tests pass; tập campaign/CPQC sau chỉnh sửa cuối: 40 tests pass. Reader: 11 tests pass trong container QA network none, certificate giả; có kiểm tra Retry-After và estimated_time_to_regain_access. Không thử ghi Meta thật.
- E2E QA: bỏ qua nguồn đã hoàn tất; chờ rate_limit rồi tiếp tục; mở lại trang giữ tiến độ; lần làm mới mới dùng since trong URL để không nhận nhầm snapshot cũ. Pass. Build, OpenAPI validation, migration drift và docs checker pass; bundle warning cũ còn giữ.
- Local: backup CRM private trước migration 0010. Chặn CPQC ngày thiếu bất kỳ account trong policy; số đơn/doanh số Sheet giữ nguyên.
- Lấy thật chưa nghiệm thu: Meta trả code 4; 22/126 tác vụ đúng kỳ 01–14/10 và revision hiện tại đã hoàn tất tại thời điểm bắt đầu tiếp tục. Tiến trình one-off local dùng API public, phiên CEO và CSRF, không đọc secret Meta; chờ cooldown và không tự thay quyền.
- Baseline đối chiếu mới đọc từ (Tổng Hợp_MKT) ngày 14/10, có số 01–13/10, giữ private. Không gộp với ảnh 01–08/10 hay bản nhập cũ. Chỉ chạy đối chiếu 6 người × 13 ngày × 3 chỉ số sau khi 126/126 nguồn hoàn tất; giá trị hiển thị Sheet làm tròn không được gọi là giá trị nền. Chưa xác nhận khớp tiền.


## Tối ưu phân trang và cập nhật bảng

- Reader cố định 500 dòng/trang, vẫn fields tối thiểu, cursor, mTLS, kiểm quyền/revision và GET-only. 11 reader tests pass trên network none với credential giả.
- Hai E2E QA pass: đợt ngoài trình duyệt hoàn tất khi panel đóng tự tải lại báo cáo, bảng cũ vẫn hiện trong lúc GET báo cáo bị trì hoãn, không có POST Reset tự phát; tiếp tục nguồn thiếu/rate-limit/publish/reload/lấy lại toàn kỳ giữ đúng.
- Frontend build pass; lint ba file thay đổi exits 0, còn warnings React effects đã có; docs checker 159 và diff check pass.
- Local cập nhật frontend/reader trong lúc không có job queued/running, không migration hoặc đổi dữ liệu/credential. Đợt thật tại thời điểm cập nhật 83/126, chưa nghiệm thu CPQC hoặc tốc độ hoàn tất Meta. Không khẳng định số tiền cập nhật tức thời tại Meta.

Tối ưu thêm truy vấn tổng CPQC: không join toàn bộ CampaignReset cho từng dòng campaign/ngày; coverage không tải payload/resolved. Luồng tổng bỏ dòng chi phí 0 và không dựng trace; luồng xem chi tiết vẫn giữ trace. Kiểm thử so sánh hai luồng phải khớp tiền/coverage, gồm dòng chưa nhận diện có chi phí. Đo một lần cùng kỳ EDU trên local: hàm converted trước 20,218 giây, sau 0,196 giây; không phải benchmark API end-to-end hay tốc độ Meta.

Sau tối ưu truy vấn: toàn bộ 139 CRM backend tests pass (6,349 giây), gồm đối chiếu kết quả luồng tổng/trace và kiểm tra SQL không tải payload/resolved.
