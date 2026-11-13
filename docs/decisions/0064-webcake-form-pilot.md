# ADR-0064 — Webcake landing form pilot

- Status: `Accepted` (local test only)
- Date: `2026-11-04`
- Approval: Người dùng yêu cầu tiếp tục kết nối landing page thử, đồng ý dùng giá thử bất kỳ. Giá 350.000 VND được chọn cho một sản phẩm; chưa là giá bán thật.

## Quyết định

MRECRM nhận form vào sổ thử riêng, không ghi Order/SheetDay hay cộng tiền giả vào Thống kê/Ads thật. Trang, UUID nhân sự/Team, giá VND được cố định trong cấu hình riêng ngoài Git. Giá và nhân sự do client gửi không được sử dụng. Shared secret ngẫu nhiên trong header chỉ có quyền POST đầu nhận thử; không dùng phiên CEO hoặc credential CRM. Kiểm tra quyền người cấu hình và nhân sự qua bridge automation local hiện có trước nhận đơn mới. Tắt cấu hình để thu hồi.

Public gateway chỉ mở đúng POST endpoint thử, giới hạn body/tốc độ và không ghi header/body vào log; các API CRM khác không được public. HTTPS tunnel tạm dùng trong phiên test, không là phương án production. Secret/config riêng ngoài Git, không đưa token vào URL hoặc JavaScript landing page.

Mỗi page + display_id chỉ một receipt, retry cùng nội dung không cộng lại; cùng ID nhưng khác nội dung trả conflict. Cùng điện thoại chuẩn hóa và ngày trong trang thử đưa đơn sau vào pending. Draft loại, trạng thái lạ pending. Chỉ accepted đóng góp doanh số thử. Payload allow-list và giới hạn kích thước; chỉ lưu hash điện thoại cho đối chiếu, không lưu địa chỉ/tên khách trong pilot. API kết quả dành cho người có quyền CRM/Team, không công khai.

## Giới hạn

Chưa đổi nguồn doanh số của báo cáo thật; chưa bật production, chưa kết luận Webcake đã gửi thành công trước khi có form thật. Ngày nguồn ISO 8601, giờ Việt Nam khi thiếu offset; cần đối chiếu payload thực tế trước nghiệm thu. Giá ship chưa biết giữ null. Dữ liệu test tự hết hạn sau 7 ngày trong đầu nhận, không dùng làm tổng lịch sử nghiệp vụ.

## Sửa luồng tiếp nhận bền vững — duyệt 04/11/2026

Người dùng duyệt kế hoạch sửa gốc Webcake → CRM → doanh số thử LINHTX. Tách tiếp nhận đã xác thực/lưu bền vững khỏi xử lý nghiệp vụ. HTTP 201/200 chỉ xác nhận nhận mới/gửi lại, không chứng minh đã tính doanh số. Worker hiện có quét inbox mỗi 15 giây, thử lại lỗi ERP tạm thời tối đa 5 lần (30/120/300/900 giây); mất quyền/trạng thái chưa biết/chưa xác minh nguồn không retry nền vô hạn. API nội bộ CEO/Leader đúng Team được yêu cầu xử lý lại, có audit; không có nút bỏ qua bằng chứng để ép accepted.

Hợp đồng nguồn xác minh nằm trong cấu hình riêng verified_form_contract: event=form_completed, accepted_statuses, version. Không mặc định completed/submitted là trạng thái Webcake thật. Draft loại; trạng thái ngoài hợp đồng chờ. Quy tắc ghi nhận doanh số khách đặt độc lập trạng thái giao hàng/thanh toán. Chỉ bổ sung hợp đồng sau khi kiểm chứng cấu hình/sự kiện và payload thật.

Migration bổ sung evidence tối thiểu, source_status, hash nghiệp vụ, lý do, rule_version, receive_count, last_received_at, retry và trace. Giữ receipt cũ; thiếu bằng chứng phải nhận lại đúng payload cũ mới bootstrap được hash mới. Khóa trang+mã đơn giữ nguyên. Trạng thái được tách khỏi hash nghiệp vụ; trường phụ không dùng được bỏ qua. Client không được chọn tiền/người nhận. Mâu thuẫn không ghi đè đơn accepted hoặc làm giảm doanh số đã ghi nhận; chuyển lý do sang cần kiểm tra, giữ audit. Lock inbox riêng không khóa nghiệp vụ nhập đơn/CPQC hiện hành.
