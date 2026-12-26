# Handoff cho Claude Code — đơn Webcake đang bị giữ trong Cần kiểm tra

Ngày bàn giao: 14/11/2026. Repository: `C:\Users\PC\Desktop\MRERP`.

## 1. Yêu cầu và trạng thái chính xác

Người dùng phản ánh ba thông báo khó hiểu trong Quản lý đơn hàng → Cần kiểm tra:

- `ads_lookup_invalid_data`
- `ads_identity_unverified`
- `Chờ đọc lại lựa chọn mua` (mã nội bộ `book_selection_missing`)

Đợt vừa hoàn thành **chỉ sửa nhãn và phần giải thích**, đã đưa lên VPS. Chưa điều tra đầy đủ từng đơn thật, chưa sửa luồng nghiệp vụ, chưa xử lý lại các đơn này. Không được báo rằng lỗi nhận đơn đã được sửa tận gốc.

Yêu cầu mới nhất của người dùng là **chỉ tạo file handoff**, không tiếp tục điều tra/sửa/xử lý đơn trong lượt tạo tài liệu này. File này là bàn giao để Claude Code tiếp tục khi được giao nhiệm vụ, không phải báo cáo đã khôi phục dữ liệu.

Mục tiêu công việc tiếp theo: tìm bằng chứng cho nguyên nhân thật; sửa lỗi chung; xử lý lại đúng các đơn chờ đã đủ điều kiện; đúng nhân sự, đúng ngày và doanh số; không cộng trùng; không thay đơn đã ghi nhận. Đơn chưa đủ căn cứ phải giữ chờ với lý do cụ thể.

## 2. Ranh giới bắt buộc

- Đọc `AGENTS.md`, `README.md`, tài liệu 01–06 và source of truth theo thứ tự repository trước khi sửa.
- **Không truy cập/chỉnh Sheet hoặc Apps Script. Không thao tác, xuất bản hoặc đặt đơn trên landing page đang chạy quảng cáo thật.** Điều tra từ inbox đã lưu và nguồn đọc được phép; thử nghiệm bằng fixture/QA riêng.
- Không tạo đơn mới để thay thế bằng chứng của đơn lỗi; không nhập tay hoặc dựng payload giả rồi gọi là Webcake giao lại.
- Không ép `state=accepted`, không sửa tổng doanh số trực tiếp, không bỏ blacklist/chống trùng/quyền để làm đơn qua.
- Không thay CPQC, công thức báo cáo, nguồn lịch sử, tỷ giá hoặc quyết định của đơn đã ghi nhận trong phạm vi sửa này.
- Không bật lại tiến trình lấy đơn bằng token đăng nhập để che lỗi webhook.
- Không đưa token, cookie, header, payload khách hàng, tên/số điện thoại/địa chỉ khách hoặc database vào Git/log công khai.
- Repository có nhiều thay đổi chưa commit từ công việc khác. Không reset, stash toàn bộ, ghi đè hoặc triển khai nguyên working tree. Xác minh bản thực chạy và đóng gói đúng phần cần sửa.

## 3. Những gì đã làm và kiểm chứng

### Giao diện/diagnosis đã cập nhật

| Mã nội bộ giữ nguyên | Nhãn hiện tại |
| --- | --- |
| `ads_lookup_invalid_data` | Chưa đọc được thông tin quảng cáo |
| `ads_identity_unverified` | Chưa xác định được người chạy quảng cáo |
| `book_selection_missing` | Chưa đọc được gói sách khách chọn |

Đã thêm nhãn cho lỗi radio Ads, tài khoản ngoài Team, mạng/timeout/quota/token/quyền Facebook. Lý do chưa biết dùng nhãn chung, không lộ mã nội bộ. Bộ lọc dùng cùng tên tiếng Việt. Badge dài xuống dòng, không đè nút xử lý.

Các file của đợt sửa thông báo:

- `apps/mrecrm/backend/crm_domain/webcake_review.py`: `review_diagnosis()`.
- `apps/mrerp/frontend/src/crm/UnifiedOrderReview.tsx`: dictionary nhãn, fallback và bộ lọc.
- `apps/mrerp/frontend/src/crm/unified-order-review.css`: cho badge xuống dòng.
- `apps/mrecrm/backend/crm_domain/test_webcake_blacklist.py`: `BlacklistTests.test_review_explains_ads_and_book_failures_without_processing_orders`.
- `apps/mrerp/frontend/e2e/review-conclusions.spec.ts`.
- `docs/product/crm-requirements.md`: mục thông báo Cần kiểm tra ngày 14/11.

