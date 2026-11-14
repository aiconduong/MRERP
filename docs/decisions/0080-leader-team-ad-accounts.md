# ADR-0080: Cấu hình kết nối theo Team: API Webcake và một nguồn CPQC

- Status: `Proposed`
- Date: `2026-11-14`
- Deciders: Người dùng chốt hướng ngày 14/11/2026. Chi tiết chờ duyệt mockup `tmp/team-source-panel/index.html`.
- Related source of truth: [contract Facebook campaigns](../architecture/facebook-campaigns-contract.md), [contract Reader](../architecture/facebook-reader-contract.md), [ADR-0068](0068-webcake-employee-connections.md)
- Related open decision: `Không có`
- Supersedes: [ADR-0038](0038-designated-leader-facebook-configuration.md) (một token, chỉ một Leader được chỉ định), nếu được duyệt
- Superseded by: `Không có`
- Status rationale: Đổi từ một token chung cả công ty sang mỗi Team một nguồn token, và mở quyền quản lý cho Leader. Cần người dùng duyệt trước khi code.

## Yêu cầu người dùng

Một màn **Cấu hình Team** gồm hai phần:

1. **Doanh số:** thêm, sửa, xóa API Webcake/Ladipage đang đổ đơn về CRM cho Team.
2. **CPQC:** thêm, đổi, xóa token Ads Manager. Không tự đặt quyền riêng trong CRM: token được cấp tài khoản quảng cáo nào trên Ads Manager thì CRM thấy và tính CPQC đúng các tài khoản đó.

Phân quyền: Leader xem và sửa Team của mình; CEO xem và sửa mọi Team; nhân sự chỉ xem.

## Hiện trạng (khảo sát code 14/11)

- **API Webcake:** đã có endpoint tạo (API chung của Team), đổi tên, xóa mềm và lấy cấu hình, cho CEO và Leader. Đã có màn `WebcakeWorkspace`. Chưa có thao tác đổi hay thu hồi khóa.
- **Token:** Reader chỉ giữ một token `legacy` cho cả công ty. Chỉ một Leader được chỉ định (file trên server) được đổi. Màn đổi token chỉ hiện với role `ads`, nên thực tế không ai mở được.
- **Tài khoản quảng cáo:** chỉ CEO gán được, qua API, và mỗi lần phải gửi lại toàn bộ danh sách. Lỗi 403 của một tài khoản chặn cả đợt thu thập.
- **Model:** `CampaignConnection` có `source_id` (mặc định `legacy`) nhưng `team_uuid` là unique, nên mỗi Team hiện chỉ có một nguồn.

## Đề xuất

1. **Mỗi Team một nguồn CPQC** (người dùng chốt ngày 14/11/2026)
   - Nguồn là danh tính đưa token cho CRM: một tài khoản Facebook hoặc một System User trong Business Manager, đã được Leader cấp quyền trên các tài khoản quảng cáo của Team.
   - Muốn thêm tài khoản quảng cáo thì cấp thêm cho chính danh tính đó trên Meta, không cần thêm token.
   - Reader giữ mỗi Team một token. Mỗi nguồn có `source_id`, revision và danh tính Meta riêng.
   - Token chỉ nằm trong Reader. CRM không lưu token và không trả token về.
   - Màn hình hiện: tài khoản nguồn (tên, ID, loại danh tính), Business Manager (tên, ID), Developer App (tên, App ID), dòng token che (bấm Hiện chỉ lộ 4 ký tự đầu và 4 ký tự cuối), ngày hết hạn, quyền, và bảng tài khoản quảng cáo kèm ID `act_…`, quyền và trạng thái tính CPQC.
2. **Tài khoản theo quyền trên Ads Manager**
   - Danh sách tài khoản của một nguồn là kết quả `me/adaccounts` của token đó, được làm mới ở mỗi lượt thu thập. Không có thao tác gán tay.
   - Một tài khoản đọc được qua nhiều Team thì gắn nhãn "dùng chung". Chi phí chỉ tính cho Team của nhân sự được nhận diện qua mã đầu tên campaign, để không cộng trùng.
3. **Thao tác nguồn**
   - **Thêm nguồn** (Team chưa có nguồn): kiểm tra `ads_read` và đọc danh sách tài khoản rồi mới lưu.
   - **Đổi token**: chỉ thay token của Team đó, nguồn của các Team khác không bị ảnh hưởng. Chi phí đã công bố giữ nguyên.
   - Mọi thao tác ghi Audit.
