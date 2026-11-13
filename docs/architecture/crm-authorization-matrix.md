# Ma trận quyền MRECRM local

**Đã chốt** theo [ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md). [Contract](crm-contract.md) chịu trách nhiệm API/phiên. Đây là grant riêng, không suy từ quyền HR hoặc giao diện.

| Thao tác | CEO | Leader | Kế toán | Ads | Chưa có grant |
|---|---|---|---|---|---|
| List/detail/export đơn và chi phí | Công ty | Team đang lãnh đạo | Công ty | Được giao + Team hiện tại | Từ chối |
| Liên hệ khách | Công ty | Team đang lãnh đạo | Công ty | Loại khỏi payload/export/history | Từ chối |
| Template/preview/commit đơn và chi phí | Công ty | Team đang lãnh đạo | Công ty | Từ chối | Từ chối |
| Lịch sử nhập/file nguồn | Công ty | Tự nhập + toàn bộ file còn trong scope | Công ty | Từ chối | Từ chối |
| List/detail/export COD | Công ty | Đã xác nhận cho đơn trong Team | Công ty | Từ chối | Từ chối |
| Import/xác nhận/chỉnh COD | Có | Không | Có | Không | Không |
| Báo cáo | Công ty | Team | Công ty | Phần được giao | Từ chối |
| Cấp/thu hồi grant CRM | CEO còn capability quản trị ERP | Không | Không | Không | CEO ERP có capability quản trị được bootstrap/cấp |

Đơn chưa giao nhân sự vẫn thuộc Team; Ads không thấy. Chi phí chung không gán nhân sự không xuất hiện trong báo cáo Ads. Grant CEO chỉ hợp lệ với rank CEO và capability quản trị hiện hành. Người dùng không tự sửa grant của mình. Grant có version, thay đổi được audit trong ERP.

Mỗi request xác minh lại phiên, account/employment và scope ở MRERP. Nhân sự nghỉ việc/tài khoản khóa, grant bị thu hồi hoặc context không xác minh được đều bị chặn. Đổi Team không sửa Team snapshot của dữ liệu; quyền đọc dùng Team hiện tại. Danh mục tham chiếu không xuất hồ sơ HR, số giấy tờ hoặc địa chỉ cá nhân.

## Mở rộng tổng hợp Team — ADR-0031

**Đã chốt** qua [ADR-0031](../decisions/0031-crm-sales-performance.md).

| Thao tác | CEO | Leader | Kế toán | Ads |
|---|---|---|---|---|
| Hiệu suất/xếp hạng + số tự tính tổng hợp | Chọn từng Team | Team lãnh đạo | Chọn từng Team | Team hiện tại |
| Template/preview/xác nhận tổng kết | Company | Team lãnh đạo | Không | Không |
| Tạo/sửa mục tiêu hiện tại/tương lai | Company | Team lãnh đạo | Không | Không |
| Đổi mục tiêu tháng kết thúc | Có, lý do | Không | Không | Không |
| Lịch sử hiệu suất | Company | Team lãnh đạo | Company | Team, chỉ field tổng kết/mục tiêu |

Sửa mục tiêu cần lý do, kể cả import. Ads không dùng quyền tổng hợp để đọc/export order/cost ngoài own, tải nguồn, xem PII hoặc COD chi tiết. Quyền ADR-0029 giữ nguyên.

## Facebook nguồn

Đã chốt ADR-0032: chỉ CEO có CRM grant được status, refresh tài khoản, tạo/lấy snapshot và đọc rows. Leader, Kế toán, Ads, HR/Staff bị chặn; không mở quyền nguồn qua UUID. Account/employment không hợp lệ và thu hồi CRM grant bị chặn qua bridge hiện hành. POST kiểm CSRF. Không tạo quyền Meta mới.


### Bổ sung được duyệt 12/10/2026 — nhập token trong app

