# ADR-0048: Bảng Test từ MREKANBAN

- Status: `Accepted`
- Date: `2026-10-23`
- Deciders: Người sở hữu sản phẩm MRERP.
- Approval: Người dùng xác nhận “Duyệt kết nối chỉ đọc và triển khai sau kiểm thử” trong task ngày 23/10/2026.
- Relates to: [ADR-0047](0047-compact-rewards-and-company-ads-ranking.md).

## Phạm vi đã chốt

MRERP hiển thị bảng Test cùng mục Bảng xếp hạng, gộp toàn công ty; mã win thuộc tác giả bình luận, Team lấy từ workspace MREKANBAN. Xếp số mã giảm dần, không tự cấp sao/tiền. MRERP vẫn sở hữu Employee/Team; MREKANBAN sở hữu thẻ, bình luận và cấu hình workspace.

## Bằng chứng khảo sát

Đã xem giao diện production sau khi người dùng đăng nhập ngày 23/10/2026. Một thẻ win có nhiều bình luận báo cáo/ảnh/nội dung của cùng tác giả; không thể dùng số comment làm số mã. Tên cột có các dạng `MÃ WIN`, `WIN`, `MÃ WIN - TARGET 2 MÃ`. Có workspace thử nghiệm và bảng bản sao/tháng khác. Mã nhân sự Kanban hiện không trùng mã ERP. Dữ liệu định danh thật và nội dung bình luận không đưa vào Git hoặc fixture.

Người dùng xác nhận mỗi thẻ là một mã; nhiều bình luận của cùng tác giả không cộng thêm; nhiều tác giả để Cần xác nhận, không cộng cho ai. Tổng kết theo tháng như Ads. Cấu hình kỳ tháng của bảng riêng, không suy từ ngày tạo comment hoặc tên workspace. Cấu hình nguồn dùng UUID workspace/board/column được đối chiếu, không tìm từ `WIN` tùy ý vì có cột trung gian chứa chữ WIN.

## Kết nối được duyệt

1. Thêm endpoint GET chuyên dụng ở MREKANBAN VPS, chỉ cung cấp projection Test của những workspace/board/column được cấu hình. Không trả body comment, ảnh, link tài nguyên, credential hoặc dữ liệu ASSETCONTROL. Không dùng tài khoản CEO làm service account.
2. MRERP backend gọi endpoint qua HTTPS xác minh chứng chỉ. Client riêng `mrerp-test-ranking` ký JWT Ed25519 sống tối đa 30 giây, ràng buộc issuer, audience, scope `test-ranking:read`, method/path/query. Private key chỉ ở MRERP; Kanban giữ public key theo key ID; có thể thu hồi/luân chuyển riêng. Từ chối thuật toán khác, token thiếu/hết hạn hoặc scope sai. Không nhận token trong URL/trình duyệt. Cần bổ sung PyJWT/cryptography vào dependency Kanban, dùng phiên bản tương thích đã kiểm thử ở MRERP.
3. Projection nguồn trả UUID workspace/board/card, ID tác giả Kanban ổn định và kết quả đếm/đối soát tối thiểu. MRERP liên kết ID nguồn với Employee UUID và workspace với Team UUID; không ghép tự động chỉ bằng tên hoặc mã có thể tái sử dụng. Những trường hợp chưa ghép/không rõ tác giả không được gán nhầm vào bảng hạng.
4. API MRERP kiểm account/employment và `view_rewards` trên server, chỉ trả tên/mã nhân sự, Team, tổng win và thứ hạng. Không mở quyền xem/sửa bảng Kanban cho người xem bảng hạng. Gộp theo Employee UUID trước khi xếp, giữ đóng góp từng workspace/Team; đồng hạng như Ads.
5. Tải Test độc lập với Ads/Đổi thưởng. Có timeout và lỗi/thử lại; lỗi nguồn không thành 0 win. Không gọi nguồn trong request Dashboard, không đọc chéo database, không reset/seed dữ liệu.

## Điều kiện trước khi kích hoạt

Người dùng duyệt cơ chế kết nối và triển khai endpoint đọc lên VPS. Chốt cách đếm/kỳ; đối chiếu liên kết tác giả và nguồn. Backup trước migration/cutover, kiểm allowed/denied, dữ liệu thiếu, trùng nguồn, đồng hạng, ngoài scope, account khóa/nghỉ việc và trường dữ liệu trả về. Kiểm tra trên local trước, giữ image cũ và không đổi API Kanban đang dùng. Quyết định này chỉ phục vụ projection Test, không chọn SSO chung hoặc xác thực các tích hợp khác.

## Vận hành nguồn và khóa

Xem [hướng dẫn vận hành](../operations/kanban-test-ranking.md) về nguồn theo tháng, liên kết tác giả, luân chuyển khóa và quay lui.