4. **API Webcake**
   - Giao diện thêm, sửa tên, xóa API và lấy cấu hình dùng endpoint hiện có.
   - Khi xóa, báo trước số page sẽ ngừng tính doanh số.
5. **Lỗi quyền theo từng tài khoản**
   - Meta trả 403 cho một tài khoản thì chỉ tài khoản đó báo "thiếu quyền", phần còn lại vẫn công bố.
   - Lỗi token (190/401) chỉ dừng nguồn của token đó.
6. **Quyền:** Leader làm được trên Team trong `write_teams`, CEO làm được trên mọi Team, các vai trò khác chỉ xem. Server kiểm quyền, không dựa vào giao diện.

## Người dùng chốt cho đợt 2 (14/11/2026)

- **Quyền đổi token:** Leader của Team đó và CEO. Bỏ cơ chế chỉ định riêng một Leader của ADR-0038.
- **Chuyển đổi:** các Team đang chạy giữ nguồn chung `legacy`, không mất lịch sử chi phí. Team nào muốn tách thì Leader thêm token riêng sau.
- **Tài khoản quảng cáo:** làm theo hai bước. Bước 2a: tự lấy theo quyền của token. Bước 2b: Leader bật hoặc tắt từng tài khoản khi tính CPQC.
- ADR này vẫn `Proposed`; người dùng xem kế hoạch dưới đây rồi mới duyệt code.

## Chưa quyết định

- Quota Meta tính theo từng app hay từng token: cần đo lại khi có từ hai nguồn trở lên. Đợt 2 giữ một bộ điều tốc chung cho mọi nguồn để không vượt quota.
- Đổi hoặc thu hồi khóa API Webcake (ADR-0068 ghi là chưa làm).

## Kế hoạch đợt 2 (chờ duyệt)

**2a — Nhiều nguồn, Leader tự đổi token, tài khoản tự lấy**

1. **Reader** (vẫn là nơi duy nhất giữ token)
   - Giữ file token `legacy` hiện tại như cũ. Mỗi nguồn mới là một file riêng `sources/<source_id>`, quyền 0600, nằm trong cùng thư mục secret.
   - `source_id` của nguồn mới là `team-` cộng 12 ký tự hex ngẫu nhiên, do Reader kiểm định dạng. Revision tính riêng cho từng nguồn.
   - Mọi operation đọc (cost-run, cost-group, source-info, insights…) nhận thêm `source`. Thiếu `source` thì hiểu là `legacy`, để worker cũ vẫn chạy trong lúc chuyển.
   - Listener cấu hình 8444: challenge và rotate gắn thêm `source`. Có thêm thao tác tạo nguồn mới. Kiểm `ads_read` và đọc `me/adaccounts` xong mới ghi file. Lỗi thì giữ token cũ.
   - Một bộ điều tốc chung cho mọi nguồn, giữ ngân sách request của ADR-0078.
2. **CRM backend**
   - Quyền: thay `designated()` bằng kiểm Leader quản lý Team đó (`write_teams`) hoặc CEO, kèm phiên ERP và trạng thái làm việc hợp lệ. Server tự kiểm, không dựa vào giao diện.
   - **Thêm nguồn riêng** cho Team đang dùng `legacy`: tạo nguồn mới trong Reader rồi chuyển `source_id` của `CampaignConnection` sang nguồn đó. Các Team khác vẫn ở `legacy`. Chi phí đã công bố giữ nguyên.
   - **Đổi token:** chỉ đổi file token của nguồn Team đó. Nếu nguồn là `legacy` (dùng chung) thì báo rõ "ảnh hưởng N Team" trước khi lưu.
   - `adopt_revision` chạy theo từng nguồn, không quét mọi `legacy`.
   - Thu CPQC: gom job theo nguồn; mỗi nguồn một `cost-run` riêng.
   - **Tài khoản tự lấy:** đầu mỗi lượt thu và khi bấm Kiểm tra lại, đối chiếu `me/adaccounts` của nguồn với `CampaignAccount`. Tài khoản mới được thêm; tài khoản mất quyền chuyển `available=False`. Không xóa dòng nào để giữ lịch sử.
   - Mọi thao tác ghi Audit, không chứa token.
   - Không cần migration DB: `source_id` và `source_revision` đã có sẵn.
