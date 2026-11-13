# Ma trận authorization Phase 3

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](hr-expansion-contract.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Mọi hàng bên dưới vẫn phải qua account/employment gate. Capability không thay thế scope, object rule hoặc field policy.

| Hành động | Staff | Leader | HR | CEO |
|---|---|---|---|---|
| Sửa preference của mình | Own | Own | Own | Own |
| Tạo Hiring Request | Không | Team lãnh đạo | Company | Company |
| Duyệt Hiring Request | Không | Không | Company | Company |
| Xem Candidate/Application | Không | Team lãnh đạo, full | Company, full | Company, full |
| Quản lý pipeline | Không | Team lãnh đạo | Company | Company |
| Convert Employee | Không | Không | Company | Company |
| Upload Document | Không | Team lãnh đạo | Company | Company |
| Đọc Document | Theo audience | Theo audience | Theo audience + HR confidential | Company |
| Gửi Recognition | Không | Team lãnh đạo | Company | Company |
| Cấp sao | Không | Team lãnh đạo, số dương trong hạn mức tháng | Company | Company |
| Điều chỉnh giảm sao | Không | Không | Company | Company |
| Quản lý quà/hạn mức Team | Không | Không | Company | Company |
| Xem quà hoạt động/gửi đổi quà | Own | Own | Own | Own |
| Xem yêu cầu đổi quà | Own | Own | Company | Company |
| Duyệt/từ chối/xác nhận trao | Không | Không | Company, không own | Company, không own |
| Hủy yêu cầu trước khi trao | Own | Own | Company | Company |
| Xem leaderboard | Company | Company | Company | Company |
| Xem Star ledger | Own | Own | Own | Own |

Field policy Candidate:

- Leader có capability manage_candidates nhận liên hệ và CV trong Team lãnh đạo theo ADR-0017; capability không mở company scope.
- HR/CEO nhận projection full theo capability.
- Staff không có Candidate endpoint.

**Trang tuyển dụng công khai theo ADR-0053:** nằm ngoài các hàng nội bộ yêu cầu account/employment ở bảng trên. Anonymous đọc được JD tĩnh chỉ khi API public MRERP xác nhận tin còn approved/published/open, Team hoạt động và JD company/chưa lưu trữ đúng nguồn đã gắn. Web server kiểm lại trước HTML/từng asset; không chuyển tiếp session quản trị hoặc mở quyền đọc Candidate, Documents hay CV. Tin/API không hợp lệ không được đọc snapshot chỉ nhờ biết URL. POST CV và ACL nội bộ giữ contract hiện hành.

**Preview JD tĩnh theo ADR-0054:** API metadata, trang preview và từng asset yêu cầu phiên người xem có account/employment hợp lệ, `create_hiring_request` và quyền Documents đối với JD company/chưa lưu trữ trong danh mục tuyển dụng. Có capability tuyển dụng nhưng không có quyền Documents vẫn bị chặn; thiếu scope trả 404, thiếu capability/account hợp lệ trả 403. Metadata chỉ có UUID/title/URL nguồn/static_ready. Không dùng public preview URL để bỏ qua ACL, không cấp quyền CV hoặc ghi Documents. Tin công khai vẫn theo API anonymous phía trên, template theo nguồn không làm tài liệu chưa được duyệt trở thành tin tuyển.

Object rules quan trọng:

- Không tự Recognition hoặc tự cấp sao.
- Chỉ application `hired` chưa convert mới chuyển thành Employee.
- Document archived không nhận version mới; download vẫn phải qua audience hiện tại và trạng thái chưa xóa.
- Hiring Request đã duyệt/từ chối không được duyệt lại.

**Bổ sung ADR-0020:** quản lý catalog, hạn mức và xử lý yêu cầu dùng capability `rewards_domain.grant_stars_company` hiện hành trong bundle HR/CEO; quyền xem/gửi own dùng `rewards_domain.view_rewards`. Không suy quyền từ tên vai trò ở frontend. Hủy/từ chối cần lý do; fulfilled/rejected/cancelled không mở lại. Số dư khả dụng và tồn không âm; Leader chưa có hạn mức tháng bị từ chối cấp sao. Ghi nhận theo Employee chỉ đọc own hoặc scope được ghi nhận; giữ field policy ledger own.

## Quyền thư mục — ADR-0045

`documents_domain.manage_all_documents` cho HR/CEO tạo/đổi tên thư mục; Staff/Leader không được ghi. Read luôn cần `view_documents` và account/employment hợp lệ. HR/CEO quản trị thấy danh sách thư mục; người khác chỉ thấy thư mục có tài liệu thuộc audience mình. Count, list/detail document, archive và download vẫn theo ACL từng tài liệu, không kế thừa quyền từ folder. Rename không làm đổi audience. Actor thiếu quyền/khóa/nghỉ việc bị chặn ở server.

## Tài liệu link-only — 23/10

Theo [ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md), capability upload_documents cho phép phát hành link trong audience cũ; không còn cho tải file hoặc thêm version file, kể cả HR/CEO. Quyền thư mục và đọc link giữ nguyên.

## Thay thế quyền catalog — ADR-0047

Theo [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md), manage_gift_catalog thuộc bundle HR; grant_stars_company không còn cho phép thêm/sửa/đóng-mở hoặc đọc quà ẩn. CEO/Leader/Staff không có catalog capability mặc định. Quyền duyệt/trao quà và hạn mức giữ nguyên. Own star history và context Ads yêu cầu view_rewards cùng account/employment hợp lệ; không dùng capability này để đọc đơn/PII CRM.
## Bổ sung bảng Test — ADR-0048

Nhân sự có account/employment hợp lệ và `rewards_domain.view_rewards` xem bảng Test toàn công ty; không cần grant CRM/Kanban. Không được xem nội dung thẻ/bình luận/tài nguyên qua API này. Endpoint Kanban dùng client ký riêng chỉ đọc và chỉ các nguồn đã cấu hình; session CEO/HR/Leader/Staff không cấp quyền gọi projection. Không mở thêm quyền CRUD Kanban hoặc quản lý quà. Liên kết nguồn/nhân sự là cấu hình vận hành, không cấp UI ghi mới trong đợt này.

Snapshot Ads/Test theo [ADR-0049](../decisions/0049-ranking-publication-sync.md) (Accepted, local) dùng cùng view_rewards và kiểm tra account/employment như projection trực tiếp. Không cần CRMAccessGrant để xem bảng công ty; không cấp quyền xem dữ liệu CRM khác. Endpoint snapshot chỉ GET, không cho người dùng sửa snapshot hoặc cursor.
