# Contract Phase 3

Tài liệu này chịu trách nhiệm chính cho data/API boundary của Phase 3. Policy nghiệp vụ nằm tại [Yêu cầu Phase 3](../product/phase-3-requirements.md); quyền nằm tại [ma trận Phase 3](phase-3-authorization-matrix.md).

## Module ownership

| Module | Sở hữu |
|---|---|
| `preferences_domain` | Notification preference của Employee |
| `recruitment_domain` | HiringRequest, JobOpening, Candidate, Application, pipeline transition và CV metadata |
| `documents_domain` | Document, audience, version và file metadata |
| `rewards_domain` | Recognition, StarLedgerEntry, RewardGift, RewardRedemption và TeamStarAllowance |

Employee, Team và employment status tiếp tục thuộc `people_domain`. Binary file nằm trong storage service; database chỉ giữ metadata/storage key nội bộ.

## API baseline

- Settings: `GET|PATCH /api/v1/settings/me/`.
- Recruitment: requests, applications, transition, attachments và convert-to-employee dưới `/api/v1/recruitment/`.
- Documents: list/create/retrieve/archive, version upload và protected download dưới `/api/v1/documents/`.
- Rewards: recognitions, star grants, balance/ledger cá nhân và leaderboard dưới `/api/v1/rewards/`.

## Contract Sao & Đổi thưởng theo ADR-0020

**Đã chốt.** Mọi endpoint dưới `/api/v1/rewards/` dùng account/employment gate và capability tại server.

| Endpoint | Dữ liệu và hành vi |
|---|---|
| `GET recognitions/?employee_uuid=<uuid>&month=YYYY-MM` | Lọc ghi nhận theo nhân sự/tháng; người khác phải nằm trong scope ghi nhận của actor; không sao chép Recognition sang Performance |
| `GET/POST gifts/`, `PATCH gifts/<uuid>/` | Catalog: `title`, `description`, `category`, `cost` sao dương, `stock` khả dụng không âm, `active`; chỉ company capability được ghi/đọc quà ngừng hoạt động |
| `GET/POST redemptions/` | GET phân trang `count/next/previous/results`, own hoặc company cho người xử lý; frontend đọc đủ các trang. POST gửi `gift_uuid`, UUID `request_key`, `expected_cost`; không nhận Employee/giá snapshot từ client |
| `POST redemptions/<uuid>/decision/` | `action`: approve/reject/cancel/fulfill; `note` bắt buộc khi hủy/từ chối; kiểm ownership và trạng thái |
| `GET/POST allowances/` | Hạn mức `team_uuid`, `month` ngày đầu tháng, `limit`; đọc Team lãnh đạo hoặc company; ghi chỉ company |
| `GET stars/me/` | `balance` khả dụng, `held` tổng chi phí pending/approved, ledger own |

RewardRedemption giữ Employee, Gift và snapshot `gift_title`/`cost`; catalog sửa không thay lịch sử. `request_key` retry cùng Employee/quà/chi phí trả lại yêu cầu cũ, dùng cho nội dung khác bị từ chối. Hold/refund có idempotency key riêng. Transaction khóa Employee, Gift, yêu cầu và hạn mức khi liên quan để ngăn chi vượt số dư/tồn/quota; hoàn tồn/ledger chỉ một lần. Approve/fulfill không tạo lần trừ mới. Leaderboard chỉ đọc `grant/adjustment`.

Migration bổ sung bảng/field, giữ ledger cũ và không seed catalog có hiệu lực hoặc giá tiền. API không trả ledger của người khác kể cả khi cho HR/CEO xử lý yêu cầu. Quyền chi tiết theo [ma trận Phase 3](phase-3-authorization-matrix.md).

Quyền ghi nhận độc lập với quyền chỉnh KPI: HR/CEO lấy danh sách nhân sự từ Rewards audience khi không có quyền quản lý KPI, kể cả Employee chưa có phiếu đánh giá. Staff chưa có phiếu vẫn xem ghi nhận own trong tháng. Không tạo phiếu KPI chỉ để đọc/ghi Recognition.

Mọi response lỗi dùng error envelope/correlation ID chung. API không trả password, candidate retention internals, storage path hoặc ledger người khác.

## Retention

- Candidate rejected: anonymize sau sáu tháng.
- Document/file soft-delete: purge sau 30 ngày.
- Star ledger: không tự hết hạn hoặc purge trong baseline.

## Tài liệu liên kết - 17/10/2026

Document bổ sung `external_url` (HTTPS, không credential trong URL), trả sau kiểm audience như file. Create nhận đúng một nguồn: link hoặc attachments. Link không tạo file/version giả, không nhận upload version; server không fetch URL. File cũ giữ nguyên contract.

## DocumentFolder — ADR-0045