Yêu cầu trực tiếp mới cho phép CEO có CRM grant dán Access Token hiển thị rõ vào tab nguồn Facebook, thay bước bắt buộc dùng launcher. Nút Hướng dẫn mở các bước và hyperlink Meta. `POST /api/v1/crm/facebook/token/` kiểm phiên/quyền/CSRF, ghi atomic secret local; không trả token, không lưu DB/log/queue/browser storage. Ô nhập được xóa sau khi lưu thành công; server không có API đọc lại token. Backend mount secret có quyền ghi, worker chỉ đọc. Công cụ local cũ vẫn dùng được. Kiểm thử role/CSRF, token sai, lỗi ghi không lộ secret, nhập/lưu/reload và mobile. Đây là thay thế giới hạn chỉ nhập token bằng công cụ local của ADR-0032, chưa áp dụng production.


## Nhập số liệu Sheet — 13/10/2026

**Đã chốt.** Theo ADR-0033: CEO/Kế toán có grant được preview/commit/list/detail nguồn sheet_metrics. Leader/Ads chỉ đọc báo cáo Sheet tổng hợp theo scope Team hiện hành. Không mở nguồn/import UUID hoặc liên hệ khách. Session, employment, grant và CSRF giữ kiểm tra server.


## Nhập Sheet theo nhân sự — 13/10/2026

**Đã chốt:** bổ sung chọn Employee ERP, nguồn orders/costs độc lập và file XLSX/CSV/TSV theo cập nhật ADR-0033. Giữ quyền CEO/Kế toán nhập, Leader/Ads đọc tổng hợp Team. Backend kiểm Employee thuộc Team; thay thế chỉ người/nguồn/kỳ được xác nhận. Chờ nghiệm thu local.


## Campaign Facebook theo Team — 14/10/2026

Theo kế hoạch người dùng đã duyệt và ADR-0034, nguồn campaign mới tách khỏi nguồn CEO, Sheet và AdCost. Leader xem Team, Ads chỉ own, CEO xem cả chưa nhận diện; Kế toán không có quyền API mới. Kết nối riêng theo Team, token chỉ ads_read/public_profile; reset có revision và công bố sau kiểm lại quyền ERP. Chi tiết quyền, yêu cầu, contract và acceptance tại [Campaign Facebook](../architecture/facebook-campaigns-contract.md). Chỉ local; nghiệm thu Meta thật được ghi nhận riêng, không suy từ QA giả.


## Thay thế quản lý token — ADR-0035, 14/10/2026

Token cũ được giữ độc quyền tại dịch vụ đọc Facebook; CRM không nhận/giữ token hoặc gọi Meta trực tiếp. CEO cấp tài khoản cho Team, Leader chọn nguồn đã cấp, Ads giữ own scope. Chốt ads_read-only cũ được thay bằng ranh giới API chỉ đọc của reader; token tại Meta không bị giảm quyền. Không fallback khi reader lỗi. Contract và tiêu chí bảo vệ hiện hành: [Facebook reader local](facebook-reader-contract.md). Các đoạn mô tả nhập token trong app ở trên là hành vi trước ADR-0035.

## ADR-0036 CPQC

CEO quản lý preview/commit policy và xem lịch sử theo scope. Aggregate facebook_sheet theo báo cáo Sheet; trace CEO/Leader Team/Ads own, accountant không raw. Thiếu grant/employment/scope và CSRF bị chặn qua bridge. Không tự cấp thêm quyền Meta.

## Đợt Insights backend

Theo [ADR-0037](../decisions/0037-insights-only-backend-collection.md), CEO/Leader/Ads tạo trong account scope hiện hành. Bổ sung được duyệt 26/10/2026: CEO xem, tạm dừng và tiếp tục đợt toàn công ty; Leader thực hiện trong Team mình, kể cả đợt do người khác tạo. Ads chỉ xem/điều khiển đợt của mình. Kết thúc và công bố vẫn chỉ người tạo. Accountant không được dùng API collection. Mọi POST kiểm CSRF qua ERP. Worker chỉ thu thập raw trong phạm vi đã cấp ở lúc bắt đầu và kiểm lại connection revision/available; không có quyền giả phiên ERP. Mỗi API kiểm employment/grant/Team/account scope hiện hành; không trả actor UUID, payload hay secret. Không thêm service authentication hoặc quyền Meta.

## Cấu hình nguồn — ADR-0038

Chỉ Employee UUID trong designation local, đang là Leader quản lý Team chỉ định, có phiên/employment/CRM grant hợp lệ được lấy challenge, lưu envelope và reconcile. CEO, Leader khác, Ads, Kế toán bị chặn POST. GET chỉ trả can_configure theo Team trong scope. CSRF qua ERP bridge. Token plaintext không được nhận; backend chỉ có chứng thư cấu hình, worker không có.

