# ADR-0063 — Giảm request lặp và đo thời gian Facebook reader

- Status: `Accepted`
- Date: `2026-11-03`
- Approval: Người dùng yêu cầu tối ưu lần gọi lặp, giữ hạn mức Facebook và đo đủ 17 tài khoản.

## Quyết định

Bổ sung 13/11/2026: [ADR-0077](0077-bounded-cpqc-group-read.md) thay phần kiểm quyền/metadata lặp trong thu thập CPQC scheduled bằng nhóm tối đa 3 tài khoản, kiểm quyền đầu/cuối nhóm và đọc hết trang. Quyền công bố, quota/pacing và các operation cũ bên dưới giữ nguyên.

Thêm operation mTLS cố định account-insights, chỉ gộp metadata của một account và trang Insights đầu tiên cùng kỳ tối đa 31 ngày. Không nhận URL, fields, method tùy ý hoặc cursor cho operation gộp. Một lần kiểm ads_read trước hai phép đọc cùng request; source revision kiểm đầu/cuối. CRM vẫn kiểm metadata/currency/timezone, đọc hết cursor, kiểm quyền sau thu thập và trước/sau công bố. Không cache quyền/token và không giảm kiểm quyền công bố. Endpoint cũ giữ tương thích; FACEBOOK_COMBINED_READ bật local, có thể tắt để rollback.

Pacer giữ các mức 5/15/30/60 giây theo usage, nhưng đo khoảng cách giữa các lần bắt đầu request thay vì cộng thêm một khoảng đầy đủ sau response. Waiter kiểm lại cooldown sau ngủ để không vượt backoff được thread khác ghi nhận. Retry-After và thời gian phục hồi Meta tính từ lúc nhận response, không rút ngắn. Numeric pacing state lưu trên volume reader để restart không reset budget; không chứa credential. Lần khởi tạo chưa có state chờ bảo thủ 60 giây; triển khai đầu dừng collector và kiểm retry_at trước chuyển.

Reader trả telemetry numeric: pacing, HTTP, retry, request, permission request và max interval. CRM lưu cùng evidence công bố/thu thập; không token, URL, raw body. Báo thời gian wall riêng với tổng phase có thể chồng lấn.

## Kiểm chứng

20 test reader qua gồm mTLS/mutation/field boundary, gộp đúng account, cursor giữ nguyên, quota/cooldown khi chờ và khôi phục sau restart. 118 test CRM trước bổ sung integration; 31 test focused gồm luồng gộp lấy đúng tiền, đổi currency bị chặn, thu hồi permission cuối không công bố. Nghiệm thu thật phải đủ 17 account cùng kỳ sau triển khai, có đối chiếu snapshot và Ads; không dùng test giả làm bằng chứng tốc độ.

Bằng chứng triển khai: [đo đủ 17 tài khoản](../archive/testing/reader-performance-20261103.md), 121 kiểm thử CRM và 20 kiểm thử reader qua.