Kiểm chứng của đợt này: 3 test backend tập trung đạt; E2E nhãn/bộ lọc/mở chi tiết/desktop/mobile đạt; TypeScript và diff check đạt. Test mới kiểm tra GET review không đổi inbox và không tạo Order/ReportOrder. **Đây không phải bằng chứng các đơn thật đã được khôi phục.**

Đã đăng nhập VPS, mở Cần kiểm tra, thấy đủ ba nhãn mới; mở một đơn thuộc `ads_lookup_invalid_data` thấy hướng dẫn mới. Không bấm retry/keep/confirm_price hoặc chấp nhận đơn thật.

### Mốc triển khai để tiếp tục kiểm tra

- Website: `https://crm.hdglab1131.online`.
- Backend được triển khai gần nhất trong đợt này: `mrecrm-vps:review-copy-20261114`, dựa trên `mrecrm-vps:product-repair-20261114`.
- Frontend: `mrerp-frontend:review-copy-20261114`, dựa trên `mrerp-frontend:ads-layout-20261114`.
- Chỉ recreate API CRM và frontend. Worker, Reader, Beat, ERP và databases giữ container ID; không migration.
- Artifact local: `tmp/review-copy-20261114/`; ảnh kiểm chứng: `tmp/review-copy-20261114/vps-review.jpg`.
- Bản sao cấu hình/CRM dump và gói deploy riêng: `/home/admin/mrerp-vps-test/review-copy-20261114/` trên VPS.
- Thư mục vận hành: `/home/admin/mrerp-vps-test`; script `./dc` dùng để gọi compose theo cấu hình hiện hành.

Các image/path trên là mốc bàn giao, **phải kiểm lại trạng thái thực chạy** vì có thể có đợt triển khai khác sau đó. Không chép secret từ cấu hình vào báo cáo. Không giả định worker đã chứa bản sửa nghiệp vụ của API; đợt này worker không cần đổi vì chỉ sửa diagnosis/UI.

## 4. Căn cứ code đã xác minh, chưa phải kết luận từng đơn

### A. `ads_lookup_invalid_data`

File `apps/mrecrm/backend/crm_domain/webcake_order_attribution.py`:

- `ids(payload)` đọc query từ `payload.location`.
- Ad ID từ `ad_id` / `utm_content`; Campaign ID từ `campaign_id` / `utm_id` / `utm_campaign`.
- Chỉ nhận chuỗi số cho ID. Các ID mâu thuẫn, query không đọc được, placeholder `{{...}}` hoặc giá trị sai ở trường ID bắt buộc có thể ném `MetaError('invalid_data')`.
- UTM text kiểu tên campaign/content có nhánh tương thích riêng; không được coi mọi UTM text là sai.
- `lookup()` kiểm kiểu response Reader, các trường `ad_id`, `campaign_id`, `account_id`, `campaign_name`, định dạng account và quan hệ ID yêu cầu/ID trả về.
- `prefetch_ads()` có cache batch. Cache lỗi có TTL 5 phút; cache thành công 1 giờ trong code hiện tại.
- `evaluate()` đổi `MetaError` thành `ads_lookup_` + mã lỗi.

**Cần phân biệt bằng chứng:** URL đơn sai/mâu thuẫn; Reader/Meta trả schema/ID khác; cache hoặc batch sai; hay lỗi version/config giữa API–worker–Reader. Chưa xác định nhánh cụ thể của từng đơn thật. Không kết luận khách điền sai mã Ads chỉ dựa tên lỗi.

### B. `ads_identity_unverified`

Cùng file, `references()` và `evaluate()`:

- Chỉ dùng tham chiếu nhân sự đúng Team và `webcake_eligible=True` từ context ERP.
- Ghép campaign qua `recognizable()`; deduplicate alias theo UUID.
- Lỗi khi không khớp duy nhất một UUID, hoặc `CampaignRecognition.history` ghi chủ nhân sự/Team khác với kết quả hiện tại.
- Nhánh tài khoản quảng cáo chưa nằm trong nguồn Team trả mã riêng `ads_account_outside_team`.
- Radio Ads chưa khớp trả mã riêng; Ads và radio khớp hai người khác nhau tạo cờ `ads_mismatch`, không phải mặc định cùng lỗi trên.

