# Lịch sử Webcake theo Team — QA 10/11/2026

## Phạm vi và kết quả

Đã triển khai trên VPS: CRM API, frontend, worker lịch sử riêng, migration 0038. Nơi thao tác: Kết nối Webcake → Team → Lấy đơn lịch sử. API đọc credential server riêng; không bật polling 5 phút. Chỉ đọc snapshot kỳ đầu tháng Việt Nam tới lúc yêu cầu, kiểm quyền ERP, phân trang đủ trước khi cho nhập.

Lượt thật EDU ngày 10/11, kỳ 01–10/11: đọc 48/48 bản ghi API,15 page. Kết quả:31 đã có trong CRM;10 đã có đang chờ;2 đơn thử được ghim;4 đơn tênpageTEST cần xác minh;1 thiếu căn cứ giá/tiền tệ. Không có đơn mới đủ điều kiện nhập. Doanh số bổ sung từ lượt này = 0; không tuyên bố đầy đủ doanh số tháng.

4 đơn cần xác minh là #10,#23,#30,#33. Đơn #14 thiếu căn cứ giá/tiền tệ.10 đơn cũ đang chờ gồm 5 unsupported_currency,1 currency_unverified,1 missing_product_mapping,1 suspected_duplicate,2 nguồn staging chưa công bố. Các khoản này không tự bỏ qua kiểm tra để cộng doanh số. Không có SheetDay EDU tháng 11 trên VPS tại lúc kiểm tra.2 đơn thử #2/#3 có ngoại lệ lịch sử từ trước; giữ số cũ, không cộng lại.

API lịch sử chưa trả đơn của một số page trong registry, trong đó Green Healing For Kitchen – Việt Edu88 và Bếp nhà xanh (registry có hoạt động mới trong lúc kiểm tra). Chưa xác minh đủ quyền/phạm vi lịch sử cho các page này; không coi số 48 là toàn bộ đơn thật EDU. Credential dùng phiên Webcake hiện có, chưa có refresh được xác minh.

## Bằng chứng kiểm thử

- PostgreSQL QA tách biệt:13 test lịch sử đạt; regression liên quan 130 test đạt trước bổ sung 2 case cuối, sau đó toàn bộ13 test lịch sử chạy lại đạt.
- Kiểm thử: replay đơn, source UUID và page/display ID, webhook đã nhận,Sheet 0 và Sheet xuất hiện sau preview, TEST/QA, ngoài Team, quyền/ERP lỗi, cấu hình đổi, phân trang bị lỗi/trùng, đầu tháng/năm nhuận, nghi trùng khách.
- Playwright 3 test đạt: scan→preview→importfixture→khoản bị giữ, desktop 1360/mobile 390 không tràn ngang; Team/API/phân bổ và quyền chỉ đọc.
- Frontend build production đạt; lint không lỗi, còn warning effect hiện có ở WebcakeWorkspace. OpenAPI validate, migrationcheck, docschecker vàdiffcheck đạt.
- Deploy backup CRM trước migration; hash 9 bảng nghiệp vụ trước/sau triển khai bằng nhau. Worker/beat/reader Facebook không restart. Mạng egress riêng worker lịch sử, không mount credential này vào worker webhook. Lượt đầu vướng mạng nội bộ; đã sửa mạng riêng và resume quét đủ 48.
- UI production xác nhận hiển thị các nhóm kết quả thật, không có nút nhập khi 0 eligible. Không gửi đơn giả hoặc đổi giá/nhân sự/Sheet trong nghiệm thu.

Artifacts ngoàiGit: `tmp/webcake-history-*.log`, `tmp/webcake-history-deploy/verify.log`, bản nguồn riêng tư trong config-private/evidence. Không ghi credential hoặc PII khách vào tài liệu. Screenshot fixture desktop/mobile nằm ở frontend/.impeccable/review.

Đối chiếu sau quét: Order 100, OrderLine 102, SheetDay 16, WebcakeSourceOrder 43, WebcakeReportOrder 40, CpqcPolicy 4; số lượng và hash từng bảng giữ nguyên so với sau deploy. API/frontend healthy; hai worker Webcake restart=0 và restart policy unless-stopped.
