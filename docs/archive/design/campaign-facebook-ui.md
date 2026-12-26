# Campaign Facebook — giao diện local

## Overview

**Hiện trạng implementation ngày 16/10/2026.** Tab Campaign Facebook tại `/crm/ads?tab=campaigns` là sổ **Chi phí Facebook** trong thế giới **The Yellow Thread**, kế thừa [DESIGN.md](../../../DESIGN.md) và [PRODUCT.md](../../../PRODUCT.md). Đây là ghi chép frontend, không thay thế [contract Campaign Facebook](../../architecture/facebook-campaigns-contract.md), [contract Facebook reader](../../architecture/facebook-reader-contract.md) hoặc nghiệm thu sản phẩm.

Sổ trình bày chi phí đã công bố theo ngày, ITEM, nhân sự và tài khoản. Chi phí Ads giữ tiền tệ nguồn; CPQC là kết quả quy đổi do API trả về theo chính sách hiện hành. Giao diện không tự đặt tỷ giá. Leader xem Team, Ads xem phạm vi bản thân; server kiểm tra quyền thực tế.

Nguồn implementation: [FacebookCampaigns.tsx](../../../apps/mrerp/frontend/src/crm/FacebookCampaigns.tsx), [facebook-campaigns.css](../../../apps/mrerp/frontend/src/crm/facebook-campaigns.css) và [ReportFacebookReset.tsx](../../../apps/mrerp/frontend/src/crm/ReportFacebookReset.tsx).

## Colors

Giữ nền White/Paper, đầu bảng và vùng Dữ liệu Mineral, chữ Ink, đường phân cách mảnh của Yellow Thread. Nút lấy lại nguồn dùng Thread Yellow `#ffc400`; focus trong workspace dùng outline `2px solid #806500`, offset 2 px. Không tạo bảng màu riêng hoặc dashboard card phía trên sổ.

## Typography

DM Sans dành cho điều khiển và dữ liệu; Barlow Condensed dành cho tiêu đề theo shell hiện có. Nội dung bảng 13 px, nhãn và đầu cột 12 px. Chi phí và tỷ giá căn phải, không xuống dòng, dùng tabular numerals. Tổng dùng 18 px trên desktop, 15 px ở mobile. ITEM là nút chữ đậm, gạch chân khi hover.

## Layout

Thứ tự nội dung: tiêu đề và Team khi có nhiều Team được cấp → thanh điều khiển → bộ lọc phụ khi mở → Dữ liệu khi mở → tổng và coverage → bảng → phân trang. Hai vùng phụ đóng mặc định.

Bảng luôn có tám cột theo thứ tự: **Ngày / Sản phẩm (ITEM) / Nhân sự / Tên TK chạy / Chi phí Ads / Tiền tệ / Tỷ giá / CPQC (VND)**. Bảng rộng tối thiểu 1050 px, cột ITEM có khoảng rộng 260–420 px; wrapper cuộn ngang và nhận focus bàn phím. Phân trang 50 dòng, có số dòng, trang hiện tại và Trước/Sau.

Dưới hoặc bằng 700 px, các control chính chia hai cột khi đủ chỗ, input/select rộng theo ô và tìm campaign trong bộ lọc phụ chiếm hàng riêng. **Giữ đủ tám cột**, kể cả nhân sự, tài khoản và tỷ giá; cuộn ngang trong wrapper. Padding ô là 10 px; tổng được wrap. Bảng chi phí không kế thừa quy tắc ẩn cột của bảng inventory cũ.

## Elevation & Depth

Workspace phẳng, phân vùng bằng nền và đường 1 px. Drawer dùng native modal dialog sát phải, rộng `min(480px, 100%)`, cao viewport, padding 24 px, nền Paper và viền trái; backdrop `#11110f55`. Stylesheet campaign không thêm animation hoặc shadow riêng.

## Shapes

Input/select và nút gọn có chiều cao tối thiểu 34 px, bo 5 px; wrapper bảng bo 6 px. ITEM là nút text không viền, cao tối thiểu 24 px. Vùng Dữ liệu dùng nền Mineral, viền 1 px và padding 16 px.

## Components

