# Yêu cầu chính thức (Approval) — tiêu chí nghiệm thu

Theo [ADR-0093](../decisions/0093-official-request-approval.md), [ADR 20261225-bo-quy-trinh-yeu-cau-cu](../decisions/20261225-bo-quy-trinh-yeu-cau-cu.md) và [approval-requirements.md](../product/approval-requirements.md).

## Tự động

| Tiêu chí | Kiểm bằng |
|---|---|
| Đi đủ các bước, thông báo tới cả luồng khi gửi, người giữ quỹ chỉ được báo khi tới lượt chi | `tests.test.ts`: `test_full_chain_and_notifications` |
| Hạn mức và đường duyệt từng loại, người chi, bill, bill lệch | `test_request_kinds.test.ts` |
| Ký văn bản bắt buộc có tệp; tệp quá cỡ bị chặn, không tạo yêu cầu; tệp lạ chỉ cho tải về | `test_evidence_required_and_validated` |
| Mỗi người quyết 1 lần (409); trả về cần lý do | `test_one_decision_per_person_and_round` |
| Trả về → trình lại → về đúng bước, lần trình 2, giữ các bước đã đồng ý | `test_reject_resubmit_returns_to_the_rejecting_step` |
| Chỉ người tạo trình lại hoặc huỷ | `test_only_creator_resubmits_or_cancels` |
| Trợ lý duyệt thay bước Anh Quý và được ghi tên | `test_assistant_approves_the_ceo_step_and_is_named` |
| Uỷ quyền CEO chỉ trong ngày | `test_ceo_delegation_today_only` |
| Đơn trình ký ghi "Anh Quý", "Chị Hương"; đơn mua ghi "Sếp duyệt" | `names the approvers of a signing request, and keeps "Sếp duyệt" on a purchase` |
| Loại cũ, báo giá, nhóm hàng, loại tài nguyên không còn đường nào | `has nothing left of the first flows: kinds, quotes, item groups, resource types` |
| Chỉ chi từ quỹ của Yêu cầu | `pays from a fund of Yêu cầu only` |
| Bỏ bước khi người tạo giữ vị trí; Team không có Leader thì bỏ bước Leader; thiếu vị trí thì chặn gửi | `test_skips_and_route_errors`, `test_missing_position_blocks_sending` |
| WhatsApp lỗi không làm hỏng luồng | `test_whatsapp_failure_never_breaks_the_flow` |
| Ngoài phạm vi trả 404 cho yêu cầu, tệp tải và ảnh xem trước | `test_out_of_scope_requests_and_files_are_404` |
| Tài khoản khoá hoặc đã nghỉ trả 403 | `test_invalid_account_or_employment` |
| Lưu trữ, zip và mọi yêu cầu chỉ cho CEO, Sếp duyệt, Kế toán BackOffice, Admin còn làm việc | `test_archive_only_for_finance_group`, `opens any request and its files to whoever sees the archive, and to no accountant outside BackOffice` |
| Tổng hợp Lưu trữ đúng số; zip đúng tệp và có audit | `test_archive_summary_counts_and_zip` |
| Cài đặt chỉ CEO và Admin; uỷ quyền chỉ CEO | `test_settings_ceo_and_admin_only_delegation_ceo_only` |
| Người nhận uỷ quyền thấy việc trong tab "Cần tôi xử lý" | `test_todo_scope_and_delegate_can_open_the_request` |
| Giờ làm việc bỏ nghỉ trưa, Chủ nhật, ngày lễ | `worktime.test.ts` |
| Nhắc 2 giờ không gửi trùng; quá 8 giờ thì báo CEO | `test_two_hour_reminders_are_not_duplicated` |
| Giao diện theo vai, form theo loại, popup Lưu trữ, không tràn ngang trên mobile | `apps/mrerp/frontend/e2e/official-requests.spec.ts` |

Lệnh chạy:

```bash
cd apps/node-backend && npx vitest run --maxWorkers=4 packages/erp/src/approval_domain
```

## Nghiệm thu thủ công

1. CEO hoặc Admin gán Trợ lý, Chị Hương và HCNS mua hàng trong tab Cài đặt. Dòng Anh Quý tự lấy người có cấp bậc CEO.
2. Nhân sự tạo yêu cầu Nguyên liệu vượt mốc. Leader và Sếp duyệt thấy thông báo.
3. Leader đồng ý. Sếp duyệt trả về kèm lý do. Nhân sự thấy lý do, bổ sung rồi trình lại. Yêu cầu về Sếp duyệt ở lần trình 2.
4. Sếp duyệt đồng ý. Người giữ quỹ được báo, chi và up bill; yêu cầu hoàn tất, quỹ bị trừ.
5. Nhân sự gửi Ký văn bản cho Anh Quý: đường duyệt ghi "Anh Quý duyệt". Trợ lý duyệt thay được. CEO uỷ quyền cho một người khác, người đó cũng duyệt được trong ngày.
6. Kế toán BackOffice mở Lưu trữ, chọn tháng, bấm vào yêu cầu: popup có ảnh bằng chứng, phần bổ sung lần 2 và đường duyệt đủ hai lần trình. Tải được .zip.
7. Nhân sự, Leader và người giữ quỹ không thuộc nhóm trên không thấy tab Lưu trữ. Gọi API Lưu trữ thì nhận 403.
