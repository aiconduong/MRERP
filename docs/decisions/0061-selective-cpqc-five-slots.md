# ADR-0061 — CPQC chọn lọc theo năm mốc

- Status: `Accepted`
- Date: `2026-11-03`
- Approval: Người dùng duyệt mockup panel gọn và yêu cầu triển khai ERP, bật EDU, đối chiếu và đo thực tế.

## Quyết định

Mở rộng lịch hiện có với `mode=selective`, giờ Việt Nam 08:00, 11:00, 15:00, 17:00, 20:00. Giữ daily/interval tương thích. Tài khoản phát sinh trong bảy ngày gần nhất hoặc chưa có đủ bảy ngày coverage xác minh được ưu tiên; tài khoản đủ bảy ngày không phát sinh chia luân phiên năm nhóm. Khi bỏ lỡ mốc, gộp các nhóm luân phiên đến mốc hiện tại, không phát hàng loạt lượt đã bỏ lỡ.

08:00/20:00 lấy hôm nay và hôm qua; ba mốc giữa lấy hôm nay. Ngày hôm qua được kiểm tra đủ tài khoản ở luồng nền. Lịch sử tháng hiện tại/tháng trước kiểm lại theo vòng bảy ngày, tối đa bảy ngày/tài khoản và bốn tài khoản/đợt nền. Đợt nền nhường tại ranh giới tài khoản khi đến mốc, giữ checkpoint rồi tiếp tục sau lượt gần nhất. Lượt đã tạm dừng không tự tiếp tục; giới hạn nguồn vẫn áp dụng toàn nguồn. Không lọc theo danh sách campaign cũ: vẫn đọc đủ trang của tài khoản/ngày đã chọn.

Công bố từng tài khoản sau khi ready, quyền/revision còn hợp lệ và tiền nguồn bằng các dòng immutable đã lưu theo campaign/ngày. Sai tiền hoặc kiểm tra credential cuối thất bại rollback giao dịch. Coverage thay thế, không cộng dồn; snapshot có fetched_at cũ hơn không ghi đè coverage mới. Khi chuyển lịch, lượt legacy nhường tại ranh giới tài khoản, giữ payload ready thành held và tiếp tục sau lượt ưu tiên; có audit handover. Các tài khoản chưa cập nhật giữ bản cũ; không gọi cả Team là đã đối chiếu đầy đủ.

Đối chiếu CPQC độc lập từ snapshot: nguồn quy đổi = đã phân bổ + chưa phân bổ + loại theo policy. So sánh với phép tính báo cáo, giữ tỷ giá/quy tắc hiện hành và chi phí lịch sử/người bị ẩn. Không tự gán mã chưa rõ người, không lấy Sheet làm nguồn CPQC. Đối chiếu thiếu coverage/policy báo incomplete dù chênh lệch 0. Mỗi đợt xong lưu kết quả đối chiếu tự động; nút trong panel cho kiểm tra kỳ đang xem.

Publication dùng bucket 30 giây; API sự kiện chỉ trả sự kiện đã ổn định ít nhất 30 giây để cursor không vượt sự kiện còn đang gộp. Ads/Test dùng kênh hiện hành, Test vẫn đọc Kanban. Không đổi nguồn doanh số hoặc công thức xếp hạng.

## Quyền và dữ liệu

Migration 0022 bổ sung cờ selective, telemetry, ngày bắt đầu từng item, priority/evidence. CEO quản lý Team trong scope, Leader Team mình, Ads/Kế toán không cấu hình lịch hoặc đọc chi tiết lịch. Chặn endpoint công bố thủ công của job/batch selective để không bỏ bước đối chiếu. Credential vẫn ở reader, không thêm cơ chế xác thực.

Panel dùng bốn mục đóng mặc định, bảng CRMAdsLedger giữ nguyên. Lấy dữ liệu mới yêu cầu nguồn; Làm mới đọc báo cáo lưu. API status chỉ trả metadata và evidence tiền/timing, không payload hoặc token.

## Nghiệm thu

QA không thay thế đo Meta thật. Ghi thời gian tổng, nhóm ưu tiên, thu thập, công bố, số dòng/trang/lượt gọi reader. Lượt gọi reader không đồng nghĩa số request Meta nội bộ. Tổng còn lại gồm chờ queue/quota/retry/downtime, chưa tách hết từng loại ở V1. Tối thiểu ba ngày/15 mốc mới có đánh giá hiệu năng; lượt máy tắt/lỗi ghi riêng. Chỉ xác nhận khớp snapshot và tài khoản cấu hình, không khẳng định khớp Sheet hoặc bao phủ mọi tài khoản công ty.

## Điều chỉnh được người dùng duyệt 04/11/2026

Quy định lấy tháng trước ở trên đã được thay thế: chỉ lấy tháng hiện tại theo Asia/Ho_Chi_Minh, dừng mọi lượt kỳ cũ, giữ lịch sử chỉ đọc. Xem [yêu cầu CRM](../product/crm-requirements.md) và [contract](../architecture/facebook-campaigns-contract.md). Không đổi tần suất, throttle hoặc công thức CPQC.

## Lỗi riêng một tài khoản — 12/11/2026

Lịch chọn lọc tiếp tục xử lý các tài khoản khác khi một tài khoản trả dữ liệu không hợp lệ hoặc hết số lần thử lỗi mạng/timeout. Lượt kết thúc ở trạng thái `partial` nếu còn tài khoản lỗi, giữ snapshot đã công bố và hiển thị nguồn chưa cập nhật. Lượt theo giờ tiếp theo ưu tiên thử lại phạm vi gần nhất còn thiếu, kể cả tài khoản luân phiên. Đợt nền hoãn thử lại phạm vi lỗi trong cùng mốc.

Lỗi kết nối dùng chung như token, quyền, cấu hình, phiên bản nguồn vẫn chặn công bố. Hạn mức nguồn vẫn giữ thời gian chờ. Trạng thái tạm dừng do người dùng được giữ nguyên.

## Lịch bảy mốc — 12/11/2026

Lịch chọn lọc chạy vào **02:00, 06:00, 09:00, 13:00, 15:00, 17:00, 20:00** giờ Việt Nam. Chia tài khoản ít phát sinh thành bảy nhóm luân phiên. Mốc 02:00 và 20:00 lấy hôm nay và hôm qua trong phạm vi tháng hiện tại.

Cùng Team chỉ có một lượt theo mốc đang lấy. Khi lượt đó kết thúc, bộ lập lịch chạy bù mốc đến hạn. Nếu đã qua nhiều mốc, gộp phạm vi luân phiên đến mốc mới nhất vào một lượt. Đợt rà soát nền nhường sau khi xong tài khoản đang xử lý và giữ phần đã lấy để tiếp tục sau.