**Cần kiểm:** alias/mã campaign, context ERP/quyền và vị trí công việc, Team của account, lịch sử chuyển người, độ mới cache; tách lỗi dữ liệu tham chiếu khỏi xung đột thật. Không tự gán theo tên page/chủ tài khoản Webcake hoặc người thường gặp nhất.

### C. `book_selection_missing`

File `apps/mrecrm/backend/crm_domain/webcake_team_mapping.py`, `normalize_books()`:

```python
selected = selected_fields(payload)
choices = [(path, value) for path, value in selected
           if re.match(r'^\s*Buy\s+(?:\d+\s+Books?\b|Combo\s*[:(]?\s*\d+\s+Books?\b)', value, re.I)]
# ...
if not choices:
    result.update(reason='book_selection_missing', amount=None, shipping=None)
```

Nghĩa là không có giá trị đã chọn nào lọt qua bộ nhận diện hiện tại. **Không chứng minh khách chưa chọn combo.** Có thể trường không được gửi, `selected_fields()` không đọc cấu trúc đó, hoặc nhãn mua hợp lệ khác grammar.

Cần xem payload gốc đã lưu, đường dẫn trường được chọn, cấu trúc và giá trị thực; so với `webcake_form_mapping.selected_fields()`, `normalize()` và policy Team. Không quét nội dung toàn page hay dùng trường liên hệ để đoán gói mua. Không hard-code một `radio_input_N` là combo cho mọi form.

Quy tắc hiện có `edu-priced-selection-v2`: combo sách chọn rõ, đủ PHP/tiền hàng/ship có thể ghi nhận dù không có tên từng cuốn. Không tái áp yêu cầu tên từng cuốn để chặn doanh số; phân nhóm sản phẩm báo cáo chưa xác định là nghiệp vụ riêng.

## 5. Luồng và các điểm vào nên đọc

Thư mục backend cơ sở: `apps/mrecrm/backend/crm_domain/`.

| File | Vai trò |
| --- | --- |
| `webcake_webhook.py` | `receive`, `_receive`, `process_one`, `process_pending`, `retry_at`; lưu inbox và xử lý |
| `webcake_order_attribution.py` | ID nguồn, Reader/cache, bằng chứng Ads và chọn policy theo nhân sự |
| `webcake_attribution.py`, `campaign_identity.py`, `campaigns.py` | mã Ads và tham chiếu nhân sự/campaign |
| `webcake_form_mapping.py`, `webcake_team_mapping.py` | lựa chọn mua, combo, tiền tệ/giá/ship, policy Team |
| `webcake_review.py` | diagnosis, danh sách, endpoint thao tác có version và audit |
| `webcake_review_groups.py` | xung đột Ads/trùng cần duyệt nhóm và kiểm lại bằng chứng |
| `webcake_duplicates.py`, `webcake_blacklist.py` | chống trùng và blacklist |
| `webcake_reporting.py`, `webcake_sync.py`, `mkt_sales_display.py` | ghi báo cáo, phiên bản và policy hiển thị |
| `models.py` | inbox, delivery evidence, cache Ads, report order/binding, audit và khóa |
| `management/commands/recover_webcake_attribution.py` | công cụ phục hồi sẵn có; đọc scope/side effect trước khi dùng |
| `management/commands/process_webcake_webhooks.py` | worker hiện hành |
| `reader_client.py`; `apps/facebook-reader/` | lỗi transport, hợp đồng metadata Ads và hạn mức |

API hiện có (kiểm tra lại prefix cấu hình):

- `GET /api/v1/crm/webcake/review/`
- `POST /api/v1/crm/webcake/review/<uuid>/`: `retry`, `keep`, `exclude`, `confirm_price`, yêu cầu version và lý do.
- `/api/v1/crm/webcake/review/groups/`, `/batch/`, `/history/`.

`WebcakeReviewDetailView.post()` không cho sửa đơn accepted; `keep` chỉ dành cho trùng, không được dùng để bỏ qua lỗi Ads/nguồn. Retry chuyển về pending, **không đồng nghĩa đã ghi doanh số**.