3. **Lỗi 403 theo từng tài khoản:** một tài khoản thiếu quyền thì chỉ tài khoản đó báo lỗi, phần còn lại vẫn công bố. Hiện một tài khoản `available=False` làm dừng cả đợt; đợt 2 bỏ ràng buộc này. Lỗi token 190/401 chỉ dừng nguồn của token đó.
4. **Giao diện** (phần CPQC · Nguồn):
   - Leader Team đó và CEO thấy nút Đổi token. Team chưa có nguồn riêng thấy thêm nút "Dùng token riêng cho Team".
   - Hiện "Nguồn chung · N Team" khi Team dùng `legacy`.
5. **Kiểm chứng:** các mục ở phần "Kiểm chứng khi hiện thực" bên dưới, thêm: worker cũ gọi không có `source` vẫn chạy; đổi token nguồn A không làm đổi revision nguồn B; Leader Team khác gọi API trực tiếp bị 403.
6. **Triển khai:** Reader → crm-backend → frontend, theo cách vá lên bản đang chạy như đợt 1. Reader mới vẫn chạy được với CRM cũ, nên có thể rollback từng phần.

## Hiện thực đợt 2a (14/11/2026)

Người dùng duyệt kế hoạch 2a ngày 14/11/2026 ("Duyệt, code 2a").

- **Reader:** đường dẫn `/v1/<source>/…`; mỗi nguồn Team một file token; listener 8444 nhận `source`; `cost-group` cô lập 403 theo tài khoản; `cost-run` trả `listing`; `source-info` thêm `timezone_name`. Chi tiết ở [contract Reader](../architecture/facebook-reader-contract.md).
- **CRM:**
  - Quyền và luồng chuyển hoặc đổi token theo bảng ở [contract campaigns](../architecture/facebook-campaigns-contract.md).
  - Mọi lần đọc CPQC dùng nguồn của Team.
  - Tài khoản tự lấy theo quyền token (module `source_accounts`).
  - Mã lỗi mới `account_permission` cho tài khoản bị từ chối.
- **Khác với kế hoạch:**
  - Token chung `legacy` vẫn chỉ CEO hoặc Leader được chỉ định đổi được, vì đổi token này ảnh hưởng mọi Team. Leader khác chuyển Team sang token riêng.
  - Tài khoản mất quyền chỉ được đánh dấu khi Kiểm tra lại hoặc khi lưu token. Mỗi lượt thu chỉ thêm tài khoản mới. Tài khoản mất quyền giữa hai lần kiểm tra được cô lập theo lỗi 403, không chặn lượt.
- **Lưu ý vận hành:**
  - Team vừa có nguồn mới cần bật lịch CPQC ở màn lịch hiện có (CEO hoặc Leader).
  - Nếu CEO gán lại tài khoản bằng màn cấp nguồn cũ, Team quay về `legacy`; file token riêng vẫn nằm trong Reader cho tới khi được xóa thủ công.
- **Test:**
  - Reader: 85/85, gồm mTLS và 12 test nhiều nguồn.
  - CRM `crm_domain`: 957 test. Có 15 test mới về nguồn Team và 2 test mới về 403. Còn 5 lỗi có sẵn từ trước (3 do SQLite, `test_matching_report…`, `test_unassigned_money…`).
  - E2E: `connection-settings` 4/4, `team-selection` 4/4, `webcake-management` 2/2, `webcake-history` 1/1. `facebook-configuration` và `facebook-source` lỗi 6 test y như trên code trước thay đổi.
  - Build production đạt.

- **Triển khai VPS ngày 14/11/2026:** `team-sources-r13-20261114` (Reader), `facebook-team-sources-20261114` (worker), `team-sources-20261114` (CRM API và frontend). Frontend dựa trên `review-bar-20261114` và phục vụ bundle `index-team-sources-cb93ac38d176.js`. Gói gồm cập nhật cache Tổng hợp sản phẩm.
- Gate phát hành chạy 299 test, 297 đạt và 2 bỏ qua, cùng một E2E với API giả lập trên đúng bundle. Backup CRM đã được kiểm tra bằng `pg_restore --list`. Sau chuyển đổi, image Reader cần đặt quyền `0644` cho mã Python để UID vận hành đọc được. Bản sửa đã chạy và đạt kiểm tra mTLS, quyền đọc, revision nguồn, worker ping và API `healthz`. ID của các container được bảo vệ khớp trước và sau.
- Artifact và script rollback nằm ở `/home/admin/mrerp-vps-test/team-sources-20261114/`. Lịch CPQC đang bật, lượt kế tiếp tại mốc hậu kiểm là 17:00 giờ Việt Nam. Số request và kết quả thực tế của lượt đó chưa được đo trong đợt triển khai.

