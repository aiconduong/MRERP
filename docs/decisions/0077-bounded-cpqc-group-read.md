# ADR-0077 — Gộp đọc CPQC trong một lượt kiểm quyền có giới hạn

- Status: `Accepted`
- Date: `2026-11-13`
- Bổ sung: [ADR-0078](0078-cpqc-request-budget.md) thay kiểm quyền đầu/cuối nhóm bằng đầu/cuối lượt khi bật `FACEBOOK_CPQC_RUN_READ=1`.
- Approval: Người dùng yêu cầu triển khai giảm kiểm quyền và metadata lặp, giữ nguyên quyền, đủ dữ liệu, không ảnh hưởng luồng khác và đo bằng dữ liệu thật.

## Quyết định

Bổ sung GET mTLS cố định `cost-group`, tối đa 3 tài khoản duy nhất cùng nguồn và kỳ tháng hiện tại. Reader xác minh ads_read trước và sau toàn lượt; mỗi tài khoản đọc metadata một lần và đọc hết trang Insights. Chỉ nhận accounts/from/to/revision, không nhận fields, metric, cursor, URL hoặc method tự do. Metadata giữ ID, tên, currency và timezone để xác minh đơn vị tiền/kỳ; Insights giữ các trường CPQC hiện có, không thêm conversion.

Thay kiểm quyền theo tài khoản/trang trong phần thu thập của ADR-0063 bằng kiểm quyền đầu/cuối nhóm nhỏ. Đây không phải cache quyền giữa các request hoặc giữa các lượt. Mỗi Graph GET vẫn được Meta kiểm quyền tài khoản. Token/source revision được kiểm giữa các trang, tài khoản và cuối lượt; thu hồi quyền hoặc đổi nguồn hủy kết quả cả nhóm. Giữ nguyên mTLS, credential boundary, pacing, cooldown và Retry-After.

Worker chỉ bật nhóm cho selective slot/full/daily_audit/history_audit bằng `FACEBOOK_CPQC_GROUP_READ=1`; chọn tối đa 3 tài khoản mới cùng priority/kỳ. Không đổi cơ chế ưu tiên/luân phiên, phạm vi tài khoản hoặc lịch. Reload nhân sự, full Campaign, Ads identity và Webcake giữ đường cũ. Lượt lỗi thử lại từng tài khoản; không mất checkpoint đã công bố. Pause có hiệu lực sau request nhóm đang chạy, tối đa thời hạn reader 500 giây; không khởi động nhóm tiếp theo khi đã pause.

Giữ kiểm tra metadata, currency, timezone, ngày, duplicate, số tiền Decimal và giới hạn dữ liệu tại CRM. Account malformed không được trả các trang đã đọc một phần. Permission/token/revision/rate-limit/timeout hủy toàn nhóm; bản đã công bố giữ nguyên. Kết quả nhóm chỉ được dùng ngay cho đúng job/account/kỳ/revision. Giữ nguyên kiểm quyền ERP, scope và kiểm quyền nguồn trước/sau transaction công bố.

## Giới hạn và rollback

Reader tối đa 500 giây, dành 70 giây cuối cho kiểm quyền; tối đa 7 MiB dữ liệu dòng và giới hạn trang/dòng hiện hữu. Vượt ngân sách nhóm trả timeout có thể thử lại, không gắn invalid_data rồi bỏ qua nguồn hợp lệ. Các nhóm lớn hoặc quota cao retry từng tài khoản theo cơ chế cũ. Không tăng concurrency hoặc rút ngắn quota wait. Cải thiện đo trên một nhóm không được suy rộng thành cam kết thời gian cho toàn Team.

Tắt flag hoặc quay lại worker image trước để dùng operation cũ; reader mới tương thích operation cũ. Khi rollback cả reader, dừng worker an toàn trước. Không restore DB, đổi credential/quyền hoặc bật local collector.

## Kiểm chứng

Kiểm thử reader: whitelist, mTLS, quyền đầu/cuối, token revision đổi, pagination/cursor lặp, sai account/currency, lỗi không trả dữ liệu một phần, cooldown. Kiểm thử CRM: đúng số tiền, giữ validation, lỗi nhóm, tạm dừng, retry riêng, revision, scope và publication cũ. Bằng chứng triển khai và đo thật được ghi tại [QA nhóm CPQC](../archive/testing/cpqc-group-read-20261113.md).