### Cost ledger Facebook (16/10/2026)

GET campaigns/cost-details/ dùng CampaignView: CEO chọn Team và chế độ chưa nhận diện riêng; Leader chỉ Team được quản lý và employee references trong scope; Ads chỉ Employee UUID của phiên. Lọc trước tổng/count/options/pagination và drill-down row hash. Biết UUID tài khoản hoặc khóa dòng không tăng quyền. Token/configuration quyền designated UUID không thay đổi. Nguồn raw giữ tiền tệ; chỉ trace hợp lệ mới có CPQC.

## Xếp hạng công ty trong MRERP — ADR-0047

Mọi Employee hợp lệ có view_rewards được đọc projection Ads công ty ở endpoint rewards-leaderboard, không cần CRMAccessGrant. Đây là scope đọc riêng, không thay quyền report/order/cost/export/trace/import CRM hiện hành. Context rewards_reader không được bridge CRM thông thường chấp nhận; không giả CEO. Server chỉ trả các field tổng hợp allowlist. Xem [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md).

## Phạm vi Team đã xác nhận — 23/10/2026

Người dùng duyệt cấp CRMAccessGrant CEO toàn công ty và Leader theo TeamLeadership đang hiệu lực. Team lấy từ MRERP, không hard-code EDU hoặc mở scope công ty cho Leader. Cấp quyền không tạo nguồn Facebook, không sao chép Sheet/quy tắc CPQC sang Team khác. Kênh service đọc bảng hạng trong [ADR-0049](../decisions/0049-ranking-publication-sync.md) đã được duyệt cho local; không thay quyền phiên CRM.
# Lịch tự động — bổ sung 26/10/2026

Theo [ADR-0055](../decisions/0055-configurable-crm-daily-collection.md), CEO GET/POST schedule mọi Team được cấp; Leader Team mình; Ads/Accountant bị từ chối. Lưu bật lịch kiểm account scope và context mới từ ERP. Worker dùng khóa Ed25519 riêng để xin context cho người cấu hình, kiểm lại quyền và employment trước tạo/công bố. Đây là quyền chạy nền có phạm vi riêng, không mở quyền publish thủ công đợt người khác. API ERP chỉ trả tham chiếu của Team yêu cầu, không trả secret/PII HR. Cookie không thay thế được chữ ký dịch vụ.



Bổ sung theo [ADR-0057](../decisions/0057-combo-order-sales.md): xác nhận/sửa giá combo sử dụng quyền nhập đơn hiện tại. CEO/Kế toán theo scope, Leader trong Team; Ads không được sửa qua UI hoặc API. Preview kiểm quyền sở hữu/phạm vi batch; đơn và hàng chờ kiểm scope source, version và lý do. API phải kiểm account/employment qua identity hiện hành.

ADR-0059 giữ CEO/Leader được cấu hình lịch theo scope hiện tại; Ads/Kế toán không sửa lịch. Freshness chỉ đọc theo scope báo cáo/account, không cấp thêm quyền CRM hoặc trả trường khách hàng. Background luôn kiểm context trước tạo/công bố.

Lịch selective và API schedule/run, check thuộc quyền cấu hình lịch CEO/Leader hiện hành, kiểm lại scope server và automation context. Ads/Kế toán không gọi các API này. Publish thủ công của selective bị chặn để không bỏ đối chiếu; không mở quyền CRM từ bảng xếp hạng. Xem [ADR-0061](../decisions/0061-selective-cpqc-five-slots.md).

## Blacklist và đơn Webcake — ADR-0066

| Thao tác | CEO | Kế toán | Leader | Ads/Staff |
|---|---|---|---|---|
| Tìm/preview/thêm/nhập/bỏ chặn SĐT | Công ty | Công ty | Từ chối | Từ chối |
| Xem/xử lý đơn Webcake chờ | Công ty | Công ty | Team hiện tại | Từ chối |
| Giữ riêng đơn bị blacklist hiệu lực | Từ chối | Từ chối | Từ chối | Từ chối |

