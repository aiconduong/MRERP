# Yêu cầu chính thức (Approval) — tiêu chí nghiệm thu

Theo [ADR-0093](../decisions/0093-official-request-approval.md) và [approval-requirements.md](../product/approval-requirements.md).

## Tự động

| Tiêu chí | Kiểm bằng |
|---|---|
| Đi đủ 4 bước, thông báo tới cả luồng khi gửi | `approval_domain.tests.FlowTests.test_full_chain_and_notifications` |
| Phê duyệt thanh toán chỉ cần số tiền và bằng chứng; loại khác thiếu ngày thì báo lỗi | `test_payment_approval_needs_only_amount_and_evidence` |
| Bằng chứng bắt buộc; sai loại hoặc quá cỡ bị chặn, không tạo yêu cầu | `test_evidence_required_and_validated` |
| Mỗi người quyết 1 lần (409); từ chối cần lý do | `test_one_decision_per_person_and_round` |
| Từ chối → trình lại → về đúng bước, lần trình 2, giữ các bước đã đồng ý | `test_reject_resubmit_returns_to_the_rejecting_step` |
| Chỉ người tạo trình lại hoặc huỷ | `test_only_creator_resubmits_or_cancels` |
| Trợ lý duyệt thay Thủ quỹ | `test_assistant_substitutes_treasurer` |
| Uỷ quyền CEO chỉ trong ngày; Thủ quỹ nhận uỷ quyền thì không duyệt bước Thủ quỹ | `test_ceo_delegation_today_only_and_no_two_steps` |
| Không ai duyệt hai bước | `test_nobody_approves_two_steps`, `test_treasurer_creator_is_checked_by_the_assistant` |
| Bỏ bước khi người tạo giữ vị trí; Team không có Leader hoặc thiếu vị trí thì chặn gửi | `test_skips_and_route_errors`, `test_missing_position_blocks_sending` |
| WhatsApp lỗi không làm hỏng luồng | `test_whatsapp_failure_never_breaks_the_flow` |
| Ngoài phạm vi trả 404 cho yêu cầu, tệp tải và ảnh xem trước | `AuthorizationTests.test_out_of_scope_requests_and_files_are_404` |
| Tài khoản khoá hoặc đã nghỉ trả 403 | `test_invalid_account_or_employment` |
| Lưu trữ và zip chỉ cho nhóm tài chính, CEO, Admin | `test_archive_only_for_finance_group` |
| Tổng hợp Lưu trữ đúng số; zip đúng tệp và có audit | `test_archive_summary_counts_and_zip` |
| Cài đặt chỉ CEO và Admin; uỷ quyền chỉ CEO | `test_settings_ceo_and_admin_only_delegation_ceo_only` |
| Người nhận uỷ quyền thấy việc trong tab "Cần tôi xử lý" | `test_todo_scope_and_delegate_can_open_the_request` |
| Giờ làm việc bỏ nghỉ trưa, Chủ nhật, ngày lễ | `ReminderTests.test_working_minutes_skip_lunch_sunday_and_holidays` |
| Nhắc 2 giờ không gửi trùng; quá 8 giờ thì báo CEO | `test_two_hour_reminders_are_not_duplicated` |
| Giao diện theo vai, form theo loại, popup Lưu trữ, không tràn ngang trên mobile | `apps/mrerp/frontend/e2e/official-requests.spec.ts` |

Lệnh chạy:

```bash
MRERP_DB_ENGINE=sqlite python apps/mrerp/backend/manage.py test approval_domain
```

## Nghiệm thu thủ công

1. CEO hoặc Admin gán Thủ quỹ, Trợ lý, Kế toán trưởng và Kế toán trong tab Cài đặt.
2. Nhân sự tạo "Đề nghị chi tiền → Tài nguyên → ChatGPT × 3" kèm ảnh báo giá. Leader, Thủ quỹ, CEO và Kế toán trưởng đều thấy thông báo.
3. Leader đồng ý. Thủ quỹ từ chối kèm lý do. Nhân sự thấy lý do, bổ sung rồi trình lại. Yêu cầu về Thủ quỹ ở lần trình 2.
4. Trợ lý duyệt thay. CEO uỷ quyền cho một người khác, người đó duyệt bước CEO. Kế toán trưởng duyệt cuối.
5. Kế toán trưởng mở Lưu trữ, chọn tháng, bấm vào yêu cầu: popup có ảnh bằng chứng, phần bổ sung lần 2 và đường duyệt đủ hai lần trình. Tải được .zip.
6. Nhân sự và Leader không thấy tab Lưu trữ. Gọi API Lưu trữ thì nhận 403.