`WebcakeWebhookInbox` lưu `payload`, `normalized`, `attribution`, `attribution_decision`, `payload_hash`, `config_hash`, `reason`, `state`, `review_version`, `attempts`, `next_attempt_at`, nguồn ngày và UUID Team/nhân sự. Unique constraint: **organization_id + page_id + display_id**. `WebcakeDeliveryEvidence` giữ các biến thể payload theo receipt/hash. Đọc đúng inbox này; không nhầm với bảng receipt của pilot thử cũ.

## 6. Quy trình điều tra và sửa đề nghị

1. Ghi phiên bản/image/config API, webhook worker, history worker, Reader. Lấy inventory read-only các đơn chờ theo ba mã và Team/ngày, UUID receipt, phạm vi nguồn. Không xuất thông tin khách vào tài liệu Git.
2. Chốt snapshot đối chiếu; webhook thật vẫn tới nên không so tổng ở hai thời điểm rồi kết luận chênh lệch do sửa. Ghi baseline các đơn đã accepted và số liệu theo ngày/nhân sự.
3. Với từng nhóm, truy vết từ payload → ID/selected fields → metadata/reference → normalized → state/reason → ReportOrder/Order. Lưu nguyên nhân cụ thể và căn cứ tại từng nhánh, không chỉ đếm reason code.
4. Đọc trực tiếp nguồn metadata nếu thật sự cần và được phép, giữ quota/cooldown; không mở rộng quyền hoặc xóa cache hàng loạt. Phân biệt dữ liệu không có với dữ liệu có nhưng parser/cache sai.
5. Tạo fixture giả cùng cấu trúc để tái hiện. Sửa logic chung theo bằng chứng, không hard-code mã đơn, page hoặc nhân sự. Giữ hành vi fail-closed với ID mâu thuẫn/quyền thiếu/nhân sự không xác định.
6. Kiểm thử trong PostgreSQL QA riêng, không credential tích hợp/worker ngoài ý muốn. Đối chiếu accepted trước/sau và đủ tình huống đồng thời.
7. Khi đủ căn cứ triển khai: backup DB/config trên VPS, đóng gói patch trên bản đang chạy; cập nhật đúng API/worker/Reader có thay logic. Health và version phải được xác minh, không chỉ build thành công.
8. Lập danh sách UUID chờ đủ điều kiện. Xử lý lại qua luồng nghiệp vụ hiện có, có audit/version; giữ người đã loại đơn và các xung đột thực sự. Không cập nhật trực tiếp tổng tiền hoặc gán accepted.
9. Kiểm chứng từng đơn đã phục hồi có một kết quả ghi nhận, đúng người/ngày, tiền hàng/ship/nguyên tệ/tỷ giá. Replay kỹ thuật phải không tăng số đơn/tiền; báo riêng replay kỹ thuật và Webcake thực sự giao lại.
10. Kiểm tra bảng tự cập nhật theo phiên bản, liên kết nguồn mở đúng đơn; bàn giao số đã phục hồi, còn giữ với nguyên nhân cụ thể và phạm vi chưa xác minh.

## 7. Quy tắc tiền và đối chiếu cần đặc biệt lưu ý

- EDU đã chốt doanh số nguồn gồm **tiền hàng + ship**; mẫu PHP quy đổi 398 VND/PHP theo cấu hình đã áp dụng. Đọc policy hiệu lực theo đơn/ngày; không nhân cứng lại hoặc thay giá lịch sử.
- Chi tiết giữ PHP, bảng báo cáo VND; dùng Decimal, combo tính một đơn, không nhân theo số cuốn.
- **Có policy mới hơn trong repo**: `docs/decisions/0075-mkt-viewer-sales-display.md` cập nhật 14/11 quy định Tổng hợp MKT hiển thị 90% cho mọi người, kể cả admin. Đây là lớp hiển thị, không phải sửa giá nguồn. Xác minh bản thực chạy và giữ nguyên policy này; không kết luận mất tiền khi so thẳng MKT với doanh số nguồn/sản phẩm.
- Không tự thêm/loại hệ số 0,9 hoặc 0,95 trong đợt sửa đơn. Nếu tài liệu/runtime mâu thuẫn, báo rõ trước khi đổi nghiệp vụ.
- Chống trùng khác mã phải có cùng số điện thoại và cùng sản phẩm theo phạm vi hiện hành. Không giữ mọi đơn chỉ vì cùng điện thoại nhưng sản phẩm khác; không đồng nhất combo chung chung thành cùng sản phẩm. Không bỏ blacklist.
- Lỗi thiếu thông tin sản phẩm báo cáo không tự cho phép mất doanh số của combo đã đủ điều kiện; đọc ADR-0073 và code hiện hành để tách đúng hai lớp.