Theo [ADR-0066](../decisions/0066-webcake-file-blacklist.md); API server kiểm lại phiên/quyền/version. Xung đột ngoài Team không trả thông tin khách của Team khác. Worker dùng actor mapping đã được xác minh, không dùng quyền của trình duyệt làm bằng chứng.

## Lấy lại CPQC người/ngày (ADR-0067)

CEO và Leader được GET/POST cpqc/refresh/ trong Team và danh sách nhân sự hiện hành. Ads, Kế toán, Staff không có quyền khởi tạo thao tác này. Worker dùng bridge hiện có để kiểm lại quyền trước đọc nguồn và công bố. Không nới quyền xem campaign hoặc trường dữ liệu; response tiến độ không trả payload/token. UI can_refresh không thay kiểm tra server.


## Kết nối Webcake theo nhân sự (ADR-0068)

| Thao tác | CEO/Kế toán | Leader | Ads | Staff |
| --- | --- | --- | --- | --- |
| GET webcake/connections (không secret/PII) | Phạm vi CRM hiện có | Team được cấp | Chính mình và Team hiện tại | Không |
| Tự nhận page từ webhook | Qua khóa kết nối server | Qua khóa kết nối server | Qua khóa kết nối server | Không dùng session để gửi webhook |
| Đổi chủ page qua payload | Không | Không | Không | Không |

Đầu nhận xác thực khóa; worker kiểm quyền ERP/nhân sự trước ghi nhận. API trạng thái dùng session bridge hiện hành, không công khai qua tunnel. Xung đột page chỉ trả mã lý do, không trả chủ/khách ngoài phạm vi. Provision/import kết nối là vận hành local được duyệt, không có API quản trị khóa công khai.


## Cấp cấu hình Webcake — 06/11/2026

CEO: cấp/đọc kết nối trong scope công ty; Leader: Team đang lãnh đạo; Ads: chỉ đọc kết nối đã cấp của mình; Kế toán và vai trò khác: không cấp/đọc khóa. API xác minh phiên, employment và Team; mục tiêu cần identity đang hoạt động. Đổi Team/tắt kết nối giữ chờ quản trị, không tự chuyển lịch sử. Quyền mapping/blacklist hiện có không đồng nghĩa quyền đọc credential. GET không có secret; POST cấu hình có CSRF, audit và no-store.


## Khóa Ads chung — thử local 06/11/2026

Khóa thử riêng chỉ gửi được hai page giả của LINHTX/DIEPEDU, không có quyền đọc CRM hay quản trị. Member phải khớp connection ID + Employee UUID + organization + Team, connection enabled; worker kiểm lại employment/eligibility từ ERP. Giá trị Ads trong payload là khai báo attribution, không phải credential. Không thay quyền session của CEO/Leader/Ads và không mở rộng khóa cá nhân. Production từ chối khóa thử.

## Quyền CRM được duyệt 09/11/2026

Local bật chế độ đọc Team trong compose.crm.yaml sau xác nhận người dùng: nhân sự đọc Team hiện tại, CEO đọc tất cả Team hoạt động. Liên kết TeamLeadership cũ không mở thêm scope cho người không còn cấp bậc Leader. Context tiếp tục phân biệt read/write; URL Team/Employee chỉ thu hẹp scope, không cấp quyền. Bộ test adversarial kiểm danh sách, UUID chi tiết, tổng và xuất Excel khi giả Team, Employee hoặc header CEO. Không sửa Team lịch sử trên đơn.

**Đã chốt** [ADR-0069](../decisions/0069-native-identity-vps-crm-access.md) thay baseline bắt buộc grant để vào CRM. Mọi account/employment hợp lệ được đọc Team hiện tại, Leader thêm Team quản lý; Backoffice cấu hình Team UUID và CEO đọc công ty. Đọc gồm đơn và liên hệ khách; chưa có Team không có dữ liệu. Context bổ sung team_read_access/can_read_contacts/write_teams; role viewer không có quyền ghi. Vai trò grant cũ chỉ giữ thao tác tương ứng, không nâng thành CEO khi đọc rộng. Secret/nhập file/COD quản trị vẫn theo quyền cũ. Cờ MRERP_CRM_TEAM_READ_ACCESS chỉ bật khi hai sản phẩm đã kiểm thử đồng bộ.
