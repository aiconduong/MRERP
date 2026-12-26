# CPQC — panel đồng bộ chọn lọc

## Overview

Phần mở rộng giao diện theo hướng **Operate**, kế thừa [Yellow Thread](../../../DESIGN.md) và [PRODUCT.md](../../../PRODUCT.md). Đây là bản ghi bề mặt đã hiện thực trong ứng dụng, không thay source of truth nghiệp vụ, API hoặc điều kiện nghiệm thu. Panel kết nối API thật; dữ liệu, số nguồn và thời gian không lấy từ fixture mockup.

Phạm vi gồm `SelectiveSyncPanel.tsx`, `selective-sync.css` và điểm gắn trong `CRMReportsWorkspace.tsx` tại `apps/mrerp/frontend/src/crm/`. Bảng `CRMAdsLedger` giữ nguyên bố cục, chữ, màu, cột ngày và cách cuộn.

## Colors

Dùng token hiện có `--paper`, `--ink`, `--line`, `--muted`, `--thread`: nền sáng, chữ carbon, đường phân cách mảnh và vàng làm tín hiệu hành động/tiến độ. Không tạo bảng màu mới. Backdrop `#0004` phân biệt lớp dialog với báo cáo phía sau.

## Typography

Kế thừa Barlow Condensed cho tiêu đề và DM Sans cho nội dung vận hành. Tiêu đề drawer 30 px, trạng thái chính 19 px, metadata và bảng nguồn 12 px. Giá trị đối chiếu dùng chữ số tabular, nhãn tiếng Việt và thời gian Việt Nam.

## Layout

Drawer gắn mép phải, rộng `min(480px, 100vw)`, cao `100dvh`. Header nằm ngoài vùng body cuộn; khoảng đệm header 22 × 24 px, body 24 px. Ở chiều rộng tối đa 600 px, khoảng đệm còn 16 px; viewport nhỏ hơn 480 px dùng toàn bộ chiều rộng. Nhóm nút tự xuống dòng. Bảng nguồn và lịch sử có vùng cuộn riêng cao tối đa 280 px.

Trình tự đọc cố định: trạng thái → số nguồn/tiến độ → hành động theo trạng thái → bốn nhóm chi tiết đóng mặc định. Không đưa timeline năm ô hoặc bảng nguồn mở sẵn trở lại đầu panel.

## Elevation & Depth

Dialog native tạo lớp tương tác phía trên báo cáo bằng backdrop và đường viền trái, không dùng shadow trang trí. Panel không khai báo chuyển động riêng.

## Components

- **Điểm mở:** hai nút “Lấy dữ liệu mới” và “Chi tiết đồng bộ” trong vùng hành động báo cáo. Workspace gắn panel khi có quyền ghi và nguồn báo cáo `facebook_sheet`; kiểm quyền phía server vẫn là bắt buộc.
- **Trạng thái:** thông báo chờ, đang cập nhật, tạm dừng, cần kiểm tra hoặc đã lấy xong. Lượt đang hoạt động hiển thị “Đã lấy X/Y · Đã cập nhật X/Y”; progress có tên truy cập và theo số nguồn đã cập nhật. Khi không có lượt hoạt động, tóm tắt độ mới ở mốc gần nhất. Dòng “Ưu tiên mốc này … · … nguồn dùng bản cũ” phân biệt tiến độ ưu tiên và snapshot giữ lại. Kỳ đang lấy và thời điểm chờ nguồn xuất hiện khi API cung cấp.
- **Hành động:** tạm dừng khi đang lấy; tiếp tục khi paused/blocked; công bố khi lượt đầy đủ ở trạng thái ready. Nút bị khóa trong lúc gửi yêu cầu hoặc khi trạng thái không cho phép bắt đầu lượt mới.
- **Nguồn dữ liệu:** lọc “Tất cả”, “Bản cũ so với mốc gần nhất”, “Ưu tiên”, “Có lỗi”; bảng hiển thị ngày dữ liệu, thời điểm lấy và trạng thái bằng chữ. Kết thúc đợt hiện tại nằm trong nhóm này.
- **Đối chiếu tiền:** kiểm tra snapshot đã lưu hoặc lấy đầy đủ kỳ đang xem; phân biệt khớp snapshot, có lệch và chưa đủ. Chênh lệch 0 không được diễn đạt thành đủ nguồn khi coverage chưa hoàn tất.
- **Thời gian các lượt:** hiển thị tối đa 20 lượt mốc/lấy đầy đủ gần nhất từ API, không gồm lượt nền. Tách thời gian ưu tiên, tổng, thu thập, công bố và “Chờ/khác”; phần chờ/khác gồm hàng đợi, tạm dừng và thời gian ngoài thu thập/công bố. Giữ ghi chú đo và trạng thái chưa có lượt đo thực tế; không dùng số benchmark minh họa.
- **Lịch chạy:** chứa `CampaignSchedule` hiện có và nút cập nhật trạng thái lịch. Tóm tắt năm mốc chỉ xuất hiện khi mode chọn lọc đang được trả về.
- **Khả năng truy cập:** dialog có tên qua `aria-labelledby`, mở bằng `showModal()`, đóng bằng nút hoặc Escape và trả focus về nút mở. Bốn disclosure dùng `details/summary` native. Trạng thái dùng vùng thông báo polite, lỗi dùng `role="alert"`; bảng cuộn nhận focus bàn phím. Kế thừa focus-visible của ứng dụng, không truyền trạng thái chỉ bằng màu.

## Do's and Don'ts

- Giữ bề mặt mặc định gọn để người vận hành đọc tiến độ và tìm hành động ngay.
- Giữ phân biệt dữ liệu mới, snapshot cũ, đối chiếu và độ phủ nguồn; không đánh đồng công bố một phần với hoàn tất toàn kỳ.
- Dùng trạng thái, lỗi và thời gian thực từ API; không biến số mô phỏng thành bằng chứng vận hành.
- Không sửa bảng chi phí hoặc mở rộng quyền, lịch và chính sách backend từ tài liệu thiết kế này.

Provenance: quét ba file triển khai nêu trên; ảnh kiểm tra của phiên triển khai nằm tại `tmp/selective-deploy/desktop.png` và `tmp/selective-deploy/mobile.png`. Reviewer của phiên đưa disposition **ship** cho giao diện; kết quả này không thay nghiệm thu dữ liệu hoặc đo vận hành.
