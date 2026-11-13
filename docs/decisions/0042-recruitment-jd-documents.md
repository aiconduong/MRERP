# ADR-0042 — Chọn JD từ Tài liệu khi tạo yêu cầu tuyển

## Điều chỉnh được duyệt 23/10/2026

**Cách trình bày công khai được thay tiếp bởi [ADR-0050](0050-public-jd-and-minimal-application.md):** người dùng yêu cầu giữ nguyên layout của JD gốc, dùng khung tài liệu Lark và form Họ tên/CV. Phần bản sao nội dung ở đây giữ vai trò tương thích/truy vết; không còn là bản dựng công khai. Không đổi luồng tạo tin/duyệt và URL đã lưu.

Yêu cầu mới nhất thay hành vi chỉ gắn link: nhập toàn văn JD đã đọc từ Lark vào bản sao nội dung thuộc Recruitment, gắn Document UUID và URL nguồn. Khi chọn vị trí, backend sao chép nội dung vào tin tuyển; frontend xem trước cùng nội dung, public đọc bản đã được HR duyệt, không gọi Lark lúc mở tin. Không tự viết lại JD. Bản sao nguồn thay đổi không tự đổi tin đã duyệt. Thiếu nội dung nguồn thì chặn gửi duyệt và báo rõ.

Form bỏ lý do tuyển, hạn nhận và Lưu nháp. JD mới không có hạn tự hết hiệu lực, nhận hồ sơ tới khi HR đóng; tin cũ có hạn vẫn áp dụng hạn cũ. Trạng thái draft nội bộ/API cũ giữ tương thích, không tự xuất bản. Bỏ hạn không được làm công khai các tin legacy thiếu hạn. Chỉ tin JD đã có nội dung, đã được duyệt và xuất bản mới áp dụng không hạn. Nội dung thật lưu DB local, không đưa vào Git.

Các đoạn dưới là baseline trước điều chỉnh trên.

- Status: Accepted cho lựa chọn vị trí/JD và thu gọn form theo yêu cầu 23/10/2026.
- Nguồn JD: người dùng chỉ định các JD hiện có trong Tài liệu.

Các JD hiện là liên kết Lark, không phải văn bản đã nhập ERP. Dropdown dùng tài liệu category JD MRECOM, scope company, chưa lưu trữ, có URL HTTPS và nằm trong ACL tài liệu. Chọn vị trí gắn UUID tài liệu và lưu URL vào yêu cầu; backend lấy tiêu đề/URL từ nguồn, không tin URL client. Không tự soạn mô tả/quyền lợi/lương hoặc sao chép nội dung Lark chưa đọc.

Leader chỉ nhập vị trí, số lượng, hạn tuyển, lý do ngắn; Team duy nhất tự chọn. Kế hoạch và nội dung bổ sung thu gọn. JD liên kết thay các ô mô tả/yêu cầu/quyền lợi/địa điểm/hình thức bắt buộc khi gửi, vẫn cần hạn tuyển và lý do. Luồng cũ không gắn JD giữ validation cũ. Luồng gửi/duyệt và scope Team giữ nguyên; không tự xuất bản. HR phải kiểm tra nội dung và khả năng mở link trước khi duyệt; trang tuyển hiển thị link JD gốc. Không bảo đảm quyền đọc Lark cho ứng viên, không tự thay sharing Lark.

Migration bổ sung nullable FK và URL snapshot, không sửa yêu cầu đã có. Đổi link tài liệu không âm thầm đổi URL yêu cầu đã lưu. Chặn gửi/duyệt JD bị lưu trữ hoặc đổi phạm vi; public không trả link khi tài liệu đã chuyển riêng tư/lưu trữ. Backup trước migration; rollback giữ cột và dữ liệu.
