# Hiệu năng khi Facebook đồng bộ trên VPS — 10/11/2026

## Phạm vi và kết quả

Đã triển khai giảm truy vấn nền cho trạng thái đồng bộ. Không đổi công thức, nguồn, quyền, lịch, pacing hoặc dữ liệu nghiệp vụ. Không nghiệm thu tải 100 nhân sự từ phép đo này; mục tiêu tải lớn trong [QA cache theo ngày](crm-daily-cache-20261110.md) vẫn giữ trạng thái riêng.

API `mrecrm-vps:sync-compact-20261110` kế thừa `product-summary-20261110`, chỉ thêm biểu diễn compact và kiểm thử. Frontend `mrerp-frontend:sync-compact-20261110b` giữ các file Product/Webcake của release đó, thêm polling compact và giữ tiến độ trong lúc mở chi tiết. Worker/beat/reader Facebook không đổi container ID hoặc thời điểm khởi động. Có dump CRM và bản sao deploy.env trước deploy; không có migration.

## Điểm chậm đã đo

Panel đóng vẫn tải inventory và lịch sử đầy đủ mỗi 30 giây/focus; biểu mẫu lịch ẩn cũng tải cùng biểu diễn khi mount. Mỗi lượt full tốn 31 truy vấn và khoảng 1,1–1,9 giây xử lý. Đây là tải thừa có thể tranh tài nguyên với báo cáo và publication. Mẫu quan sát máy chủ không cho thấy swap, thiếu RAM hoặc chờ khóa DB; không suy ra rằng mọi thời điểm đều như vậy.

Sau sửa, panel đóng và cấu hình chỉ yêu cầu `compact=1`; mở chi tiết vẫn nhận đầy đủ. Gộp polling/focus đang chờ, bỏ response từ scope cũ; thao tác thay đổi vẫn đọc lại. Mở/đóng chi tiết không xóa tiến độ hiện hành.

Đo xen kẽ ba lượt full và ba lượt compact trên production, cùng quyền Team xác minh qua ERP:

| Biểu diễn | Thời gian handler | Truy vấn | JSON |
|---|---:|---:|---:|
| Full | 1,083–1,281 giây | 31 | 105.285 byte |
| Compact | 0,0125–0,0145 giây | 4 | 1.188 byte |

Đây là thời gian gọi handler trong tiến trình chẩn đoán, không bao gồm hàng đợi HTTP, mạng hoặc render. Kiểm quyền HTTP được kiểm thử riêng; không dùng số này làm thời gian tải trang.

Report trước sửa: lạnh khoảng 1,50–2,05 giây, nóng 65–81 ms trong handler. Sau deploy, report/bảng sản phẩm lạnh khoảng 1,28–1,29 giây, nóng 65–91 ms; cache và lượt công bố có thể khác nên không quy mọi chênh lệch cho compact.

## Giao diện thật và giới hạn

Đo reload tới khi bảng xuất hiện bằng trình duyệt có phiên hợp lệ, trong lúc Facebook chạy. Có overhead của công cụ điều khiển; mẫu nhỏ, không phải p95 tải đồng thời.

- Trước: 2,941; 3,186; 3,354 giây.
- Sau: 10,294; 1,509; 0,870; 2,063 giây. Lần đầu ngay sau deploy chậm hơn; chưa cô lập được nguyên nhân và không loại khỏi kết quả.
- Bảng hiển thị ở mọi mẫu, không thấy lỗi console; chi tiết nguồn và tiến độ vẫn mở được.

Đã giảm một nguyên nhân tải thừa rõ ràng, chưa đủ bằng chứng tuyên bố hết mọi độ trễ hoặc mọi nhân sự luôn dưới một ngưỡng. Cần phép đo HTTP dưới tải có kiểm soát nếu nghiệm thu số người đồng thời; không chạy tải lớn trực tiếp lên production.

## Thời gian đồng bộ

Một lượt chọn lọc VPS hoàn tất 59 nguồn trong 53 phút 30 giây, kỳ hai ngày. Thu thập khoảng 42 phút 59 giây, trong đó pacing nguồn khoảng 40 phút 46 giây; công bố khoảng 10 phút. Pacing chiếm khoảng 76% tổng thời gian, nên không đồng nhất thời gian đồng bộ dài với CPU hoặc giao diện bị treo.

Ngoại suy cùng kỳ và nhịp nguồn: `53,502 phút × 128 / 59 = 116,1 phút`. Đây là ước tính cho đủ 128 nguồn ở kỳ tương đương, không phải trung bình VPS đã đo và không áp dụng mặc định cho lấy lại cả tháng. Có một lượt lịch sử local đủ 128 nguồn mất 165,3 phút; không trộn local và VPS để công bố trung bình. Bảy lượt audit nhỏ trên VPS, mỗi lượt bốn nguồn, trung bình 4,05 phút. Cần nhiều lượt cùng loại/kỳ để tính trung bình ổn định.

## Kiểm chứng và bảo toàn

- 48 backend tests cho schedule/compact/quyền đạt cả local và image VPS. Allowed, ngoài Team, sai vai trò, phiên/employment không hợp lệ, absence của inventory, và check tiền vẫn hoạt động.
- Build production đạt; 7 E2E trên đúng image frontend cuối đạt: compact/full, giữ tiến độ khi chi tiết chậm, paging/filter, empty, publication refresh, quyền và navigation Product.
- Đối chiếu read-only trong cùng snapshot: tổng dòng sản phẩm bằng tổng đã phân bổ; cộng phần chưa phân bổ bằng tổng nguồn; chênh lệch 0. Evidence nguồn/lưu của lượt hoàn tất đều khớp. Tổng đã tăng sau một publication mới, xác nhận đồng bộ tiếp tục cập nhật.
- Coverage của lượt chọn lọc chưa đủ mọi nguồn/ngày; không tuyên bố toàn Team đã đồng bộ đầy đủ hoặc khớp Google Sheet.
- Bằng chứng chứa tiền, ID và lịch sử nguồn nằm ngoài Git trong `output/facebook-performance-20261110`; script chẩn đoán/staging nằm trong `tmp/facebook-performance-20261110`.

Rollback giao diện/API về image Product trước đó nếu cần; không restore DB hoặc bật collector local vì thay đổi này không sửa dữ liệu và collector VPS vẫn chạy.
