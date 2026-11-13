# Kết luận hàng chờ và blacklist — 11/11/2026

## Phạm vi

Theo yêu cầu người dùng: nhãn kết luận rõ, blacklist gọn hơn, đơn mới bị blacklist hiển thị trong Cần kiểm tra và không cộng doanh số. Không thay quyết định đơn đã ghi nhận, không gọi Webcake hoặc Sheet/Apps Script.

- `suspected_duplicate` giữ mã tương thích API, hiển thị **Trùng số điện thoại**. Phạm vi đối chiếu sản phẩm/ngày hiện hành giữ nguyên; trùng số không đồng nghĩa khách không thể mua hai đơn riêng.
- Thiếu số thực sự: **Thiếu số điện thoại**. Giá trị có hai chữ số được mô tả đúng **Số điện thoại chỉ có 2 chữ số**, không gọi là thiếu hoặc âm thầm nới kiểm tra.
- `book_selection_missing`: **Chờ đọc lại lựa chọn mua**, giải thích lần xử lý trước chưa đọc được lựa chọn. Không tự chấp nhận hoặc thay tiền.
- Queue mặc định gồm pending và excluded với `phone_blacklisted`; số đếm Orders dùng cùng điều kiện. Blacklist vẫn loại khỏi tiền; accepted không bị đưa ngược lại queue.
- Dòng blacklist desktop 36px, thao tác cảm ứng tối thiểu 44px.

## Bằng chứng và kiểm thử

- PostgreSQL QA riêng: 46 test `test_webcake_blacklist` và `test_review_filters` đạt. Gồm thêm blacklist qua API, gửi đơn mới, replay hai lần, bảo toàn từng trường Order/WebcakeReportOrder đã ghi nhận, số đếm queue, quyền ngoài Team và chặn Staff/Ads.
- Playwright bundle production: 2 test `blacklist-list.spec.ts`, `review-conclusions.spec.ts` đạt; dùng dữ liệu giả. Kiểm tra nhãn, chi tiết, chặn chấp nhận khi chưa xác nhận, lọc blacklist, thêm/bỏ chặn có version, desktop/mobile.
- Đọc VPS: #51726 có trường điện thoại nhưng chỉ hai chữ số. Bốn đơn #51889/#51890/#51891/#51894 còn lưu lỗi lựa chọn cũ; bộ đọc hiện tại đọc được combo nguồn. Chưa xử lý lại hoặc thay quyết định của các đơn này trong đợt sửa giao diện.
- Không dùng đơn thật để thử thêm blacklist; không sửa file blacklist thật trong nghiệm thu.
- Triển khai API `mrecrm-vps:review-conclusions-20261111`, frontend `mrerp-frontend:review-conclusions-20261111` từ image live mới nhất. Sao lưu CRM database/config trên VPS trước triển khai; worker/Beat/reader giữ nguyên container.
- Hash từng bản ghi trước/sau: 217 Order và 167 WebcakeReportOrder không đổi; hash file blacklist không đổi. Không migration.
- MRE0 đọc VPS: 39 đơn Webcake + 8 dòng file = 47 Cần kiểm tra, badge/danh sách khớp; #51726 hiện nguyên nhân hai chữ số. Dòng blacklist desktop 36px, không lỗi JavaScript. Lượt kiểm tra đầu ECONNRESET khi lấy session; thử lại thành công, health API/frontend healthy và HTTPS health 200.

## Giới hạn

Nhãn Tỉ lệ hoàn cao có trong UI nhưng đợt này không bổ sung hoặc chứng minh bộ phát hiện tự động theo ngưỡng hoàn. Không tuyên bố mọi lỗi xử lý nguồn đã được sửa chỉ bằng việc đổi nhãn.
