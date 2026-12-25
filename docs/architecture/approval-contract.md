# Yêu cầu chính thức (Approval) — contract dữ liệu, API và quyền

Nguồn quyết định: [ADR-0093](../decisions/0093-official-request-approval.md), [ADR-0100](../decisions/0100-purchase-approval-and-payment-flow.md). Yêu cầu nghiệp vụ: [approval-requirements.md](../product/approval-requirements.md).

## 1. Sở hữu dữ liệu

MRERP Core (`approval_domain`) sở hữu các bảng sau:
- `OfficialRequest`: yêu cầu;
- `RequestDecision`: nhật ký quyết định, không sửa được;
- `RequestFile`: metadata tệp; tệp nằm trong volume media `approvals/`;
- `ApprovalPosition`: vị trí phê duyệt gắn với Employee;
- `CeoDelegation`: uỷ quyền CEO theo ngày;
- `ResourceType`: danh mục loại tài nguyên phía ERP;
- `PurchaseCategory`: nhóm hàng của Duyệt chủ trương và người mua (ADR-0100);
- `RequestQuote`: báo giá của một chủ trương, tệp kèm là một `RequestFile` (ADR-0100).

Mỗi loại yêu cầu đi theo một luồng (`approval_domain.models.FLOWS`). `current_step` là chỉ số bước trong luồng đó:
- Trình ký, Khác và hai loại tiền cũ: `leader, treasurer, ceo, chief`;
- `purchase`: `leader, buyer, leader_quote, purchase_head, ceo, receive`;
- `payment`: `leader, payment_acc, general_acc, chief, ceo, cashier, lock`.

Bước trả về được (`RETURNABLE`): mọi bước của luồng cũ; `leader` và `payment_acc` của `payment`; không bước nào của `purchase`.

Product khác không đọc các bảng này. Nếu CRM cần biết một yêu cầu đã duyệt, CRM tham chiếu mã `YC-xxxx` qua API sau khi có contract riêng.

"Vị trí phê duyệt" là khái niệm của Approval. Nó không phải role "Kế toán" của CRM (`CRMAccessGrant.role`), cũng không phải chức danh trong hồ sơ.

## 2. API (`/api/v1/approvals/`, session auth, CSRF)

