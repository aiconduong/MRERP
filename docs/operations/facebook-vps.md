# Đồng bộ Facebook trên VPS

Quyết định: [ADR-0072](../decisions/0072-facebook-sync-vps-single-owner.md).

## Cấu hình vận hành

- Dùng `compose.facebook-vps.yaml` sau các overlay production/2C4G; wrapper `dc` ở release VPS đã thêm overlay này.
- Reader dùng image có tag riêng qua `FACEBOOK_READER_VPS_IMAGE`; worker và beat ghim riêng bằng `FACEBOOK_CRM_VPS_IMAGE`. Khi chuyển ban đầu dùng image CRM của API; deploy API khác không tự thay collector đang chạy. Khi nâng worker, đối chiếu code/schema Facebook với API và cho tác vụ đang chạy dừng an toàn. Không deploy mã local chưa kiểm chứng vào image đang chạy.
- Runner `ops/vps/facebook_celery.py` chỉ cho beat phát hai lịch Facebook. Worker concurrency 1; giới hạn RAM worker 384MiB, beat 128MiB, reader 256MiB.
- Reader không có public port, chạy UID65532, filesystem chỉ đọc, drop capabilities; token chỉ mount vào reader. CRM API/worker dùng chứng thư client và mạng internal. Private source/TLS không đưa vào Git.
- Lịch selective chạy vào 03:00, 07:30, 08:00, 09:00, 10:00, 11:00, 13:30, 14:00, 15:00, 16:00, 17:00, 20:00, 23:50 theo Asia/Ho_Chi_Minh; chỉ lấy tháng hiện tại. Nhánh rà soát/checkpoint dùng logic có sẵn, không đổi tốc độ gọi Meta hay công thức CPQC.

## Một nơi chạy

Tối ưu nhóm CPQC theo [ADR-0077](../decisions/0077-bounded-cpqc-group-read.md): bật `FACEBOOK_CPQC_GROUP_READ=1` chỉ ở Facebook worker đã ghim phiên bản. Reader phải hỗ trợ cost-group trước khi bật worker. Thay worker và reader theo thứ tự dừng ấm collector, kiểm reader hết request, thay reader, khởi động worker; giữ volume pacing/credential/TLS. Không cần thay beat, database, backend, frontend hoặc Webcake. Kiểm chứng và phiên bản triển khai nằm ở [QA nhóm CPQC](../archive/testing/cpqc-group-read-20261113.md). Rollback worker trước reader, không đổi dữ liệu/quyền/lịch.

Phiên lượt CPQC theo [ADR-0078](../decisions/0078-cpqc-request-budget.md): bật `FACEBOOK_CPQC_RUN_READ=1` ở Facebook worker, cùng với `FACEBOOK_CPQC_GROUP_READ=1`, chỉ sau khi reader hỗ trợ `cost-run`. Cờ này cũng cho `daily_audit`/`history_audit` dừng ở ranh giới tài khoản và không tạo lượt mới trong `FACEBOOK_AUDIT_QUIET_MINUTES` phút trước slot (mặc định 30, giới hạn 0–120); đặt cùng biến ở mọi container chạy tác vụ lịch CPQC (kiểm compose hiện hành trước khi bật). Tắt cờ để quay về ADR-0077; reader mới vẫn phục vụ operation cũ. Đo slot bằng evidence `source_requests`/`source_pacing_seconds` và log `meta_usage`. Đang chạy: Reader `connection-r12-20261114` (từ 14/11/2026, thêm `source-info`; rollback về `cpqc-ads-r11-20261114`), worker `facebook-run-20261113` (từ 13/11/2026, rollback về `facebook-group-20261113`).

Local: lịch đã tắt qua `ScheduleView`, worker dừng ấm rồi reader dừng; restart policy của ba container là `no`. `compose.crm.yaml` đặt cả ba trong profile `facebook-local-recovery`, nên lệnh khởi động local thông thường không tạo lại chúng. Không bật profile này khi VPS còn đồng bộ.

