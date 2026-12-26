# QA Webcake blacklist — 04/11/2026

## Kết quả local

- Backup DB/config trước migration 0028; không reset dữ liệu. Backend/worker dùng file mount riêng, worker read-only. Pull vẫn exited.
- Tab `sdt`: 2.161 ô cột A; Decimal chuẩn hóa ô số nguyên; 1.995 số duy nhất, 166 dòng trùng, 0 dòng lỗi. Không dùng cột B đếm. Dữ liệu thật chỉ trong thư mục private.
- Trước/sau migration và projection: 4 accepted, 380.000 VND. Cả 4 có một Order tương ứng; không sửa giá/quyết định cũ.
- PostgreSQL QA riêng: 101 test hồi quy đã qua; sau bổ sung kiểm tra đồng thời/field redaction, chạy lại 31 test webhook/blacklist đều qua. TypeScript compile qua. Không dùng DB thật cho fixture giả.
- Phạm vi test: normalization, file hỏng/đọc lại, block/unblock/version/import preview, quyền CEO/Kế toán/Leader/Ads/Staff và thiếu phiên, context nhân sự vô hiệu, ngoài Team, PII redaction, group xuyên page, giữ/loại, replay, đồng thời cùng identity/nhóm, missing price và một Order khớp ledger.

## Webhook thật #008

- Người dùng đặt `TEST BLACKLIST LIVE`; POST tại `2026-11-04T09:04:09Z`, gateway 202, upstream 202, 0,036 giây.
- Trace `c9b38e31dc95cc90324f9190fa55d5be`; inbox `f6430d30-b5bd-4b53-941a-305f85075d81` nhận `09:04:09.978478Z`, xử lý `09:04:10.215464Z` (~0,237 giây).
- Giá Webcake gửi **10.000 VND**, ship 0. Không thay thành 350.000.
- Trùng nhóm với #006 (cùng số/sản phẩm/ngày), blacklist version 1. Pending `suspected_duplicate`; tổng giữ 4/380.000. UI hàng chờ đã hiện #008. Người dùng yêu cầu chờ xác minh với kế toán, chưa giữ/loại.
- Phát lại kỹ thuật payload đã nhận 2 lần: HTTP 200 duplicate=true, cùng receipt; 0,0644 và 0,0068 giây; receive_count=3; tổng vẫn 4/380.000. Đây là APIClient replay tại CRM, **không phải Webcake thực sự gửi lại**.

## Chưa nghiệm thu

Đơn mới không trùng tự tăng tiền/đơn sau policy, thời gian UI cập nhật xuyên suốt, retry thật từ Webcake, tải lớn và recovery delivery guarantee. Đơn #008 chứng minh đường nhận thật và giữ trùng, không thay bằng chứng cho nhánh accepted. Kiểm thử tự động accepted đã qua; chưa tuyên bố nhánh này nghiệm thu thực tế trong đợt này.