- `GET/POST /api/v1/documents/folders/`; `GET/PATCH folders/<uuid>/`. List phân trang; tên max 120 ký tự, trim, duy nhất không phân biệt hoa/thường. POST `{name}`; PATCH `{name, expected_version}`. Response chỉ `{uuid, name, version, document_count}`; count bám `visible_documents` và `include_archived=true`.
- Document thêm `folder`, `folder_name`; list nhận `folder_uuid` và vẫn kiểm ACL gốc. Create nhận `folder_uuid` tùy chọn, kiểm folder nhìn thấy; client cũ dùng thư mục mặc định. Không có endpoint xóa folder.
- `DocumentFolder` UUID/version/timestamps, Document FK PROTECT. Migration chuyển mọi document hiện có vào **JD tuyển dụng**, không đổi nội dung. Đổi tên atomic/versioned/audited; duplicate 400, stale 409, thiếu quyền 403, ngoài scope 404.
- Version thêm `uploaded_by_name_snapshot`; user FK vẫn PROTECT nhưng cho null để bảo toàn lịch sử phục hồi của user đã xóa. API chỉ trả tên hiển thị, không lộ field nội bộ/storage path. Upload mới snapshot tên actor hợp lệ.
- Khôi phục local theo [ADR-0045](../decisions/0045-document-folders-and-recovery.md): giữ tài liệu/file/version, bàn giao owner đã xóa cho HR, audit nguồn/owner/audience cũ; không mở rộng audience và không ghi module khác. Không reverse migration sau phục hồi; rollback giữ schema.

## Tuyển dụng theo JD tài liệu

Options thêm positions gồm uuid/title/url qua ACL Documents, company/JD MRECOM/active. Create/PATCH nhận jd_document UUID nullable; trả jd_document và jd_url do server xác định. Submit/approve kiểm JD còn dùng được. Public DTO thêm jd_url khi nguồn còn company và không archived. Luồng tin cũ giữ nguyên. Không dùng URL tùy ý từ client.

## Link-only — ADR-0046

POST Document yêu cầu external_url HTTPS không credential; file attachments luôn bị từ chối, không tạo metadata/bytes. POST versions trả validation error sau kiểm quyền/scope. Các bảng DocumentVersion/DocumentFile giữ tương thích lịch sử; đợt local xóa đúng 12 bản file và media, không xóa schema/backup. Xem [ADR-0046](../decisions/0046-link-only-documents-and-leave-approver.md).


### Recruitment JD snapshot — 23/10/2026

Options.positions thêm content (plain text theo ACL Document). RecruitmentJDContent lưu Document, source_url, content và timestamp; không gọi Lark trong request. POST requests nhận submit=true để tạo/gửi atomic, justification optional. Server lấy description từ JD, không tin nội dung client khi chọn JD. Public giữ contract description và nullable deadline: tin JD approved có nội dung và deadline=null nhận hồ sơ đến khi đóng; legacy null không được mở. Không đổi tin đã duyệt khi bản sao nguồn thay đổi.

## Contract đổi thưởng gọn — ADR-0047

GET /api/v1/rewards/stars/history/?page= trả count/next/previous/results, 25 giao dịch/trang, thứ tự created_at/UUID giảm dần, luôn own bất kể query nhân sự. GET stars/me giữ tương thích. POST gifts và PATCH gifts/{uuid} cần manage_gift_catalog, PATCH giữ updated_at chống ghi đè. GET gifts chỉ catalog manager thấy cả quà ẩn. Các API cấp sao/hạn mức/đổi quà giữ quyền và transaction hiện tại. Chi tiết [ADR-0047](../decisions/0047-compact-rewards-and-company-ads-ranking.md).

## Bảng Test — ADR-0048

`GET /api/v1/rewards/test-leaderboard/?month=YYYY-MM` kiểm actor hợp lệ và `view_rewards`, trả `month`, `results`, `total_wins`, `pending_count`, `pending_reasons`, `configured`, `updated_at`. Row chỉ có Employee UUID/code/name, rank/win_count và Team UUID/name/win_count; không trả ID user Kanban hoặc body comment. Gộp Employee trước xếp giảm dần; đồng hạng dense, thứ tự phụ mã/UUID. GET không mutation dữ liệu.

MRERP gọi `GET /mrekanban/api/test-ranking/?month=YYYY-MM` qua origin HTTPS cấu hình cố định, không redirect; timeout 8 giây, giới hạn response 2 MB/10.000 thẻ, kiểm version/kỳ/định danh/status. Token JWT EdDSA có kid, iss/aud cố định, scope chỉ đọc, method/target bao gồm query và iat/exp tối đa 30 giây. Private key chỉ ở backend ERP; Kanban giữ public key. Session CEO không thay token tích hợp. Endpoint Kanban chỉ trả card/board/workspace ID, author ID khi duy nhất, trạng thái đối soát và thời điểm đọc; không trả nội dung hoặc tài nguyên. Replay trong cửa sổ 30 giây chỉ lặp một GET đã ký, không mutation hoặc đổi kỳ/scope.

Cấu hình nguồn explicit UUID column/board/workspace và kỳ tháng; không quét substring WIN. Config tác giả/workspace thuộc vận hành, ngoài Git và image; ghép bằng UUID Employee, không tự áp mã tài khoản tái sử dụng. Nguồn mất/archived hoặc config sai trả 503, không giả 0. Kỳ chưa cấu hình phân biệt với kỳ không có mã. Chưa tự khóa sổ hoặc sửa tranh chấp tác giả qua UI.

## Snapshot xếp hạng — ADR-0049 Accepted

`GET /api/v1/rewards/ranking-snapshot/?month=YYYY-MM&kind=ads|test&sort=profit|ratio` kiểm tra Employee/account hợp lệ và view_rewards mỗi lần, chỉ trả projection đã lưu cùng updated_at/revision/pending/stale. Không trả nguồn thô, cấu hình kết nối hoặc credential; không mở quyền CRM thông thường. Nguồn lỗi không xóa snapshot cũ. Schema/cơ chế nền tại [ADR-0049](../decisions/0049-ranking-publication-sync.md) đã được người dùng duyệt cho local ngày 23/10/2026.