Trước rollback: tắt lịch VPS, dừng beat, cho worker dừng an toàn rồi dừng reader; xác nhận không còn tác vụ đọc. Sao lưu và đối chiếu dữ liệu phát sinh trên VPS trước khi chọn tiếp tục tại local. Không tự restore database cũ hoặc bật hai nơi đồng thời.

## Kiểm chứng sau deploy

1. Sao lưu CRM và cấu hình Facebook trước thay đổi, lưu ngoài Git. Kiểm tra cấu hình nguồn, tài khoản, chính sách CPQC không đổi.
2. Kiểm tra reader xác nhận đúng source revision và fresh automation context đúng actor/Team. Chạy `scripts/check_reader_isolation.py` trong API và worker.
3. Xác nhận beat chỉ có hai lịch Facebook và một worker; local cả ba container đều dừng.
4. Theo dõi collection thật hoàn tất, `fetched_at`/`last_success_at` mới và evidence `source_total == stored_total`, `difference == 0`.
5. Đối chiếu tổng báo cáo, tổng đã phân bổ và chưa phân bổ. Coverage thiếu phải được ghi rõ; không coi chênh lệch 0 là đã phủ mọi tài khoản/ngày hoặc khớp Google Sheet.
6. Kiểm tra trang Quảng cáo nhận snapshot mới; dữ liệu đơn/Sheet và các dịch vụ Webcake vẫn hoạt động.

## Khôi phục lượt thủ công đang chờ lịch chọn lọc

- Lượt thủ công chỉ nhường mốc selective khi chính lịch đang quản lý lượt đó. Lượt thủ công của người khác phải tiếp tục thu thập; nếu cả hai cùng chờ nhau sẽ không có tác vụ nào tiến lên.
- Lịch có thể nhận lại lượt toàn kỳ bị mất liên kết chỉ khi cùng actor, revision, nguồn và phạm vi hiện tại; không có lease hoặc request đang chạy. Payload đã lấy được giữ nguyên khi nhường và tiếp tục. Không nhận lượt của actor khác.
- Lượt thủ công đủ nguồn vẫn đi qua thao tác công bố của chủ lượt với automation context hiện hành và kiểm tra nguồn trước/sau transaction. Không thay trạng thái bằng SQL để ép hoàn tất. Khi công bố xong, lịch tự động tiếp tục xử lý mốc đến hạn.
- `published_at` là mốc hoàn tất lượt của lịch hoặc lượt thủ công toàn Team mới hơn, cùng revision/nguồn và giao kỳ đang xem. Không lấy lượt nhân sự, tài khoản chưa đủ, trạng thái `ready` hoặc mốc `fetched_at` của tài khoản cũ nhất làm giờ hoàn tất Team. Đây không phải cam kết mọi tài khoản đều vừa được lấy lại ở cùng thời điểm.
- Kiểm thử hồi quy: `crm_domain.test_sync_handover_recovery`, `crm_domain.test_publication_timestamp.PublicationTimestampTests`; giao diện: `e2e/report-sync-time.spec.ts` và `e2e/product-report-reload.spec.ts`.

Lịch sử đơn hàng là nguồn riêng: trước khi nhập bù, phải xác minh workspace đọc lịch sử sở hữu các page đang phát webhook thật. `organization_id` do đầu nhận đóng dấu không chứng minh workspace nguồn. Không nhập các bản ghi thử, không lấy tổng báo cáo để tạo đơn, không đánh dấu đối soát đầy đủ khi chưa đọc được nguồn thật.

## Quay lại token trước (ADR-0088)

- Màn CPQC · Nguồn có nút "Quay lại token trước" khi máy chủ còn giữ token trước. Token đang dùng được giữ lại làm token trước, nên có thể đổi qua lại.
- Khôi phục bằng tay khi cần: trong thư mục bí mật của reader, file token trước nằm cạnh file token với hậu tố `.previous`. Không đọc nội dung ra màn hình hay log. Sau khi hoán đổi, vào màn CPQC bấm "Kiểm tra quyền" để CRM nhận phiên bản mới.