## 8. Kiểm thử cần đạt cho bản sửa nghiệp vụ

- ID đúng/sai/mâu thuẫn, UTM text hợp lệ, placeholder; batch/single Reader, cache lỗi hết hạn, lỗi tạm thời phục hồi; không tự rơi về radio khi có ID sai.
- Ads hợp lệ/radio hợp lệ/cùng người/khác người, alias trùng, campaign chuyển người, khác Team, nhân sự khóa/nghỉ việc/không còn đủ điều kiện.
- Payload thật được khử dữ liệu cá nhân: nested fields/giá trị đã chọn/nhãn combo biến thể; lựa chọn thiếu, nhiều lựa chọn, tiền tệ mâu thuẫn, ship 0 rõ ràng và ship chưa biết.
- Combo 699 PHP + 80 PHP ship; combo 1199 PHP miễn ship; không bắt đủ tên từng cuốn khi quy tắc EDU cho phép.
- Blacklist/trùng xuyên page, đơn bị loại thủ công không tự mở lại; accepted không đổi toàn bộ trường nghiệp vụ.
- Retry đơn chờ sau sửa, webhook replay, worker replay/restart, hai lượt đồng thời trên PostgreSQL: một inbox/Order/khoản báo cáo theo định danh nguồn, không cộng hai lần.
- Quyền API allowed/thiếu quyền/ngoài Team/redaction/tài khoản vô hiệu; không lộ payload trong log.
- Nguồn → report → Tổng hợp MKT theo policy hiện hành; CPQC và các đơn đã accepted không đổi; tự cập nhật UI không cần làm mới.

Các bộ test hiện có để mở rộng: `test_webcake_order_attribution.py`, `test_webcake_ads_batch.py`, `test_webcake_team_mapping.py`, `test_webcake_form_mapping.py`, `test_webcake_webhook.py`, `test_webcake_blacklist.py`, `test_webcake_reporting.py`, `test_webcake_attribution_history.py` và E2E `review-conclusions.spec.ts`.

Chạy theo hướng dẫn QA trong repo; không dùng database thật làm test runner. Trước commit chạy `python scripts/check_docs.py` và `git diff --check`. Đợt trước docs checker có lỗi whitespace ở artifact E2E cũ; kiểm tra lại và báo đúng phạm vi, không nói toàn repo đạt nếu chưa đạt.

## 9. Tài liệu liên quan

- `docs/product/crm-requirements.md`
- `docs/architecture/crm-contract.md`
- `docs/architecture/crm-authorization-matrix.md`
- `docs/architecture/facebook-reader-contract.md`
- `docs/decisions/0064-webcake-form-pilot.md`
- `docs/decisions/0066-webcake-file-blacklist.md`
- `docs/decisions/0068-webcake-employee-connections.md`
- `docs/decisions/0073-product-reporting-references.md`
- `docs/decisions/0074-webcake-order-ads-attribution.md`
- `docs/decisions/0075-mkt-viewer-sales-display.md`
- `docs/operations/webcake-test.md`, `docs/operations/webcake-blacklist.md`
- `docs/archive/testing/webcake-ads-attribution-qa-20261111.md`
- `docs/archive/testing/product-mapping-repair-20261114.md`

## 10. Kết quả bàn giao mong đợi từ Claude Code

1. Bảng nguyên nhân thật theo nhóm lỗi, có nhánh code và bằng chứng, tách đã chứng minh/chưa xác minh.
2. Bản sửa chung và kiểm thử chống tái phát, không chỉ thay tên lỗi.
3. Đối chiếu các đơn chờ đã phục hồi: đúng UUID nhân sự/ngày, số đơn, tiền nguồn/ship/tỷ giá/tiền báo cáo; phát lại không tăng.
4. Bằng chứng đơn đã accepted trước đó và CPQC không đổi; báo riêng đơn mới tới trong thời gian xử lý.
5. Danh sách còn chờ với lý do cụ thể; không tuyên bố thành công bằng cách cưỡng ép dữ liệu hoặc bỏ kiểm tra.

**Hiện tại chưa có bảng nguyên nhân thật cấp từng đơn, chưa có kết quả phục hồi của đợt này. Bắt đầu bằng điều tra read-only, không chạy retry hàng loạt.**
