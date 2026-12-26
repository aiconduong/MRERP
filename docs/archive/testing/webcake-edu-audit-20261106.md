# Rà soát Webcake → CRM EDU — 06/11/2026

## Phạm vi và kết luận

Theo yêu cầu mới nhất, chỉ rà soát/kiểm thử: không sửa ứng dụng, không deploy, không đổi cấu hình hoặc quyết định đơn thật; không đặt đơn trên Webcake. CRM sở hữu inbox/Order/doanh số, MRERP cung cấp quyền và UUID nhân sự. Chuẩn nghiệp vụ hiện hành: [ADR-0068](../../decisions/0068-webcake-employee-connections.md), [contract CRM](../../architecture/crm-contract.md), [vận hành](../../operations/webcake-test.md).

**Chưa đạt mục tiêu vận hành tự động không cần can thiệp kỹ thuật cho từng đơn.** Luồng bình thường đúng; có lỗi xử lý nghi trùng và khoảng trống phục hồi/tiếp nhận. Không sửa các vấn đề dưới đây trong đợt này.

## Bằng chứng mới

- Backend và webhook worker đang chạy cùng image `sha256:ed7bc789aa0e7b644fb433da95fef48b2787074ae138bacb90e254a26f566bfb`.
- Chạy tám module: `test_webcake_webhook`, `test_webcake_dynamic`, `test_webcake_setup`, `test_webcake_team_mapping`, `test_webcake_form_mapping`, `test_webcake_blacklist`, `test_webcake_connections`, `test_webcake_reporting`.
- SQLite QA không mạng: 103 ca, 99 đạt và 4 bỏ qua vì cần khóa PostgreSQL. PostgreSQL QA riêng: **103/103 đạt**, không bỏ qua; 6,480 giây là thời gian bộ test, không phải tốc độ Webcake thực.
- Bài rà soát bổ sung dùng image đang chạy, DB `test_webcake_audit_probes_20261106` trên container PostgreSQL QA riêng; DB test được dọn sau chạy. Không có secret/khách thật trong fixture; chỉ giả lập quyền ERP hợp lệ và file Team của fixture, không gọi ERP/Webcake thật.
- 8 nhân sự cùng Team, mỗi người 3 page động, mỗi page 3 lựa chọn sách, mỗi đơn gửi hai lần: **144 lần giao → 72 inbox → 72 đơn accepted → 72 Order**, đúng người. Tổng **62.328 PHP = 25.186.744,8 VND**, ship tách riêng. Mỗi người 9 đơn/7.791 PHP. Phiên bản báo cáo đổi khi công bố và giữ nguyên khi xử lý lại; CPQC mẫu giữ nguyên.
- Bốn bài bổ sung: một đạt, **ba không đạt** theo kỳ vọng tự phục hồi/nhóm nghi trùng. Script tái hiện chỉ phục vụ QA: `tmp/webcake-audit-20261106/audit_tests.py` (không đưa vào ứng dụng).

Lệnh tương đương: chạy `python manage.py test` với tám module nêu trên, sau đó `python manage.py test audit_tests.AuditFlow --noinput`. Dùng `CRM_ENV=test`, host PostgreSQL QA, database riêng; tuyệt đối không trỏ DB CRM đang dùng. File probe được mount chỉ đọc tại `/audit`, `PYTHONPATH=/audit`.

## Phát hiện và nguyên nhân

| Mức | Kết luận | Bằng chứng / nguyên nhân | Tác động |
|---|---|---|---|
| P1 | Hạn mức đầu nhận không phù hợp bật nhiều người đồng thời | Cấu hình gateway đang chạy vẫn `rate=30r/m`, `burst=5`, khóa theo `$binary_remote_addr`. [Bài tải 05/11](../../testing/webcake-load-qa-20261105.md) đo 6 nhận/94 HTTP 429; đợt này xác minh cấu hình thực, không chạy lại tải public. | 429 xảy ra trước inbox. Chưa chứng minh Webcake giao lại nên không thể cam kết không bỏ sót đầu cuối. |
| P1 | Lỗi đã tái hiện: nhóm nghi trùng phụ thuộc thứ tự xử lý | Hai đơn cùng SĐT/ngày đang pending: đơn có tựa sách vào trước, combo không tên vào sau. Kết quả một accepted, một suspected_duplicate; kỳ vọng cả nhóm mới chờ kiểm tra. `webcake_review.gate` đọc `other.normalized.product_unidentified`, nhưng đơn còn lại chưa được worker chuẩn hóa. | Quyết định chấp nhận phụ thuộc thứ tự worker, không chỉ nghiệp vụ. Không kết luận đang có hai khoản doanh số bị cộng trùng. |
| P1 | Khoảng trống tự phục hồi: file Team tạm lỗi rồi phục hồi | `process_one` xóa `next_attempt_at`, gặp `team_mapping_unavailable` thì lưu và return, không đặt lịch lại. Probe phục hồi mapping rồi chạy worker: đơn vẫn pending/no next retry. | Lỗi kỹ thuật đã hết nhưng đơn không tự tiếp tục; cần thao tác xử lý lại. |
| P2 | Giới hạn retry ERP chưa có đường phục hồi tự động sau khi hết lượt | Sau sáu lỗi timeout, `erp_unavailable`, attempts=6, next_attempt_at=null. ERP giả lập phục hồi và worker chạy lại vẫn pending. Đây là giới hạn được viết có chủ đích, không phải retry mất ngẫu nhiên. | Chưa đáp ứng mục tiêu không cần can thiệp. Cần cơ chế phục hồi có kiểm soát/cảnh báo, không đơn giản retry vô hạn mất quyền. |
| P1 vận hành | URL public chưa ổn định | Compose dùng Quick Tunnel, không hostname cố định. Cấu hình Webcake ngoài hệ thống không tự thay khi tunnel có URL mới. | Deploy/restart đổi tunnel có thể đứt nhận đơn trước CRM. Chưa xác minh được cơ chế giao lại của Webcake. |
| P2 rủi ro | Một lỗi không dự kiến có thể cản các đơn sau trong batch | `process_pending` gọi `process_one` tuần tự, không bắt lỗi từng receipt; command bắt lỗi ở cấp cả batch và chỉ ghi `webcake_inbox_retry_required`. | Cần tái hiện với lỗi DB/binding cụ thể; chưa kết luận đang xảy ra trên dữ liệu thật. |

