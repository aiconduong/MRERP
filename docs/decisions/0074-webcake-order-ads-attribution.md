# ADR-0074 — Đối chiếu Ads theo từng đơn Webcake

Trạng thái: Đã chấp nhận — người dùng duyệt mockup và yêu cầu triển khai ngày 11/11/2026.

## Quyết định

Page là nguồn vận chuyển thuộc Team, không phải bằng chứng duy nhất của nhân sự. Chỉ đơn mới nhận sau khi bật cấu hình được áp dụng tầng nhận diện mới; không chạy migration tính lại đơn cũ.

CRM đọc ID từ URL đơn (Ad ID/utm_content, Campaign ID/utm_id/utm_campaign số), xác minh quan hệ Ad–Campaign bằng thao tác đọc cố định của Facebook Reader. Token vẫn cô lập. ID sai, không xác minh được hoặc nhân sự ngoài Team không được coi như thiếu ID. Thiếu ID hợp lệ thì dùng radio_input_3 duy nhất, đối chiếu tham chiếu UUID ERP hiện hành. Không suy nhân sự từ tên sản phẩm hay chủ page.

Mỗi đơn lưu bằng chứng và quyết định riêng. Binding báo cáo bổ sung khóa phân bổ theo UUID nhân sự; binding cũ và đơn đã ghi nhận giữ nguyên. Chi phí, tỷ giá và chống trùng Sheet không thay đổi.

Hàng chờ nghiệp vụ dùng đúng hai nhãn: **Lệch nhân sự Ads**, **Nghi trùng đơn**. Lỗi kỹ thuật/thiếu dữ liệu vẫn ở luồng xử lý hiện có, không giả thành xung đột. Nhóm duyệt không vượt Team, page, ngày, campaign/cặp nhân sự và nhóm trùng. Chỉ các UUID được chọn và phiên bản bằng chứng còn khớp được duyệt, trong một transaction. Đơn đến sau không kế thừa quyết định. Loại trùng không cần chọn nhân sự. Quyền ghi giữ theo vai trò và Team được quản lý.

Batch có mã yêu cầu chống gửi lại, lịch sử và kiểm tra phiên bản từng đơn. Quyết định nhân sự được đối chiếu lại với payload/bằng chứng trước khi ghi báo cáo; không tắt blacklist, kiểm tra giá, xác thực nguồn hoặc cơ chế chống cộng trùng.

## Vận hành

Bật `WEBCAKE_ADS_ATTRIBUTION_ENABLED=1` sau migration và kiểm thử. Tắt cờ chỉ ngừng áp dụng cho receipt mới; receipt đã mang phiên bản nhận diện vẫn được xử lý an toàn. Triển khai API/worker/Reader cùng phiên bản; backup trước migration. Không thay lịch Facebook hoặc bật lại polling Webcake.

Ngày12/11, xử lý lịch sử đã đọc theo yêu cầu tiếp theo: gom tối đa20 Ad ID trong hàng chờ để dùng chung lần kiểm quyền và metadata Campaign; kiểm quyền Team trước prefetch, ưu tiên receipt đã có bằng chứng cache. Reader vẫn gọi các GET cố định, giữ pacing và kiểm quan hệ từng ID. Kết quả xác minh được giữ khi phần còn lại bị hoãn; không bỏ Ads để tự dùng radio. Giới hạn và thời hạn trong [contract Reader](../architecture/facebook-reader-contract.md); không thay chính sách nhân sự hoặc cộng doanh số.
