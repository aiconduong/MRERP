# ADR-0125: Danh sách đen theo Team đọc từ Sheet, so khớp số Philippines, hồi tố tháng hiện tại

- Status: `Accepted`
- Date: `2026-12-03`
- Deciders: Người dùng, 03/12/2026: "cái chúng ta cần xử lý chính là cái crm đang sai là việc sheet bỏ đơn đó còn crm lại nhận"; "tự đồng bộ + ngoài ra hồi tố các đơn đưa vào sai quy tắc blacklist". Trả lời câu hỏi cùng ngày: "tháng 12 thôi, nhưng phải cập nhật blacklist trước"; "Chỉ EDU"; "Bỏ chặn, không hoàn đơn cũ"; "Loại hết theo danh sách". Người dùng duyệt kế hoạch cùng ngày.
- Related source of truth: [Hợp đồng CRM](../architecture/crm-contract.md), [Vận hành blacklist Webcake](../operations/webcake-blacklist.md)
- Related open decision: `Không có`
- Supersedes: Một phần [ADR-0066](0066-webcake-file-blacklist.md) (chỉ khớp nguyên chuỗi; "không sửa doanh số cũ khi thay blacklist" — lần này người dùng duyệt hồi tố riêng tháng 12).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu và duyệt kế hoạch ngày 03/12/2026.

## Context

Đối chiếu đơn EDU ngày 01–02/12 (chỉ đọc): CRM 1.025 đơn, Sheet 978. Có 51 đơn chỉ CRM có; 47 đơn trong số đó có số điện thoại nằm ở tab `sdt` của Sheet dữ liệu EDU. Luật trùng, page, trạng thái và lịch sử số không giải thích được chênh lệch. Nguyên nhân là hai lỗi blacklist:

1. **So khớp nguyên chuỗi.** Đơn về dạng `639XXXXXXXXX`, danh sách ghi `9XXXXXXXXX` hoặc `09XXXXXXXXX`, nên không khớp. Từ 10/11 có 239 đơn EDU lọt qua như vậy.
2. **Danh sách cũ.** Danh sách CRM chỉ nhập một lần ngày 10/11 (1.940 số), còn tab `sdt` vẫn được thêm số (3.525 số ngày 03/12).

## Decision

1. **Khóa số Philippines.** `phone_key()` quy `639XXXXXXXXX`, `09XXXXXXXXX` và `9XXXXXXXXX` về `9XXXXXXXXX`. Số khác giữ nguyên chuỗi, nên số Việt Nam, Malaysia hay Thái không khớp nhầm với số Philippines. File blacklist chung vẫn áp cho mọi Team như ADR-0066, nhưng so theo khóa này.
2. **Danh sách đen của Team từ Sheet.** Màn Cấu hình kết nối → Sheet có thêm loại **"Danh sách đen"** (`WebcakeSheetSource.kind='blacklist'`).
   - Leader/CEO của Team dán link tab số điện thoại (cột A). Mỗi Team chỉ một nguồn đang bật: dán nguồn mới (ví dụ file tháng sau) thì nguồn cũ tự tắt.
   - CRM đọc tab ngay khi lưu, rồi mỗi 10 phút trong history worker, qua đường đọc Sheet chỉ đọc của ADR-0119.
   - Danh sách là gương của Sheet: thêm số mới; số bị xóa khỏi Sheet thì bỏ chặn (đơn đã loại không tự hoàn).
   - Bảng `TeamPhoneBlock` chỉ lưu khóa, không lưu số gốc. Danh sách chỉ áp cho Team đã dán; hiện chỉ EDU.
   - Chặn an toàn: lần đọc rỗng, hoặc ít hơn một nửa số đang có, thì giữ nguyên danh sách cũ và báo `blacklist_guard`. Đọc lỗi cũng giữ nguyên danh sách.
   - Bỏ nguồn trên màn hình không xóa danh sách đã đọc; số vẫn chặn cho đến khi dán tab mới.
3. **Mọi đường nhận đơn** (webhook, lịch sử, LadiPage/POS, nhập bù từ Sheet, giữ lại sau kiểm tra) gọi `check(phone, team)`, tức file chung theo khóa cộng danh sách của Team.
4. **Hồi tố một lần.** Lệnh `manage.py apply_team_blacklist --team <uuid> --from <ngày>` mặc định chỉ chạy thử, in số đơn/tiền theo ngày. Thêm `--commit` mới ghi.
   - Loại các đơn đã nhận của Team từ ngày đó mà số đang bị chặn (theo cả hai lỗi), giống `drop_cancelled`: dòng báo cáo thành `excluded/phone_blacklisted`, xóa Order, inbox ghi cùng lý do.
   - Order đã được dùng ở nơi khác (PROTECT) thì giữ và báo.
   - Lệnh từ chối ngày trước tháng hiện tại nếu không có `--allow-closed-month`. Lần này người dùng chỉ duyệt tháng 12.
   - Chỉ chạy sau khi danh sách của Team đã đọc xong.

5. **Phase B — Trend, Thái, Malay** (người dùng 03/12/2026: "bạn hãy vào page sdt và cập nhật luôn blacklist của từng team lên vps"; hỏi cách nạp thì chọn "Nạp một lần từ file"; hồi tố "Có, tháng 12").
   - Lệnh `import_team_blacklist --team <uuid> --file <txt>` chỉ thêm số vào danh sách của Team, không xóa. Mặc định chạy thử; audit `team_blacklist.imported` chỉ ghi số lượng.
   - Danh sách của Team so theo `team_key()`. Số Philippines giữ khóa như mục 1. Số Thái `0X…`/`66X…` (9 số sau mã) và số Malay `01…`/`601…` quy về số không có `0`/mã nước. File blacklist chung vẫn chỉ dùng khóa Philippines, để số Việt Nam `09…` không khớp số Thái `669…`.
   - Hồi tố tháng 12 cho từng Team như mục 4, sau khi người dùng xem bản chạy thử.

## Alternatives considered

- Nhập lại tab `sdt` vào file blacklist chung: danh sách sẽ cũ dần như cũ, và áp cả cho Team khác (người dùng chọn chỉ EDU).
- Hồi tố cả tháng 11: người dùng chỉ duyệt tháng 12.

## Consequences

- Migration `0065_team_phone_block`: thêm bảng và lựa chọn `kind`, không chuyển dữ liệu.
- Audit chỉ ghi số lượng, không ghi số điện thoại: `team_blacklist.synced`, `team_blacklist.guarded`, `team_blacklist.retroactive`.
- Trước khi dùng: bật Google Sheets API trong dự án Google Cloud của khóa đọc và chia sẻ file cho service account (quyền Người xem).
- Rollback: bản cũ bỏ qua bảng `TeamPhoneBlock` và quay về khớp nguyên chuỗi. Đơn đã loại không tự hoàn.
- Test: `crm_domain/test_team_blacklist.py`; e2e `sheet-tab.spec.ts`.