| Endpoint | Ghi chú |
|---|---|
| `GET form-options/` | Loại tài nguyên đang bật; đường duyệt dự kiến (`routes`) và vị trí còn thiếu (`missing_by_kind`) theo loại; nhóm hàng; chủ trương có thể thanh toán (`payable`); số đề nghị chờ khoá (`pending_lock`); các cờ quyền; số việc cần xử lý |
| `GET requests/?scope=todo\|mine\|all` | Danh sách phân trang. `todo` gồm việc người gọi duyệt được ngay và yêu cầu của người gọi đang bị từ chối |
| `POST requests/` (multipart) | Tạo yêu cầu, trường `files` là các tệp |
| `GET requests/{uuid}/` | Chi tiết: tệp, nhật ký, người đang giữ, các cờ `can_decide`/`can_resubmit`/`can_cancel`, `my_decision`, hạn và lần nhắc tới |
| `POST requests/{uuid}/decide/` | `{decision: approve\|reject\|refuse, note, expected_version, quote?, voucher_no?, confirm_lock?}`. `reject` chỉ ở bước trả về được. `refuse` chỉ ở bước CEO của chủ trương. `quote` bắt buộc ở `leader_quote`, `voucher_no` ở `cashier`, `confirm_lock=true` ở `lock` |
| `POST requests/{uuid}/quotes/` (multipart) | `{vendor, description?, price, file?, expected_version}`. Chỉ người mua của nhóm hàng, ở bước `buyer`, tối đa 3 |
| `POST requests/{uuid}/quotes/{uuid}/delete/` | `{expected_version}`. Cùng điều kiện như thêm |
| `GET\|POST settings/categories/`, `PATCH settings/categories/{uuid}/` | Nhóm hàng `{name, buyer_uuid, is_active}`. CEO và Admin |
| `POST requests/{uuid}/resubmit/` (multipart) | `{note, files?, expected_version}` |
| `POST requests/{uuid}/cancel/` | `{expected_version}` |
| `POST requests/{uuid}/delete/` | `{reason, expected_version}`. Chỉ superuser, trả `204`. Xoá hẳn yêu cầu, `RequestDecision`, `RequestFile` (cascade), tệp trong `approvals/` (sau commit) và `Notification` của yêu cầu. Còn lại audit `approval.request.deleted` |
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
| Quyết bước CEO | Employee `rank=ceo`, Trợ lý (`ceo_assistant`, ghi `via=ceo_assistant`; không áp dụng ở Đề nghị thanh toán theo ADR-0104), hoặc người đang nhận uỷ quyền còn hiệu lực ngày hôm nay |
| Quyết bước cuối | Kế toán trưởng |
| Bước của Duyệt chủ trương (ADR-0100) | `buyer`: người mua của nhóm hàng. `leader_quote`: Leader của Team người tạo; nếu bước Leader bị bỏ thì chính người tạo. `purchase_head`: Trưởng bộ phận mua. `ceo`: như bước CEO. `receive`: Kế toán thanh toán |
| Bước của Đề nghị thanh toán (ADR-0100) | Thứ tự theo ADR-0104: `leader`, `purchase_head`, `payment_acc`, `general_acc`, `chief`, `assistant`, `ceo`, `cashier`, `lock`. `purchase_head`: Trưởng bộ phận mua. `assistant`: Trợ lý. `payment_acc`: Kế toán thanh toán. `general_acc`: Kế toán tổng hợp. `chief`, `lock`: Kế toán trưởng. `cashier`: Thủ quỹ. Chỉ người tạo chủ trương đã duyệt mới tạo được, một lần, số tiền không vượt số đã duyệt |
| Bước không bao giờ bỏ qua | `buyer`, `leader_quote`, `cashier`, `lock`. Không có ai khác người tạo thì `400 errors.route` |
| Luật chung | Không duyệt yêu cầu của mình (ngoại lệ: người chi ở `hr_pay` theo ADR-0205, và Sếp duyệt với tạm ứng tự tạo theo ADR-0204); một quyết định cho mỗi người, mỗi bước, mỗi lần trình (ràng buộc unique trong DB). Từ 19/11/2026, người giữ hai vị trí được duyệt cả hai bước (trường `blocked_by_other_step` luôn `false`, giữ lại để không đổi contract) |
| Trình lại, huỷ | Chỉ người tạo |
| Xoá yêu cầu | Chỉ Admin (superuser), bắt buộc lý do (20/11/2026). Chủ trương đã có đề nghị thanh toán thì phải xoá đề nghị thanh toán trước (400) |
| Xem danh sách và chi tiết | Người tạo; Leader của Team người tạo; người đã từng quyết; CEO; superuser; người đang duyệt được (ví dụ người nhận uỷ quyền). Mỗi vị trí thấy yêu cầu khi `furthest_step` đã tới bước đầu tiên của vị trí đó trong luồng (`POSITION_KEYS`); người mua thấy chủ trương của nhóm hàng mình từ bước `buyer` |
| Lưu trữ, zip, xem chi tiết và tệp toàn công ty | Thủ quỹ, Kế toán thanh toán, Kế toán tổng hợp, Kế toán trưởng, CEO, superuser |
| Gán vị trí Kế toán thanh toán, Kế toán tổng hợp và Kế toán trưởng | Chỉ nhận Employee có `job_title="Kế toán"` (400 nếu sai) |
| Cài đặt vị trí, loại tài nguyên | Quyền `approval_domain.manage_approval_settings` (nhóm People CEO) và superuser |
| Uỷ quyền | Chỉ Employee `rank=ceo` |

Tài khoản bị khoá, hoặc nhân sự tạm nghỉ hay đã nghỉ, đều nhận `403` qua `get_actor_employee`.

## 4. Nhắc và thông báo

- Thông báo ERP dùng `Notification.kind="approval"`, `target_type="approval"`, và `deduplication_key` theo yêu cầu, lần trình, bước và mốc. Mỗi lần gửi có savepoint riêng, nên khoá trùng không làm hỏng transaction ngoài.
- Celery task `approval_domain.emit_reminders` chạy mỗi 300 giây. Cứ mỗi 120 phút làm việc kể từ đầu bước thì nhắc một lần. Báo CEO một lần khi quá 480 phút làm việc tính từ lúc gửi (trừ thời gian tạm dừng). Báo người đang giữ vào ngày cần.
- `approval_domain/channels.py` chứa hook WhatsApp, tắt khi chưa đặt `MRERP_APPROVAL_WHATSAPP` (OD-30). Lỗi ở kênh ngoài không bao giờ làm hỏng luồng.

## 5. Vận hành

