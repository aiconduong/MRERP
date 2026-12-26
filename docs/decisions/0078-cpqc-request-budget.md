# ADR-0078: Giảm request và thời gian chờ khi thu thập CPQC

- Status: `Accepted` cho Option B (đã triển khai VPS 13/11/2026); Option C vẫn `Proposed`
- Date: `2026-11-13`
- Deciders: Người dùng duyệt Option B ngày 13/11/2026
- Related source of truth: [contract reader](../architecture/facebook-reader-contract.md), [vận hành Facebook VPS](../operations/facebook-vps.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Dựa trên [số đo VPS ngày 13/11](../archive/testing/cpqc-pacing-measure-20261113.md). Người dùng duyệt Option B, gồm kiểm quyền đầu/cuối lượt thay cho đầu/cuối nhóm của ADR-0077. Chưa code, chưa triển khai. Option C chờ số đo usage.

## Context

Apps Script của Leader gọi thẳng Insights cho mỗi tài khoản, chờ 0,1 giây mỗi trang và hoàn tất khoảng 101 tài khoản trong vài phút. CRM cùng loại dữ liệu nhưng một slot 34 tài khoản mất 16–38 phút.

Số đo 72 giờ trên VPS cho thấy:

- 95% thời gian là chờ pacer Reader tự đặt: trung bình 10,44 giây chờ mỗi request, so với 0,52 giây HTTP thực.
- Một nửa số request là `me/permissions`; ở đường đọc đơn, mỗi tài khoản tốn 4 request, chỉ 1 request là Insights.
- Meta không trả rate-limit lần nào. Pacer lên 15 giây ở 96/148 lượt vì header usage ≥ 60%, nhưng không ghi lại header hay giá trị nào gây ra.
- Các lượt kiểm tra nền chạy sát slot: 30 lượt `daily_audit` từ 00:00 đến 01:53 đẩy pacer lên 15–30 giây, slot 02:00 vì vậy mất 37,6 phút thay vì 16 phút.

**Đã chốt, không đổi trong ADR này:** token chỉ ở Reader; whitelist endpoint/field; chỉ tháng hiện tại; đọc đủ trang; Decimal; kiểm ERP scope và kiểm quyền nguồn trước/sau transaction công bố; Retry-After, `estimated_time_to_regain_access` và cooldown khi Meta báo hạn mức; một nơi chạy lịch là VPS.

**Không sao chép từ Apps Script:** danh sách tài khoản cố định, chỉ VIT, xóa dữ liệu trước khi lấy, `parseFloat`, token trong URL, bỏ qua lỗi quyền.

## Decision drivers

- Số CPQC mới cần lên báo cáo nhanh, gần với nhịp của Apps Script.
- Không tăng rủi ro Meta khóa hạn mức hoặc ảnh hưởng xác minh Ads cho đơn Webcake dùng chung Reader.
- Không nới quyền: tài khoản bị thu hồi quyền vẫn phải dừng trước khi công bố.
- Thay đổi nhỏ, rollback bằng cờ, không migration.

## Options considered

### Option A — Giữ nguyên, chỉ dựa vào đọc nhóm 3 (ADR-0077)

Ước tính slot 34 tài khoản còn khoảng 92 request; vẫn khoảng 8 phút ở mức chờ 5 giây, 23 phút ở mức 15 giây. Không xử lý nguyên nhân pacer lên 15 giây.

### Option B — Giảm request trong một lượt, giữ nguyên chính sách chờ

1. **Kiểm quyền theo lượt:** `ads_read` kiểm một lần khi lượt theo lịch bắt đầu và một lần trước công bố, thay cho đầu/cuối mỗi nhóm. Mỗi Graph GET vẫn bị Meta kiểm quyền tài khoản (403/190 hủy job); source revision vẫn kiểm giữa các trang và trước công bố.
2. **Metadata theo lượt:** lấy `id,name,currency,timezone_name` của tất cả tài khoản bằng `me/adaccounts` có phân trang (đã nằm trong whitelist) một lần mỗi lượt, đối chiếu với `CampaignAccount`; từng dòng Insights tiếp tục đối chiếu `account_currency`. Tài khoản lệch currency/timezone thì dừng tài khoản đó.
3. **Tách lịch kiểm tra nền khỏi slot:** `daily_audit`/`history_audit` không bắt đầu trong khoảng trước slot (ví dụ 30 phút) và nhường slot khi đang chạy. Không bỏ các lượt kiểm tra.
4. **Ghi telemetry usage:** log số tổng (không ID tài khoản) của `call_count`, `total_time`, `total_cputime`, `acc_id_util_pct` lớn nhất theo từng header khi pacer đổi mức.

Ước tính slot 34 tài khoản: 136 → khoảng 38 request (2 kiểm quyền, 1–2 metadata, 34 Insights), khoảng 3 phút ở mức 5 giây, 10 phút ở mức 15 giây.

### Option C — Option B, thêm hạ sàn chờ khi usage thấp

Sau khi có telemetry của B4 cho thấy usage thực tế, thêm bậc dưới mức 5 giây (ví dụ 1 giây khi mọi header < 30%). Giữ các bậc 15/30/60 giây, Retry-After và regain. Ước tính slot 34 tài khoản còn khoảng 1 phút khi usage thấp.

Rủi ro: tăng usage làm pacer lên bậc cao nhanh hơn; nếu Apps Script cũ còn chạy trên cùng tài khoản quảng cáo, hai bên tranh nhau hạn mức. Vì vậy không đổi bậc trước khi có số đo usage.

## Decision

Làm Option B, đo lại slot thật, rồi mới quyết định Option C bằng một bổ sung riêng cho ADR này.

## Chưa quyết định

- Khoảng cấm kiểm tra nền trước slot.
- Apps Script cũ của Leader còn chạy hay đã tắt; nếu còn, có tắt sau khi CRM đạt nhịp tương đương không.
- Có tách hạn mức chờ riêng cho xác minh Ads cho đơn Webcake hay không; hiện chưa đo được phần quota của luồng này.

## Consequences

- Kiểm quyền thưa hơn trong một lượt: thu hồi quyền giữa lượt được phát hiện qua lỗi của GET kế tiếp hoặc kiểm quyền trước công bố, không qua `me/permissions` sau mỗi nhóm.
- Thay đổi contract Reader: thêm operation metadata theo lượt hoặc mở rộng `cost-group`; cập nhật [contract reader](../architecture/facebook-reader-contract.md) khi được duyệt.

## Migration/rollback

Không migration. Bật bằng cờ worker riêng; tắt cờ quay về đọc nhóm của ADR-0077. Reader mới phải tương thích operation cũ.

## Hiện thực local — 13/11/2026

- Reader: `cost_run.py`, operation `cost-run`, tham số `run` cho `cost-group`, log `meta_usage` trong pacer.
- CRM: `cost_group.py` giữ **một phiên cho mỗi lượt thu thập** (khóa source revision + collection), không dùng chung giữa các lượt; Reader trả `run` thì bắt đầu đúng một phiên mới, mất phiên lần nữa thì job lỗi có thể thử lại và lần sau đi đường cũ. Reader cũ chưa có `cost-run` thì nhóm quay về đọc ADR-0077, tài khoản lẻ quay về đường đơn cũ, không chặn lượt. `audit_quiet_until` trong `selective_sync.py` dùng cho cả tạo lượt audit và điểm nhường trong `campaign_collection.step`.
- Cờ `FACEBOOK_CPQC_RUN_READ` (mặc định tắt), `FACEBOOK_AUDIT_QUIET_MINUTES` (mặc định 30). Trên VPS chỉ `crm-worker` (Celery, concurrency 1) chạy cả tạo lượt và thu thập; worker Webcake không dùng Celery.

### Đo request bằng code thật

Harness `test_cost_run_requests.py` chạy CRM worker thật nối với Reader thật, chỉ giả lập và đếm tầng mạng Graph; cùng cấu hình VPS `FACEBOOK_COMBINED_READ=1`. Slot 34 tài khoản, 2 ngày:

| Chế độ | Kiểm quyền | Danh sách tài khoản | Metadata | Insights | Tổng |
|---|---:|---:|---:|---:|---:|
| Đọc đơn (trước 10:17 ngày 13/11) | 68 | 0 | 34 | 34 | **136** |
| Đọc nhóm 3, ADR-0077 (đang chạy) | 24 | 0 | 34 | 34 | **92** |
| Phiên lượt, ADR-0078 | 1 | 1 | 0 | 34 | **36** |

Chế độ đọc đơn khớp đúng số đo VPS slot 09:00 (136 request, 68 kiểm quyền), dùng làm hiệu chuẩn. Tiền từng tài khoản giống nhau ở cả ba chế độ. Kịch bản lỗi: Reader khởi động lại giữa lượt 38 request, đủ 34 tài khoản; quyền bị thu hồi sau 10 tài khoản thì lượt bị chặn `permission` sau 13 request; Reader cũ 92 request như ADR-0077; lượt thứ hai tự mở phiên riêng.

Thời gian chờ ước tính từ số request: khoảng 3 phút ở mức 5 giây, 9 phút ở mức 15 giây. Chưa đo trên VPS.

### Kết quả test

- Reader 60/60, gồm bộ mTLS chạy bằng chứng thư tạm cục bộ.
- CRM các bộ CPQC liên quan đạt; toàn bộ `crm_domain` 892 test: 887 đạt hoặc bỏ qua (32 bỏ qua cần PostgreSQL), 5 lỗi có sẵn không liên quan: 3 do giới hạn SQLite (Decimal, khóa bảng), `test_named_product_daily_ratio...` đã ghi fail từ QA 12/11, `test_matching_report_uses_certificate...` ở đối soát doanh số. Không test nào trong số đó bật cờ mới; khi cờ tắt, đường code giống trước.
- Bản local trên đã được đóng gói và triển khai, xem mục dưới.

### Rủi ro đã rà

- Thu hồi quyền một tài khoản giữa lượt: Insights trả 403, nhóm lỗi `permission`, lượt bị chặn như trước; số đã công bố giữ nguyên, công bố vẫn kiểm quyền lại.
- Thu hồi toàn token: GET kế tiếp trả 190/403; kiểm quyền trước công bố chặn phần đã đọc.
- Thứ tự triển khai sai (worker trước Reader): có đường lui, không chặn lượt; vẫn nên thay Reader trước.
- Phiên quá 28 phút: worker tự mở phiên mới, thêm 2–3 request.
- Lượt audit dừng trong khoảng cấm: không mất checkpoint; đến giờ slot, tick hiện có hoãn lượt audit và tạo slot như trước.

## Triển khai VPS — 13/11/2026

Chuyển đổi lúc 14:47 ngày 13/11: Reader `mrerp-facebook-reader:cpqc-run-r10-20261113`, worker `mrecrm-vps:facebook-run-20261113` (`FACEBOOK_CPQC_GROUP_READ=1`, `FACEBOOK_CPQC_RUN_READ=1`, `FACEBOOK_AUDIT_QUIET_MINUTES=30`). Chỉ ghép thay đổi ADR-0078 lên file đang chạy, mỗi chỗ ghép khớp đúng một lần. Test trong image: Reader 53/53 gồm mTLS, CRM 137 (3 bỏ qua cần PostgreSQL). Backup CRM trước chuyển đổi; hậu kiểm: hash file, health, kết nối/tài khoản/lịch sử/lịch/số dòng CPQC không đổi, các container khác giữ nguyên ID; Order tăng 2 do đơn Webcake thật trong lúc chuyển. Rollback: đưa worker về `mrecrm-vps:facebook-group-20261113`.

### Kết quả 6 slot đầu (đo chỉ đọc 14/11 09:30)

| Slot | Tài khoản | Request | Kiểm quyền | Phút | Chờ pacer (giây) | HTTP (giây) | Mức chờ cao nhất |
|---|---:|---:|---:|---:|---:|---:|---:|
| 13/11 15:00 | 34 | 37 | 1 | 4,2 | 154 | 26 | 5 |
| 13/11 17:00 | 35 | 38 | 1 | 4,5 | 177 | 27 | 5 |
| 13/11 20:00 | 35 | 38 | 1 | 4,9 | 184 | 31 | 5 |
| 14/11 02:00 | 34 | 37 | 1 | 4,6 | 153 | 28 | 5 |
| 14/11 06:00 | 34 | 37 | 1 | 4,2 | 155 | 24 | 5 |
| 14/11 09:00 | 34 | 38 | 1 | 5,5 | 204 | 33 | 5 |

So với trước: slot 09:00 ngày 13/11 đọc đơn 136 request/16,1 phút; slot 13:00 đọc nhóm 84 request/8,4 phút. 335 job hoàn tất, không job lỗi, không lỗi `run`. 33 lượt `daily_audit` (00:00–00:30) dùng 237 request thay vì khoảng 16 request mỗi lượt trước đây; không lượt audit nào chạy trong 30 phút trước slot, slot 02:00 giữ mức chờ 5 giây (trước đây 15 giây, 37,6 phút).

Không có log `meta_usage` vì mức chờ không đổi khỏi 5 giây trong 20 giờ: usage Meta luôn dưới ngưỡng 60%. Telemetry hiện chỉ ghi khi đổi mức nên chưa có phần trăm thực tế để quyết định Option C.

Phát hiện ngoài phạm vi: trong 20 giờ Reader ghi 674 lỗi HTTP 400 code 100 từ luồng xác minh Ads của Webcake (kiểu truy vấn mở rộng bị Meta từ chối rồi mới quay về kiểu đơn giản), mỗi lỗi vẫn chiếm một lượt chờ pacer dùng chung với CPQC.

### Bổ sung 14/11 — truy vấn Ads mở rộng bị Meta từ chối

Theo yêu cầu người dùng, `ads-identities` nhớ trong bộ nhớ Reader 6 giờ khi Meta từ chối truy vấn Ad mở rộng kèm Campaign (code 100) mà truy vấn đơn giản của **cùng Ad** thành công; trong thời gian đó các đợt sau đi thẳng truy vấn đơn giản, hết hạn thì thử lại. Ad ID sai (cả hai truy vấn đều lỗi), rate-limit hoặc lỗi quyền không được ghi nhớ. Log `ads_expansion_unsupported` chỉ có số giây. Mục tiêu bỏ khoảng 674 request thừa/20 giờ khỏi pacer dùng chung. Test Reader 65/65 gồm mTLS local, 58/58 trong image. Triển khai 14/11/2026: Reader `mrerp-facebook-reader:cpqc-ads-r11-20261114`, worker giữ `facebook-run-20261113`; health, hash file và các container khác đạt; rollback về `cpqc-run-r10-20261113`. Chưa đo số lỗi 400 sau triển khai.

## Kiểm chứng khi triển khai

Test: thu hồi quyền giữa lượt, đổi source revision, lệch currency/timezone, tài khoản mới chưa có trong `me/adaccounts`, phân trang `me/adaccounts`, audit nhường slot, telemetry không chứa ID/token. Đo lại ít nhất 3 slot thật: số request, giây chờ, giây HTTP, mức chờ cao nhất; số dòng và tiền khớp đường cũ.