**2b — Leader bật hoặc tắt tài khoản**

- Thêm cờ bật/tắt cho từng tài khoản trong `CampaignAccount` (cần migration nhỏ).
- Chỉ Leader Team đó và CEO được đổi cờ; tài khoản tắt không được thu chi phí mới, chi phí cũ giữ nguyên.
- Làm sau khi 2a chạy ổn trên VPS.

## Hiện thực đợt 1 (local, 14/11/2026)

Đợt này chưa đổi kiến trúc token.

- **Màn "Cấu hình kết nối"** (đổi tên từ "Kết nối Webcake", vẫn ở đường dẫn `/crm/webcake`):
  - Danh sách Team có thêm cột Nguồn CPQC.
  - Chi tiết Team có hai phần. **Doanh số · API Webcake** hiện dạng cây API → nhân sự → page, có thể mở hoặc gập, kèm Lấy cấu hình, Sửa, Thêm API, Gắn page mới, Phân bổ. **CPQC · Nguồn** gồm tài khoản nguồn, Business Manager, Developer App, dòng token che (bấm Hiện chỉ lộ mã nhận diện revision), quyền, bảng tài khoản quảng cáo kèm ID, quyền token và trạng thái tính CPQC, nút Kiểm tra lại và Đổi token.
- **Lỗi nút Đổi token đã được sửa:** ô nhập token nằm trong phần Nguồn và tự hiện với người được chỉ định (server vẫn kiểm theo ADR-0038), không còn phụ thuộc role `ads`.
- **Backend:**
  - Reader thêm `source-info`.
  - CRM thêm `campaigns/source/`.
  - `webcake/manage/pages/` nhận thêm `page_size` (tối đa 500) để màn dạng cây đọc đủ page của Team trong một lần.
- **Test:**
  - Reader 71/71, gồm mTLS.
  - CRM `test_campaign_source` 12/12. Toàn bộ `crm_domain`: 940 test, 5 lỗi có sẵn hoặc do phiên khác: 3 do SQLite, `test_matching_report_uses_certificate...`, và `test_unassigned_money_is_retained...` chờ 100% nhưng nhận 90% sau đợt hiển thị 90% doanh số của phiên khác.
  - E2E: `connection-settings` 3/3, `webcake-management` 2/2, `webcake-history` 1/1, `team-selection` 4/4. Build production đạt.
- **Triển khai VPS 14/11/2026:** Reader `mrerp-facebook-reader:connection-r12-20261114`, crm-backend `mrecrm-vps:connection-20261114`, frontend `mrerp-frontend:connection-20261114` (bundle `index-connection-e9e00b14e284.js`, CSS `connection-7de1ac13b4c6.css`). Mọi thay đổi được vá lên đúng các file đang chạy. Test trong image: Reader 64/64; backend `test_campaign_source`, `test_webcake_manage`, `test_campaigns` đạt. Đã backup CRM trước khi chuyển đổi. Hậu kiểm: hash file khớp, healthz 200, worker ping, các container khác không đổi. Rollback: `rollback.sh` trong thư mục `connection-settings-20261114` trên VPS.
- **Đợt 2:** mỗi Team một token riêng trong Reader; Leader hoặc CEO tự thêm và đổi nguồn của Team; tài khoản tự lấy theo quyền trên Meta; lỗi 403 của một tài khoản không chặn cả đợt.

## Kiểm chứng khi hiện thực

- **Quyền:** Leader Team mình được sửa; Leader Team khác bị chặn (403); nhân sự chỉ xem; CEO sửa mọi Team; nhân sự đã nghỉ hoặc đổi Team mất quyền ngay.
- **Token:** thêm token sai hoặc thiếu `ads_read` bị từ chối; đổi hoặc xóa một nguồn không ảnh hưởng nguồn khác; token không xuất hiện trong response, log hay Audit.
- **CPQC:** tài khoản dùng chung không bị cộng trùng; một tài khoản 403 không chặn cả đợt; chi phí cũ giữ nguyên sau khi xóa nguồn.
- **Webcake:** xóa API báo đúng số page; đổi tên có kiểm phiên bản.