- Migration: `approval_domain` 0001–0002 (seed loại tài nguyên và quyền cho People CEO), 0004 (ADR-0100: nhóm hàng, báo giá, chủ trương và thanh toán), `dashboard_domain` 0004 (thêm kind `approval`). Trên VPS phải sao lưu DB rồi chạy `migrate` bằng tay, vì image không tự chạy migration.
- Tệp nằm trong volume `mrerp_media_data`, thư mục `approvals/`, và có trong backup.
- Rollback: tắt menu, hoặc trả về image cũ có schema tương thích. Dữ liệu giữ nguyên.

## Cập nhật ADR-0205 (24/12/2026)

- Loại tạo mới: `buy_material`, `buy_device`, `buy_admin`, `buy_other`, `advance`, `doc_sign`, `proposal`, `general`. Các bước và hạn mức theo [ADR-0205](../decisions/0205-request-kinds-and-limits.md).
- Bảng `approval_domain_officialrequest` thêm `paid_amount bigint NULL CHECK (paid_amount > 0)`, `already_paid boolean NOT NULL DEFAULT false`, `signer varchar(16) NULL` (`ceo` hoặc `director`), cùng các ràng buộc `official_request_money_fields_v5`, `official_request_already_paid`, `official_request_signer`, `official_request_due_level_v2`; `approval_domain_requestfile` thêm `is_bill boolean NOT NULL DEFAULT false` ([erp-request-kinds.sql](../../apps/node-backend/schema/erp-request-kinds.sql)).
- `POST /api/v1/approvals/requests/` nhận thêm `already_paid` (`true` / `false`, chỉ 4 loại mua) và `signer` (bắt buộc với `doc_sign`, `proposal`, `general`; loại khác gửi lên thì 400). `level` không bắt buộc với loại mới. `due_date` là ngày đã chi khi `already_paid`.
- Danh sách và chi tiết yêu cầu trả thêm `already_paid`, `signer`. `step_labels` của bước `hr_pay` đổi theo `already_paid`.
- `GET /api/v1/approvals/form-options/` trả thêm `creatable`, `limits` (đủ 4 loại mua) và `signer_options` (bỏ vị trí người đăng nhập đang giữ). `limits` của Sếp duyệt là 0 và không dùng: xem `skipped` trong `routes`.
- `POST /api/v1/approvals/requests/<uuid>/decide/` nhận thêm multipart `files` (bill) và `paid_amount` ở bước `hr_pay`.
- `ApprovalPosition` thêm vị trí đơn người `hr_buyer` ("HCNS mua hàng").

## Cập nhật ADR-0206 (24/12/2026)

- Bảng `approval_domain_officialrequest` thêm cột `fund_id uuid NULL REFERENCES rewards_domain_fund (uuid) ON DELETE SET NULL`.
- `GET /api/v1/approvals/form-options/` trả thêm `funds` (quỹ đang giữ và hoạt động của người đăng nhập).
- `POST /api/v1/approvals/requests/` nhận `fund_uuid` chỉ với `advance`; `/decide/` nhận `fund_uuid` ở bước `boss` của `advance`. Chi tiết yêu cầu trả `fund`, `source_fund` và `fund_choices` (chỉ cho người đang được quyết ở bước chọn quỹ). Quỹ của đơn mua theo ADR-0203 bên dưới.

## Cập nhật ADR-0203 và ADR-0204 (24/12/2026)