**Chế độ và bộ lọc.** “Xem theo” Nhân sự/Tài khoản đưa bộ lọc tương ứng lên thanh chính; bộ lọc còn lại nằm trong “Bộ lọc”. Đổi chế độ giữ nguyên điều kiện và các dòng đang xem. Thanh chính có Từ ngày/Đến ngày; vùng phụ có sản phẩm và tìm theo tên hoặc mã campaign. CEO có “Chưa xác định nhân sự”; Ads không có bộ chọn nhân sự. Điều kiện được phản ánh trên URL; thay điều kiện đưa về trang đầu. Đổi Team xóa các bộ lọc nhận diện của Team cũ. Dấu chấm trên nút Bộ lọc báo điều kiện phụ đang được áp dụng.

**Tổng và trạng thái.** Chi phí Ads tách theo tiền tệ, CPQC ghi VND. Coverage hiển thị “Đủ kỳ” hoặc “Tạm tính” cùng số tài khoản đủ kỳ. Giá trị thiếu hiển thị `—`, không thành 0. Dữ liệu chưa nhận diện có lời nhắc không cộng vào CPQC nhân sự. Empty state nói rõ chưa có chi phí đã công bố trong bộ lọc. Loading dùng `role="status"`; lỗi dùng `role="alert"`, có Thử lại và thông báo khi giữ bản đã hiển thị.

**Dữ liệu.** Nút Dữ liệu mở panel coverage, tiến độ collection và các thao tác lấy nguồn. “Lấy lại nguồn của Team trong kỳ” áp dụng cho **Team và kỳ ngày**, không áp dụng riêng tài khoản đang lọc trong bảng. Luồng collection nhẹ dùng nguồn Insights; có Tạm dừng, Tiếp tục và Kết thúc đợt theo trạng thái. Ready được mô tả là đang kiểm quyền để công bố; chỉ complete hiển thị đã công bố. Mở panel không tự bắt đầu lấy nguồn mới.

Cấu hình token tiếp tục dùng component cô lập hiện có, chỉ hiện khi server cho phép UUID nhân sự được chỉ định; không mở quyền cấu hình cho toàn bộ Leader/CEO. Ô token mặc định che, có Hiện/Ẩn; đóng panel gỡ component khỏi màn hình. Không ghi credential vào URL hoặc storage. Chi tiết bảo vệ token thuộc contract reader.

**Cập nhật tự động.** Khi tab hiển thị, sổ đọc lại dữ liệu đã lưu tại CRM mỗi 30 giây và khi quay lại tab; không tự yêu cầu Meta refresh. Collection theo dõi tiến độ riêng, kể cả khi panel đóng; coverage chi tiết chỉ được đọc khi panel mở. Khi collection công bố xong, sổ đọc lại báo cáo.

**Chi tiết campaign.** Chọn dòng hoặc nút ITEM mới tải danh sách campaign tạo ra dòng đó. Drawer giữ kỳ/bộ lọc và chữ ký nguồn của lần chọn; hiển thị ngày, ITEM, tài khoản, tiền tệ, múi giờ, campaign nguồn, chi phí, CPQC, thời điểm lấy và căn cứ nhận diện khi có. Danh sách phân trang 50 campaign. Lỗi nguồn thay đổi hiển thị tại drawer. Đóng bằng nút hoặc Escape trả focus về nút ITEM đã mở.

## Do's and Don'ts

- **Do** giữ sổ tám cột, số căn phải, bộ lọc gọn và toàn bộ cột đọc được bằng cuộn ngang trên mobile.
- **Do** phân biệt chi phí Ads theo tiền nguồn, CPQC, tỷ giá thiếu và coverage; giữ bộ lọc khi đổi chế độ xem.
- **Do** giữ hành động lấy lại nguồn ở panel Dữ liệu và ghi rõ phạm vi Team/kỳ.
- **Don't** khôi phục inventory campaign, chip nhân sự, form Account ID hoặc reset riêng account trong tab này.
- **Don't** suy quyền từ UI, tự quy đổi chi phí hoặc coi review frontend là nghiệm thu dữ liệu Meta thật.

Bằng chứng visual local: `.impeccable/review/campaign-cost/desktop.png`, `.impeccable/review/campaign-cost/mobile.png` và `.impeccable/review/campaign-cost/drawer.png`. Reviewer kết luận **SHIP**, không có phát hiện material trong phạm vi frontend. Không sao chép tên, số liệu tài chính hoặc token từ ảnh vào tài liệu; kết luận visual không nâng trạng thái nghiệm thu sản phẩm.
