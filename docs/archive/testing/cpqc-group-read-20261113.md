# Kiểm chứng tối ưu nhóm CPQC — 13/11/2026

Theo [ADR-0077](../../decisions/0077-bounded-cpqc-group-read.md). Đã triển khai reader và Facebook worker trên VPS, hoàn tất kiểm tra sau rollout.

## Kiểm thử

124 test CRM hoàn tất: 121 đạt, 3 test yêu cầu PostgreSQL được skip ở SQLite. Bao gồm nhóm mới, combined reader, campaign collection, selective publication, Campaign và employee CPQC. 43 test reader đạt trên image triển khai, gồm mTLS, cost-group, boundary, current-month, pacer và Ads identity. Container kiểm thử tắt mạng và dùng chứng thư giả riêng.

## Đo dữ liệu thật

Phép đo chỉ đọc, không ghi snapshot/report. Cùng 3 tài khoản, cùng kỳ một ngày đã kết thúc; đối chiếu toàn bộ account/campaign/date/spend/currency bằng Decimal. Không dùng dữ liệu giả để tính tốc độ. Bản chứng cứ có dữ liệu tài khoản chỉ lưu trong thư mục tmp riêng ngoài Git.

Ba lần mỗi cách, cùng 3 tài khoản và kỳ 12/11/2026, 17 dòng campaign/ngày; metadata, từng dòng và số tiền khớp toàn bộ giữa sáu lượt đọc.

| Chỉ số thu thập | Luồng cũ | Luồng nhóm |
|---|---:|---:|
| Lượt 1, giây | 55,327 | 35,422 |
| Lượt 2, giây | 72,112 | 37,829 |
| Lượt 3, giây | 55,476 | 52,384 |
| Trung bình, giây | 60,972 | 41,878 |
| Graph request mỗi lượt | 12 | 8 |
| Permission request mỗi lượt | 6 | 2 |

Thời gian trung bình giảm 31,32%; request giảm 33,33%; permission request giảm 66,67%. Mức chờ 5 giây và quota policy không đổi, không phát sinh retry trong mẫu. Reader vẫn chia sẻ hạn mức với Ads identity nên thời gian giữa các lượt có dao động. Mẫu này mỗi tài khoản một trang; giảm metadata lặp ở nhiều trang được kiểm bằng test pagination, không gán phần cải thiện số đo cho metadata vốn không lặp trong mẫu.

Đây là số đo phần thu thập, không gồm queue wait và transaction công bố, không đại diện thời gian toàn 129 tài khoản. Không thay lịch hoặc tự tạo thêm lượt toàn Team để benchmark. Kiểm quyền trước/sau công bố vẫn giữ nguyên.

Smoke dữ liệu thật sau bản reader cuối r9: 35,318 giây, 8 request/2 permission request, toàn bộ 17 dòng và metadata tiếp tục khớp baseline; không công bố dữ liệu probe. Worker pong, source revision, mTLS và lịch vẫn đạt. Lượt này là kiểm tra sau rollout, không thêm vào ba cặp benchmark ở bảng.

## Triển khai và bảo toàn luồng khác

- Reader cuối: `mrerp-facebook-reader:cpqc-group-r9-20261113`; Facebook worker: `mrecrm-vps:facebook-group-20261113`, bật `FACEBOOK_CPQC_GROUP_READ=1` trong image. Overlay tối thiểu từ đúng image đang chạy; worker giữ client nền riêng, không kéo thay đổi Ads identity của backend sang. Ba cặp benchmark dùng r8; r9 chỉ sửa nhánh vượt ngân sách nhóm thành timeout để retry từng tài khoản, giữ nguyên đường đọc thành công và số request. Test bổ sung xác minh dữ liệu nhóm lớn không bị bỏ qua.
- Sao lưu CRM và deploy config ngoài Git; dừng ấm worker, kiểm reader không còn request trước thay. Không migration hoặc sửa số liệu. Giữ volume pacing và credentials/TLS.
- Hash bốn file worker khớp manifest; worker trả pong, mTLS/permission status và source revision khớp. Kiểm network isolation đạt: CRM không có secret mount/Docker socket và không gọi Meta trực tiếp.
- Container ID của backend, frontend, beat, database và hai worker Webcake giữ nguyên. Tất cả service tiếp tục running, các healthcheck hiện hữu đạt. Lịch vẫn bật, mốc kế tiếp giữ 13:00 giờ Việt Nam.
- Cấu hình nguồn/tài khoản, source revision, hash lịch sử Sheet và số dòng CPQC/coverage không đổi. Không có job queued/running/ready sau rollout. Có thêm 2 đơn trong thời gian triển khai; audit xác nhận đúng 2 `webcake_reporting.publish` và 2 `webcake_webhook.processed`, là luồng Webcake tiếp tục chạy, không phải benchmark ghi đơn.
- Local Docker daemon không hoạt động tại thời điểm kiểm tra; không bật collector local.

Chứng cứ private: `tmp/cpqc-group-read-20261113/` và thư mục tương ứng trên VPS; không đưa account IDs, payload, backup hoặc secret vào Git. Không claim đã đo một đợt scheduled đầy đủ bằng worker mới; lịch tiếp theo sử dụng đường nhóm đã bật.

## Kiểm tra đóng gói

Image nền có một test cũ còn kỳ vọng conversion cho CPQC, trái với thay đổi cost-only đã triển khai trước task này. Dùng bộ test cost-only hiện hành trong container QA, không đổi hành vi production để chiều test cũ. Kết quả cuối 124 test CRM (121 đạt, 3 skip PostgreSQL) và 43 test reader đạt trên đúng image, mạng QA tắt. `check_docs.py` và `git diff --check` đạt.
