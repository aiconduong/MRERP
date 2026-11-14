# Handoff cho Codex: đơn Webcake bị giữ trong "Cần kiểm tra" (14/11/2026)

> **Cập nhật sau xử lý 14/11:** đã kiểm tra và khôi phục phần đủ điều kiện trên VPS. Danh sách thật có 35 đơn: 21 DUONGEDU, 6 USB, 8 lỗi tra cứu Ads. Hiện 20 đã ghi nhận, 7 trùng được giữ chờ và 8 chưa đủ bằng chứng Facebook. Alias DUONGEDU đã tồn tại nên không chạy script bind/restore CPQC bên dưới. Nhận định EDU115 chưa được chứng minh. Xem [báo cáo kết quả và phần còn chặn](../testing/webcake-held-orders-recovery-20261114.md) trước khi làm tiếp; nội dung dưới đây là mốc bàn giao cũ.

Tiếp nối handoff trước: [2026-11-14-webcake-held-orders-claude-code.md](2026-11-14-webcake-held-orders-claude-code.md). Các ràng buộc ở mục 2 của file đó vẫn áp dụng: không nhân đôi đơn hay doanh thu, không đổi đơn đã accepted, CPQC hay quyết định cũ, không ép đơn sang accepted, không tự tạo hay sửa payload, và luôn backup trước khi đổi dữ liệu.

## 1. Tóm tắt nhanh

Có 35 đơn bị giữ, chia làm 3 nhóm, mỗi nhóm có một nguyên nhân gốc đã được chứng minh:

| Nhóm | Số đơn | Nguyên nhân | Trạng thái |
|---|---|---|---|
| DUONGEDU (`ads_identity_unverified`) | 22 | Mã Ads `DUONGEDU` chưa được gắn với nhân sự ERP `MRE078` ở bất kỳ đâu trong CRM | **CHƯA XONG**: script gắn mã đã viết xong nhưng chưa chạy thành công (xem mục 3) |
| USB/sản phẩm không phải sách (`book_selection_missing`) | 6 (#52857, #52885, #52906, #52914, #52925, #52951) | Câu lựa chọn không khớp mẫu "Buy N Books", và có giá dạng `₱1,699` hoặc đuôi "• Cash on delivery" | **Code đã deploy**. Còn chờ người dùng bấm "Kiểm tra lại" (bắt buộc nhập lý do) trên từng đơn |
| TRUNGHM (`ads_lookup_invalid_data` / permission) | 8 | Quảng cáo nằm ở tài khoản Ads ngoài 129 tài khoản đã đồng bộ (khả năng là EDU115). Meta từ chối token "EDU" | **Chờ người dùng** cấp quyền BM cho tài khoản Ads đó. Không có việc code |

Quyết định của người dùng (product owner) trong chat ngày 14/11:
- DUONGEDU chính là MRE078.
- Sản phẩm USB không phải sách, nếu đã chọn và có giá, vẫn tính là doanh số.
- **Không thêm trường mới.** Làm y hệt các nhân sự khác: ERP giữ mã `MRE` + số thứ tự, còn trong CRM thì gắn tên/mã Ads.

## 2. Đã deploy lên VPS test (commit `2381ebd`)

Các file đã sửa, thuộc `apps/mrecrm/backend/crm_domain/`:
- `webcake_form_mapping.py` `parse_combo`: đọc `₱1,699` / `$12` như giá, và bỏ đuôi "• Cash on delivery".
- `webcake_team_mapping.py` `normalize_books`: chấp nhận cả lựa chọn `Buy 1: … = 1299 PHP + 80 PHP Shipping`.
- `webcake_webhook.py`: `retry_at(attempts, cap=900)`, lỗi Ads evidence dùng `cap=3600`. Mục đích là đơn không bị đẩy lùi lịch thử lại quá xa.
- `webcake_order_attribution.py` `references()`: thêm alias từ `performance_employees`. **Đoạn này không có tác dụng**, vì ERP chỉ gửi `MRE078` chứ không gửi `DUONGEDU`. Nó vô hại; nên revert cùng 2 test `test_ads_code_*` trong `test_webcake_order_attribution.py` khi tiện.

Kết quả kiểm tra sau deploy (file `tmp/held-deploy-20261114/verify-output.txt`, UTF-16):
- Đơn accepted trước deploy không đổi: 1485 đơn / 1.579.915,00.
- Không có nguồn nào có hơn 1 report order accepted.
- Có 11 đơn mới phát sinh tự nhiên, không liên quan đến thay đổi này.

Cách deploy đã dùng: build image mới `FROM` image đang chạy rồi `COPY` các file đã sửa đè lên, backup bằng `pg_dump`, kiểm tra health, sẵn sàng rollback. Script và bundle nằm ở `tmp/held-deploy-20261114/` (`deploy.sh`, `verify.sh`, `snapshot.py`, `held-uuids.json`).

Thông tin VPS: `admin@43.240.117.113`, port SSH 24700, thư mục release `/home/admin/mrerp-vps-test/release`. Các container: `mrerp-vps-test-crm-backend-1`, `mrerp-vps-test-crm-db-1`, `mrerp-vps-test-backend-1` (ERP), `mrerp-vps-test-webcake-webhook-worker-1`. Claude Code không có quyền SSH, nên mọi lệnh đều do người dùng tự chạy trong PowerShell bên ngoài. **Người dùng đã từng dán mật khẩu SSH vào chat. Không được dùng mật khẩu đó; hãy khuyên người dùng đổi mật khẩu.**

## 3. Việc dở dang: gắn DUONGEDU → MRE078

Bằng chứng:
- Có 854 dòng `CampaignDay` của tháng 11 tên bắt đầu bằng `DUONGEDU` mà `employee_uuid` đang rỗng, tổng spend 3226.63.
- `CampaignRecognition.history` có các entry cho các chiến dịch này nhưng không có `employee_code`/`employee_uuid`.
- `source_references()` trong `campaign_identity.py` chỉ nhận alias lấy từ history, theo cặp employee_code → employee_uuid.
- `restore_missing()` trong `campaign_identity_repair.py` chỉ khôi phục những alias đã có trong history.

Script nằm ở `tmp/duongedu-20261114/`:
- `bind.py` chạy trong `manage.py shell` của crm-backend, toàn bộ trong một `transaction.atomic()`. Các bước:
  1. Lấy MRE078 (uuid `e705102e-9dda-483f-b804-57f2a1336669`, Team EDU `d616df2a-6188-4e06-a2f0-0ab996a4938e`) từ `automation_context`, và kiểm tra người này duy nhất và `webcake_eligible`.
  2. Ghi `employee_code='DUONGEDU'` và `employee_uuid` vào các entry history của chiến dịch DUONGEDU, với `basis='source_code_confirmed'`.
  3. Ghi `Audit` với action `campaign.source_code_confirm`. `actor_uuid` là CEO đã xác nhận, `object_uuid` là uuid4 của lần thao tác.
  4. Kiểm tra `source_references` đã thấy alias mới.
  5. Chạy `restore_missing(TEAM, 2026-11-01, hôm nay, refs, ACTOR, apply=False)` rồi `apply=True`, chỉ cho `allowed_uuids={MRE078}`.
  6. Kiểm tra tổng spend không đổi và số dòng DUONGEDU chưa gán giảm đi. Nếu sai bất kỳ điểm nào thì rollback.
- `run.sh` chạy trên VPS: backup `pg_dump` crm-db vào `/home/admin/mrerp-vps-test/duongedu-20261114/crm-before.dump`, đọc uuid CEO từ ERP (chỉ đọc), rồi chạy `bind.py`.
- `run.ps1` chạy trên máy người dùng: hỏi mã ERP của CEO xác nhận, nhúng `bind.py` và `run.sh` dạng base64, chạy qua ssh, ghi log ra `output.txt` (UTF-16).

Kết quả 3 lần chạy. Không lần nào thay đổi dữ liệu, chỉ tạo backup:
1. `AssertionError: need exactly one CEO`: `automation_context` của Team EDU không chứa CEO.
2. `CEO lookup failed: BAD2`: ERP có 2 nhân sự cấp `ceo`. Đã sửa để người dùng nhập mã ERP của mình, có lọc bỏ `terminated`/`paused`.
3. Dừng im lặng ngay sau dòng `== CEO from ERP (read-only)`, không in lỗi. Đã sửa `run.sh` để in danh sách container, lỗi thật, `timeout 120` và `REMOTE_RC`. **Bản sửa này chưa được chạy.** Nghi ngờ: lệnh `manage.py shell -c` trong ERP container bị treo hoặc lỗi môi trường, hoặc kết nối SSH bị ngắt.

Gợi ý cho Codex, chọn cách nhanh nhất mà vẫn an toàn:
- Nếu có quyền SSH, chạy `run.sh` trực tiếp để xem lỗi thật.
- Hoặc bỏ bước đọc CEO từ ERP: lấy uuid CEO của người xác nhận theo cách khác đáng tin cậy, ví dụ một `Audit` cũ do chính người đó thực hiện, hoặc hỏi người dùng. **Không được gán actor cho một người không xác nhận.**
- Sau khi gắn mã: 22 đơn sẽ được worker tự thử lại trong tối đa khoảng 1 giờ, hoặc người dùng bấm "Kiểm tra lại". Sau đó chạy lại `tmp/held-deploy-20261114/verify.sh` để so sánh: đơn accepted cũ không đổi, không có nguồn trùng, tổng chỉ tăng đúng bằng các đơn được nhận.

## 4. Việc khác còn mở (không thuộc phần đơn bị giữ)

- Thiết kế lại giao diện "Cần kiểm tra": người dùng muốn giao diện dễ dùng hơn. Mockup chưa làm.
- Tăng tốc "Tổng hợp sản phẩm" (commit `b704806`, stale cache 10 phút): **chưa deploy**. Việc deploy đã giao cho phiên Claude khác đang làm ADR-0078 (Facebook pacing).
- PR luuhavy121-bot/MRERP#1: còn 2 test tỷ lệ CRM và 9 spec E2E đang chờ người dùng quyết định (chi tiết trong lịch sử PR).
- Người dùng muốn trao đổi bằng **tiếng Việt, ngắn gọn, ít thuật ngữ**, và than phiền việc phải tự chạy lệnh nhiều lần. Hãy gom thành một lần chạy duy nhất, có đủ chẩn đoán để biết ngay nguyên nhân nếu lỗi.