Điểm code cần đọc:

- [Receiver/worker](../../../apps/mrecrm/backend/crm_domain/webcake_webhook.py): `process_one` đặt lịch và phân loại lỗi; `process_pending` quét 20 inbox đến hạn.
- [Nghi trùng](../../../apps/mrecrm/backend/crm_domain/webcake_review.py): `identity`, `gate`, khóa theo khách/ngày và trạng thái chuẩn hóa của đơn khác.
- [Gateway](../../../config/webcake-test/default.conf): hạn mức IP và mã 429.
- [Worker loop](../../../apps/mrecrm/backend/crm_domain/management/commands/process_webcake_webhooks.py): bắt lỗi batch, ngủ một giây.
- [Frontend](../../../apps/mrerp/frontend/src/crm/CRMReportsWorkspace.tsx): poll phiên bản Webcake 2 giây khi bảng đang hiển thị, poll chung 30 giây; không phải cam kết thời gian đầu cuối.

## Kiểm tra local chỉ đọc

Truy vấn tổng hợp trong transaction `READ ONLY`, không xuất tên/SĐT/khóa/payload khách:

- Hai kết nối đang bật: LINHTX có 5 page, DIEPEDU có 1 page; cả hai policy dùng giờ Việt Nam và `books_php_v1`.
- Có một page legacy còn UTC nhưng `publish_enabled=false`; không quy nó là lỗi đang cộng sai ngày của page hoạt động.
- Inbox: 14 accepted; 8 pending không có lịch retry gồm 5 unsupported_currency, 1 missing_product_mapping, 1 suspected_duplicate, 1 currency_unverified. Đây có thể là đơn thử lịch sử/quyết định nghiệp vụ, **không tự xử lý lại hoặc coi tất cả là lỗi**.
- Không có unresolved delivery; không có report accepted thiếu Order hoặc hai report trỏ cùng Order.
- Ledger có 16 accepted: LINHTX 7 PHP + 8 VND, DIEPEDU 1 PHP. Chênh lệch số ledger/inbox không tự coi là mất/trùng vì có dữ liệu pull trước khi chuyển webhook.
- Mount cấu hình/Team và khóa backend vẫn tồn tại; worker đọc cấu hình nhưng không mount thư mục khóa cấp riêng. Không restart container để thử trên dữ liệu thật.

## Những phần đã được kiểm tra và giới hạn

Đã kiểm thử kỹ thuật: nhiều chủ/nhiều page, cùng mã đơn khác page, gửi lặp và khóa đồng thời PostgreSQL, giá combo/ship/PHP/VND, múi giờ, blacklist, phạm vi quyền, tài khoản không hợp lệ, page xung đột chủ, giữ lịch sử/cutover, version báo cáo.

Chưa nghiệm thu mới trong đợt này: POST từ 8 tài khoản Webcake thật, Webcake retry sau 429/401/5xx, mạng đứt trước ACK, kill/restart worker khi đang commit, tốc độ hiển thị browser dưới tải kéo dài. Bài 72 đơn gọi endpoint qua Django APIClient và phép báo cáo thật, không qua Internet/Nginx/React; không gọi đó là test tải hoặc E2E Webcake thật. Bằng chứng DIEPEDU POST thật trước đó nằm ở [QA setup](webcake-setup-20261106.md).

Tài liệu runbook vẫn còn các đoạn lịch sử nói về tab Kết nối Webcake, pull và VND-only dù luồng mới đã thay đổi; cần chỉnh tài liệu khi mở đợt sửa. Không dùng đoạn baseline cũ để kết luận tính năng đang chạy.

## Thứ tự xử lý đề xuất cho đợt sửa sau

1. Đầu nhận và độ bền đường truyền: hạn mức phù hợp nhiều người, endpoint ổn định, kiểm chứng giao lại thực tế/đối chiếu thiếu đơn. Không chỉ bỏ bảo vệ gateway.
2. Chuẩn hóa dữ liệu cần cho nghi trùng trước quyết định nhóm; kiểm thử hai thứ tự, nhiều worker, named/unnamed combo và xuyên page.
3. Phân biệt lỗi nghiệp vụ với lỗi phụ thuộc tạm thời; phục hồi file Team/ERP có kiểm soát, giới hạn và cảnh báo rõ. Không tự vượt blacklist, mất quyền hay quyết định kế toán.
4. Cách ly lỗi từng receipt và kiểm thử restart/DB failure trong QA; đối chiếu inbox → ledger → Order → báo cáo.
5. Nghiệm thu trên trang giả với nhiều tài khoản thực, đo nhận/xử lý/hiển thị; không công bố đạt chỉ vì unit test xanh.

Đây là báo cáo rà soát, không phải xác nhận đã sửa hoặc cho phép vận hành production.