- Quỹ của đơn mua (`fund_id`) và người chi theo bảng ở [ADR-0203](../decisions/0203-fund-per-request-kind.md). `POST /requests/` nhận `fund_uuid` khi người tạo phải chọn quỹ (`create_fund_choices` ở `form-options/` có loại đó); `/decide/` nhận `fund_uuid` ở `hr_check` của `buy_other` và ở bước `boss` của `advance`. Gửi ở chỗ khác, kể cả `hr_pay`, thì 400.
- Mỗi lựa chọn trong `fund_choices` và `create_fund_choices` là `{uuid, name, amount}`; `amount` là `null` khi người xem không được xem quỹ đó.
- Thiếu quỹ theo vai trò thì tạo đơn trả `400 errors.route`; `missing_by_kind` ở `form-options/` báo trước.
- Bảng `approval_domain_officialrequest` thêm `advance_for_id` ([erp-request-advance.sql](../../apps/node-backend/schema/erp-request-advance.sql)): đơn chờ chi mà app tự tạo tạm ứng này cho nó ([ADR-0204](../decisions/0204-auto-advance.md)).
- `POST /api/v1/approvals/requests/<uuid>/advance/` `{expected_version?}`: người chi xin lại tạm ứng, trả chi tiết đơn chờ. `403` nếu không phải người chi; `409` nếu đơn không ở `hr_pay` hoặc đang có tạm ứng tự tạo mở; `400` "Quỹ không còn thiếu.".
- Chi tiết yêu cầu trả thêm `advance` (`{uuid, code, amount, status}` của tạm ứng tự tạo mới nhất, hoặc `null`), `advance_for` (`{uuid, code}` hoặc `null`) và `can_request_advance`.
- Tạm ứng tự tạo: `reject` trả 400, người đứng tên huỷ trả 403.
- Thông báo "Yêu cầu mới" không gửi cho người ở bước `hr_pay`.
- Chi tiết yêu cầu: `fund` là `{uuid, name, amount, root}` hoặc `null`. `amount` là số dư hiện tại, `null` khi người xem không được xem quỹ đó (không thuộc nhóm xem mọi quỹ và không giữ quỹ). `root` là `true` với quỹ gốc, quỹ duy nhất được âm. `source_fund` là `{uuid, name}` hoặc `null`.
- `GET /api/v1/rewards/funds/options/` trả `{people, teams, can_edit}`. `can_edit` là `true` khi người gọi là Sếp duyệt, người duy nhất được thay đổi quỹ. Người chỉ giữ quỹ nhận `403`.
- Nhãn bước `hr_pay` khi `already_paid`: `buy_device` là "HCNS trả lại tiền, up bill", loại khác là "Người giữ quỹ trả lại tiền, up bill".

## Cập nhật ADR-0207 (25/12/2026)

- Bảng `approval_domain_officialrequest` thêm `recipient_id`, `beneficiary_team_id`, `beneficiary_company`, `has_vat` ([erp-request-beneficiary.sql](../../apps/node-backend/schema/erp-request-beneficiary.sql)). Đơn cũ để trống.
- `POST /api/v1/approvals/requests/`: 4 loại mua bắt buộc `recipient` (uuid nhân sự đang làm việc), `beneficiary` (uuid Team đang hoạt động hoặc `company`) và `has_vat` (`true` / `false`). Loại khác gửi lên thì 400. `null` và chuỗi rỗng là không gửi.
- Chi tiết yêu cầu trả thêm `recipient` (`{uuid, code, name}` hoặc `null`), `beneficiary_name` (tên Team, `Toàn công ty` hoặc `null`) và `has_vat`. `form-options/` trả thêm `teams` (`{uuid, name}`), `me` (`{uuid, code, name}` của người đăng nhập) và `team_uuid` (Team của họ hoặc `null`).

## Cập nhật ADR-0208 (25/12/2026)

- Bảng `approval_domain_officialrequest` thêm `mismatch_pending`, `mismatch_reason`, `mismatch_by_id`, `mismatch_return_note`; `approval_domain_requestfile` thêm `bill_sha256` ([erp-request-mismatch.sql](../../apps/node-backend/schema/erp-request-mismatch.sql)).
- `/decide/` ở `hr_pay` nhận thêm `mismatch_reason` (tối đa 500 ký tự): bắt buộc khi `paid_amount` khác `amount`, gửi khi hai số bằng nhau thì 400. Số lệch được nhận thì đơn vẫn `in_review` ở `hr_pay`, `version` tăng 1, chưa có quyết định và chưa ghi sổ quỹ. Người chi giữ vị trí Sếp duyệt thì hoàn tất luôn.
- Khi `mismatch.pending`: `actors` là Sếp duyệt, `step_label` là "Chờ Sếp duyệt xử bill lệch". Sếp duyệt gửi `approve` (ghi sổ và hoàn tất) hoặc `reject` kèm `note` (trả lại người chi, đơn vẫn ở `hr_pay`); `refuse`, `paid_amount`, `mismatch_reason` hoặc tệp thì 400. Người chi gửi lại, huỷ đơn hoặc xin tạm ứng thì 409.
- Chi tiết yêu cầu trả thêm `mismatch`: `{pending, reason, difference, by}` hoặc `null`; `difference` là `paid_amount - amount`. Vẫn còn sau khi đồng ý, là `null` sau khi trả lại.
- Chi tiết yêu cầu trả thêm `mismatch_return_note`: nhận xét của Sếp duyệt ở lần trả lại gần nhất, là `null` sau khi người chi gửi lại, chi xong hoặc trả đơn về người tạo.
- Số thiếu của quỹ tính đơn đang chờ xử bill lệch theo `paid_amount`.
- Bill đã dùng ở yêu cầu khác chưa huỷ và chưa bị từ chối hẳn: `400 errors.files` "Ảnh bill này đã dùng ở yêu cầu <mã>." khi tạo đơn `already_paid`, trình lại đơn `already_paid` và ở `hr_pay`. Tệp trình lại của đơn `already_paid` có `is_bill = true`.

