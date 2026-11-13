# ADR-0036 — CPQC Facebook và tổng kỳ theo dữ liệu hiện có

- Status: `Accepted`
- Date: `2026-10-14`
- Approval: Người dùng duyệt triển khai local, EDU trước, giữ bố cục và tổng kỳ dù chỉ có một ngày.

Tổng báo cáo Sheet và Facebook+Sheet cộng độc lập giá trị đã công bố của từng chỉ số. Không có giá trị nào vẫn null; biết không phát sinh là 0. Coverage riêng, tỷ lệ chỉ tính khi CPQC/doanh số bao phủ cùng tập người/ngày và không còn phần chi phí thiếu. Tổng không phụ thuộc cửa sổ cột ngày hoặc phân trang.

Nguồn facebook_sheet thay CPQC Sheet bằng phép tính từ campaign snapshot đã công bố; đơn/doanh số vẫn Sheet. Không ghi Order/AdCost/SheetDay. Chính sách quy đổi có phiên bản bất biến, kỳ hiệu lực, danh sách tài khoản, tỷ giá Decimal và tập campaign hợp lệ rõ ràng (toàn bộ đã nhận diện hoặc danh sách ID đã đối chiếu). Không đoán VIT/TEST/sản phẩm, không mặc định tỷ giá 26250. CEO xem trước chênh lệch và xác nhận căn cứ; thiếu bằng chứng không tự tạo chính sách thật. Đây là cấu hình phép tính hiện thực; tính tương đương Sheet phải được xác minh trước khi xác nhận.

Tính từ coverage snapshot hiện hành, không cộng lịch sử reset. Mỗi response gắn policy UUID và nguồn snapshot. Đổi policy qua preview/commit, baseline nguồn và policy conflict, commit lặp idempotent. Policy cũ/snapshot cũ giữ để truy vết. Reset nguồn hoàn tất thay coverage atomically; báo cáo tính lại từ coverage mới, lỗi vẫn giữ coverage cũ. Không gọi Meta khi tải Thống kê.

Quyền aggregate theo Sheet hiện hành; trace campaign theo CEO/Leader Team/Ads own, Kế toán không mở thêm quyền raw. Mọi request vẫn ERP session/grant/employment/scope/CSRF. Token và mạng reader ADR-0035 giữ nguyên.

Quy tắc thực tế EDU, danh sách đầy đủ tài khoản và đối chiếu Ads Manager/Sheet còn cần chứng cứ. Không đánh dấu đã đối chiếu hoặc đã có CPQC đầy đủ Team từ một tài khoản.

## Xác nhận nghiệp vụ tiếp theo

Ngày 14/10/2026 người dùng trả lời “có” cho tỷ giá 26.250 VND/USD trong tháng 10 và quy tắc mọi campaign nhận diện đúng nhân sự, kể cả TEST/sai tên sản phẩm. Được áp dụng policy EDU cho nguồn hiện được cấp; phạm vi toàn Team vẫn chưa xác nhận đầy đủ. Không áp quy tắc này tự động cho Team khác hoặc tháng khác.


## Bổ sung 14/10/2026 — tiếp tục nguồn thiếu, chặn tổng thiếu

Theo yêu cầu mới, CPQC một ngày chỉ được công bố khi có snapshot hoàn tất của tất cả tài khoản trong policy và danh sách được cấp khớp policy. Ngày thiếu dù có chi phí dương vẫn null, không cộng vào tổng kỳ. Tổng của ngày đủ nguồn vẫn hiển thị dù chỉ có một ngày; coverage tiếp tục chỉ rõ chưa đủ cả tháng. Không đánh đồng đủ tài khoản với đã đối chiếu đúng nghiệp vụ Sheet.

GET `/api/v1/crm/campaigns/reset-progress/?team=&from=&to=` trả tài khoản trong scope, tác vụ mới nhất đúng kỳ/revision và retry_at. Quyền và field redaction giống nguồn campaign; Ads chỉ thấy tác vụ của mình. Tiến độ dùng CampaignReset lưu bền; mở lại trang và bấm tiếp tục chỉ thử nguồn chưa hoàn tất. POST reset/publish từ chối trong thời gian nghỉ nguồn, trả code=rate_limit và retry_at. Thời gian nghỉ được lưu trong CRM, theo Retry-After nguồn hoặc backoff 120–1800 giây; tôn trọng thời gian nguồn yêu cầu nếu dài hơn. Không cache/bỏ kiểm tra quyền token.

Giao diện chạy tuần tự, nghỉ năm giây giữa các nguồn, tự chờ quota; có Tạm dừng, panel đóng/mở độc lập. Rời trang dừng gửi tác vụ mới; tác vụ đã gửi vẫn chạy, kết quả ready giữ tối đa 24 giờ và chỉ được công bố sau kiểm tra phiên ERP/quyền/revision mới. Thu thập vẫn giới hạn 10 phút mỗi tác vụ. Không tuyên bố chạy nền khi trình duyệt đã đóng. Migration 0010 chỉ thêm retry_at, cần backup trước cập nhật local.


## Tối ưu đọc và cập nhật bảng — 14/10/2026

Theo yêu cầu người dùng, giữ nguyên phép tính và bố cục; không biến thiếu nguồn thành 0. Reader yêu cầu tối đa 500 dòng/trang thay vì 100, fields vẫn cố định. Meta có thể trả ít hơn; luôn theo cursor đến hết, không coi kích thước trang là dấu hiệu hoàn tất. Không bỏ kiểm tra quyền/revision, không cache credential hoặc kết quả kiểm quyền. Mục đích giảm số lần phân trang, không hứa thời gian Meta hoặc miễn hạn mức.

Trang Thống kê Facebook theo dõi tiến độ đã lưu trong CRM mỗi 5 giây khi tab đang hiện, kể cả panel đóng. Đây chỉ là GET local, không tự gọi Meta/khởi tạo Reset. Khi tất cả nguồn của kỳ chuyển hoàn tất, tự tải báo cáo mới; không cần F5. Cùng bộ lọc/phiên thì giữ bảng cũ trong lúc tải lại với nhãn cập nhật, đổi bộ lọc hoặc context thì xóa bảng cũ. Lỗi quyền vẫn chặn hiển thị. Không đưa tổng thiếu lên bảng, không thay đơn/doanh số đã được Kế toán xác nhận.
