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

## Chưa quyết định

- Các Team có được dùng chung một danh tính nguồn không. Hiện cả công ty đang dùng chung nguồn EDU.
- Quota Meta tính theo từng app hay từng token: cần đo lại khi mỗi Team có nguồn riêng.
- Chuyển dữ liệu từ nguồn `legacy` hiện tại sang nguồn mới mà không mất lịch sử chi phí.
- Đổi hoặc thu hồi khóa API Webcake (ADR-0068 ghi là chưa làm).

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
- Chưa triển khai VPS.
- **Đợt 2:** mỗi Team một token riêng trong Reader; Leader hoặc CEO tự thêm và đổi nguồn của Team; tài khoản tự lấy theo quyền trên Meta; lỗi 403 của một tài khoản không chặn cả đợt.

## Kiểm chứng khi hiện thực

- **Quyền:** Leader Team mình được sửa; Leader Team khác bị chặn (403); nhân sự chỉ xem; CEO sửa mọi Team; nhân sự đã nghỉ hoặc đổi Team mất quyền ngay.
- **Token:** thêm token sai hoặc thiếu `ads_read` bị từ chối; đổi hoặc xóa một nguồn không ảnh hưởng nguồn khác; token không xuất hiện trong response, log hay Audit.
- **CPQC:** tài khoản dùng chung không bị cộng trùng; một tài khoản 403 không chặn cả đợt; chi phí cũ giữ nguyên sau khi xóa nguồn.
- **Webcake:** xóa API báo đúng số page; đổi tên có kiểm phiên bản.