## Cập nhật ADR-0209 (25/12/2026)

- Duyệt thay ([ADR-0209](../decisions/0209-request-stand-in-approver.md)): khi mở, `actors` có thêm người duyệt thay và `can_decide` của họ là `true`; đơn vào `scope=todo` và `todo_count` của họ. Hết điều kiện thì `/decide/` trả 403.
- Quyết định của người duyệt thay có `via = stand_in`. Không có cột hay file SQL mới.
- Thông báo `<mã> cần bạn duyệt thay`, khoá `approval-standin:<uuid>:<round>:<step>`; khi chờ xử bill lệch thêm `:v<version>`, vì người chi có thể gửi lại số lệch nhiều lần trong cùng bước. Gửi ngay khi đơn tới bước nếu người duyệt đang nghỉ, còn lại do `approval_domain.emit_reminders` gửi.

## Cập nhật ADR-0210 (25/12/2026)

- Bảng `approval_domain_recurring` (`source_request_id` unique, `period`, `anchor_date`, `next_due`, `stopped_by_id`, `stopped_at`) và cột `recurring_id` ở `approval_domain_officialrequest`, unique `(recurring_id, due_date)` ([erp-request-recurring.sql](../../apps/node-backend/schema/erp-request-recurring.sql)). Yêu cầu gốc cũng có `recurring_id`.
- `POST /api/v1/approvals/requests/` nhận thêm `repeat` (`month`, `year` hoặc rỗng), chỉ với `buy_material` và `buy_other` chưa chi; chỗ khác gửi lên thì `400 errors.repeat` "Loại này không lặp lại được.". Chi tiết yêu cầu trả thêm `repeat` (`month`, `year` hoặc `null`), kể cả khi khoản đã dừng.
- `GET /api/v1/approvals/recurring/` trả `{results: [{uuid, title, period, amount, next_due, requester, can_stop}]}`, chỉ khoản đang chạy mà người gọi được xem. `amount` là số thực chi của kỳ gần nhất đã chi xong.
- `POST /api/v1/approvals/recurring/<uuid>/stop/`: 204. 404 nếu không thấy khoản hoặc khoản đã dừng, 403 nếu thấy mà không được dừng, 409 nếu vừa có người dừng trước.
- Worker `approval_domain.create_recurring` (5 phút một lần) tạo yêu cầu ở `hr_pay` trước hạn 5 ngày. Các bước trước có quyết định `skip`; `actor` là người tạo.

## Cập nhật ADR-0211 (25/12/2026)

- Ba đường dưới đây chỉ cho Sếp duyệt, CEO và Kế toán BackOffice, người khác `403`. `form-options` trả thêm `can_view_report`. Chỉ tính 4 loại mua `approved`; số đã chi là `COALESCE(paid_amount, amount)`, ngày chi là `closed_at` theo +07:00.
- `GET /api/v1/approvals/report/totals/?month=YYYY-MM` (mặc định tháng này) trả `{month, count, total, by_requester, by_kind, by_beneficiary}`; mỗi nhóm là `[{key, label, count, total, prepaid, mismatched}]`, `total` giảm dần. `key` của Team thụ hưởng là uuid Team, `company` hoặc `none`.
- `GET /api/v1/approvals/report/week/?week=YYYY-Www` (tuần ISO, mặc định tuần trước) trả `{week, from, to, total, results: [{uuid, date, code, kind_label, requester, team, fund, has_vat, amount}]}`.
- `GET /api/v1/approvals/report/week.xlsx?week=YYYY-Www` trả cùng danh sách dạng Excel, thêm dòng tổng.
- Tháng hoặc tuần không có thật: `400`.
- Worker `approval_domain.weekly_report` (5 phút một lần) gửi thông báo khoá `approval-weekly:<năm>-<tuần>:<người nhận>`, `target_uuid` rỗng.
