# Yêu cầu chính thức (Approval) — contract dữ liệu, API và quyền

Nguồn quyết định: [ADR-0093](../decisions/0093-official-request-approval.md). Yêu cầu nghiệp vụ: [approval-requirements.md](../product/approval-requirements.md).

## 1. Sở hữu dữ liệu

MRERP Core (`approval_domain`) sở hữu các bảng sau:
- `OfficialRequest`: yêu cầu;
- `RequestDecision`: nhật ký quyết định, không sửa được;
- `RequestFile`: metadata tệp; tệp nằm trong volume media `approvals/`;
- `ApprovalPosition`: vị trí phê duyệt gắn với Employee;
- `CeoDelegation`: uỷ quyền CEO theo ngày;
- `ResourceType`: danh mục loại tài nguyên phía ERP.

Product khác không đọc các bảng này. Nếu CRM cần biết một yêu cầu đã duyệt, CRM tham chiếu mã `YC-xxxx` qua API sau khi có contract riêng.

"Vị trí phê duyệt" là khái niệm của Approval. Nó không phải role "Kế toán" của CRM (`CRMAccessGrant.role`), cũng không phải chức danh trong hồ sơ.

## 2. API (`/api/v1/approvals/`, session auth, CSRF)

| Endpoint | Ghi chú |
|---|---|
| `GET form-options/` | Loại tài nguyên đang bật, đường duyệt dự kiến của người gọi, vị trí còn thiếu, các cờ quyền, số việc cần xử lý |
| `GET requests/?scope=todo\|mine\|all` | Danh sách phân trang. `todo` gồm việc người gọi duyệt được ngay và yêu cầu của người gọi đang bị từ chối |
| `POST requests/` (multipart) | Tạo yêu cầu, trường `files` là các tệp |
| `GET requests/{uuid}/` | Chi tiết: tệp, nhật ký, người đang giữ, các cờ `can_decide`/`can_resubmit`/`can_cancel`, `my_decision`, hạn và lần nhắc tới |
| `POST requests/{uuid}/decide/` | `{decision: approve\|reject, note, expected_version}` |
| `POST requests/{uuid}/resubmit/` (multipart) | `{note, files?, expected_version}` |
| `POST requests/{uuid}/cancel/` | `{expected_version}` |
| `GET files/{uuid}/download/` | Tải tệp: attachment, `nosniff`, `no-store` |
| `GET files/{uuid}/preview/` | Chỉ ảnh, hiển thị inline, `no-store` |
| `GET archive/?year&month&day&kind&status&q` | `summary` (theo loại, nhóm, tài nguyên), `calendar`, `results` (tối đa 500) |
| `GET archive/zip/?…` | Zip dựng ở máy chủ, tối đa 300 tệp, ghi audit |
| `GET\|PUT settings/positions/` | Vị trí phê duyệt, danh sách ứng viên, uỷ quyền hôm nay |
| `GET\|POST settings/resource-types/`, `PATCH settings/resource-types/{uuid}/` | Danh mục loại tài nguyên |
| `POST\|DELETE settings/delegation/` | Uỷ quyền và thu hồi trong ngày |

Lỗi theo định dạng chung `{code, detail, correlation_id, errors?}`:
- `400`: dữ liệu sai, hoặc thiếu vị trí trong luồng (`errors.route`);
- `403`: không có quyền;
- `404`: yêu cầu nằm ngoài phạm vi xem;
- `409`: quyết lần hai, trạng thái đã đổi, hoặc `expected_version` cũ.

## 3. Ma trận quyền (máy chủ kiểm, fail-closed)

| Hành động | Được phép |
|---|---|
| Tạo | Bất kỳ ai có tài khoản đang hoạt động và đang thử việc hoặc chính thức, kể cả CEO và Admin. Yêu cầu của CEO/Admin bỏ bước Leader và bước CEO; không có Team thì bỏ bước Leader |
| Quyết bước Leader | Leader (`TeamLeadership`) của Team người tạo, trừ chính người tạo |
| Quyết bước Thủ quỹ | Một trong tối đa 2 Thủ quỹ, hoặc Kế toán thanh toán. Thủ quỹ đang nhận uỷ quyền CEO thì không quyết bước này |
| Quyết bước CEO | Employee `rank=ceo`, Trợ lý (`ceo_assistant`, ghi `via=ceo_assistant`), hoặc người đang nhận uỷ quyền còn hiệu lực ngày hôm nay |
| Quyết bước cuối | Kế toán trưởng |
| Luật chung | Không duyệt yêu cầu của mình; không duyệt hai bước khác nhau của cùng yêu cầu; một quyết định cho mỗi người, mỗi bước, mỗi lần trình (ràng buộc unique trong DB) |
| Trình lại, huỷ | Chỉ người tạo |
| Xem danh sách và chi tiết | Người tạo; Leader của Team người tạo; người đã từng quyết; Thủ quỹ và Trợ lý khi yêu cầu đã tới bước 2; Kế toán trưởng khi đã tới bước 4; CEO; superuser; người đang duyệt được (ví dụ người nhận uỷ quyền) |
| Lưu trữ, zip, xem chi tiết và tệp toàn công ty | Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO, superuser |
| Gán vị trí Kế toán thanh toán và Kế toán trưởng | Chỉ nhận Employee có `job_title="Kế toán"` (400 nếu sai) |
| Cài đặt vị trí, loại tài nguyên | Quyền `approval_domain.manage_approval_settings` (nhóm People CEO) và superuser |
| Uỷ quyền | Chỉ Employee `rank=ceo` |

Tài khoản bị khoá, hoặc nhân sự tạm nghỉ hay đã nghỉ, đều nhận `403` qua `get_actor_employee`.

## 4. Nhắc và thông báo

- Thông báo ERP dùng `Notification.kind="approval"`, `target_type="approval"`, và `deduplication_key` theo yêu cầu, lần trình, bước và mốc. Mỗi lần gửi có savepoint riêng, nên khoá trùng không làm hỏng transaction ngoài.
- Celery task `approval_domain.emit_reminders` chạy mỗi 300 giây. Cứ mỗi 120 phút làm việc kể từ đầu bước thì nhắc một lần. Báo CEO một lần khi quá 480 phút làm việc tính từ lúc gửi (trừ thời gian tạm dừng). Báo người đang giữ vào ngày cần.
- `approval_domain/channels.py` chứa hook WhatsApp, tắt khi chưa đặt `MRERP_APPROVAL_WHATSAPP` (OD-30). Lỗi ở kênh ngoài không bao giờ làm hỏng luồng.

## 5. Vận hành

- Migration: `approval_domain` 0001–0002 (seed loại tài nguyên và quyền cho People CEO), `dashboard_domain` 0004 (thêm kind `approval`). Trên VPS phải sao lưu DB rồi chạy `migrate` bằng tay, vì image không tự chạy migration.
- Tệp nằm trong volume `mrerp_media_data`, thư mục `approvals/`, và có trong backup.
- Rollback: tắt menu, hoặc trả về image cũ có schema tương thích. Dữ liệu giữ nguyên.
