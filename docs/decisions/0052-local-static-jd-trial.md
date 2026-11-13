# ADR-0052: Thử một JD tĩnh tại local

- Status: `Accepted` cho bản thử local
- Date: `2026-10-23`
- Deciders: Người sở hữu sản phẩm yêu cầu thử một JD giữ layout HR, thêm box ứng tuyển và đo tốc độ/dung lượng.
- Supplements: [ADR-0050](0050-public-jd-and-minimal-application.md).

## Quyết định

**Cập nhật được duyệt 26/10/2026:** người sở hữu sản phẩm yêu cầu áp dụng bản thử vào chính link ERP 4173 theo [ADR-0053](0053-static-jd-on-erp-careers.md). Các mô tả URL riêng bên dưới ghi lại giai đoạn thử ngày 23/10; không còn là giới hạn của tin đã áp dụng.

Thử riêng JD Leader Truyền thông đang công khai: copy nội dung có định dạng từ Lark, giữ bảng, khung màu, ảnh bìa/logo và nhấn mạnh chữ. Xuất thành HTML/CSS tĩnh; ảnh lưu cùng trang, giảm kích thước ảnh bìa phù hợp màn hình. Không tải Lark, font ngoài hoặc bundle ERP khi ứng viên mở bản thử. Không diễn đạt lại nội dung HR.

Bản thử nằm ở URL local riêng, không đổi tin hiện tại hoặc tự chuyển các JD khác. Form dùng chính API công khai hiện hành, chỉ Họ tên/CV/consent, kiểm trạng thái tin khi tải và server kiểm lại khi gửi. Các quy tắc CV, private storage, throttle, pipeline, thông báo và quyền không đổi. Không gửi thử CV vào database đang dùng.

Nội dung/ảnh thật và đầu ra bản thử chỉ nằm ở thư mục local bị Git bỏ qua. Template, công cụ làm sạch HTML và kiểm thử dùng dữ liệu giả được quản lý trong repo. Không đưa metadata cộng tác, định danh tác giả, URL ảnh có hạn, script hoặc dữ liệu clipboard đặc thù Lark vào trang. CSS chỉ giữ thuộc tính trình bày trong allow-list; link ra ngoài chỉ HTTP(S)/mailto/tel, không nhận script/event handler.

## Kiểm chứng và giới hạn

Đo riêng dung lượng HTML/CSS/JS/ảnh và thời gian trình duyệt tải mới tại local; ghi rõ điều kiện mạng/cache, không dùng kết quả local để hứa tốc độ VPS. Kiểm tra desktop/mobile, đủ nội dung, không request Lark và form qua API giả lập. Không migration hoặc thay dữ liệu nghiệp vụ. Giữ image frontend trước cập nhật để quay lui.

Luồng HR tự cập nhật/xuất lại phiên bản JD và áp dụng hàng loạt chưa thuộc bản thử. Bản tĩnh không tự đổi theo Lark; cần tạo lại khi nội dung HR thay đổi. Sau khi xem bản thử, người sở hữu sản phẩm quyết định có dùng cách này rộng hơn hay không.
