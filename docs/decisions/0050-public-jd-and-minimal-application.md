# ADR-0050: Tin công khai là JD và form Họ tên + CV

- Status: `Accepted`
- Date: `2026-10-23`
- Deciders: Người sở hữu sản phẩm, xác nhận JD trong Tài liệu chính là JD gửi ứng viên và yêu cầu tin công khai bằng JD + box ứng tuyển Họ tên/CV.
- Supplements: ADR-0017 và ADR-0042 (JD từ Tài liệu).

## Quyết định

**Cập nhật 26/10/2026:** với tin có snapshot đã được áp dụng, [ADR-0053](0053-static-jd-on-erp-careers.md) thay khung Lark bằng JD tĩnh ngay tại link ERP. Tin chưa có snapshot và xem trước nội bộ vẫn giữ hành vi dưới đây. Không thay nội dung HR hoặc API nhận CV.

**Điều chỉnh tiếp theo cùng ngày theo phản hồi trực tiếp:** phải giữ cả ảnh bìa, logo, bảng, màu chữ và layout HR đã trang trí. Vì vậy tin gắn JD dùng chính tài liệu Lark gốc trong khung xem, không dựng lại từ text hoặc chuyển thành hai cột của ERP. URL JD vẫn là URL đã gắn vào tin được duyệt. Nội dung và layout hiện hành do HR quản lý trên tài liệu gốc; đây là thay đổi so với hành vi chỉ hiển thị snapshot text ở bản triển khai trước. Snapshot text giữ nguyên để tương thích/truy vết nội bộ, không tự ghi đè và không dùng làm bản trình bày thay thế. Tin cũ không gắn JD vẫn đọc nội dung đã xuất bản theo cấu trúc hiện có.

Trang chi tiết chỉ có thanh điều hướng gọn, JD gốc và form ứng tuyển phía dưới. Nút Ứng tuyển đi thẳng tới form; Mở JD gốc luôn có để xem riêng khi trình duyệt/nguồn không hiển thị khung xem. Không đổi quyền chia sẻ Lark hoặc đăng nhập hộ ứng viên. Lark tạm lỗi không chặn form ERP.

Tạo tin và xem trước cũng dùng nguồn JD gốc: không bắt buộc bản sao text trong RecruitmentJDContent. Link JD hợp lệ, trong quyền tài liệu và được HR/CEO duyệt là đủ; không tạo tin công khai trước duyệt. Tin JD không hạn được nhận diện bằng JD Document và URL, không phụ thuộc description đã copy. Luồng legacy không gắn JD giữ validation nội dung/hạn cũ.

Form công khai chỉ thu Họ tên và một CV PDF/DOC/DOCX tối đa 10 MB. Bỏ Email, Điện thoại và Giới thiệu khỏi giao diện, bỏ điều kiện bắt buộc một kênh liên hệ ở server. Các trường tùy chọn cũ vẫn được API chấp nhận để tương thích; hồ sơ mới không nhập liên hệ thì lưu rỗng, không suy hoặc trích xuất từ CV. HR đọc CV để xử lý trong pipeline hiện hành.

Giữ ô đồng ý xử lý hồ sơ, timestamp consent, throttle, validation CV, private storage, ACL tải CV, thông báo nội bộ và retention hiện hành. Không tự xuất bản tin, gửi thử hồ sơ giả vào dữ liệu đang dùng hoặc thay quyền HR/Leader.

## Triển khai và kiểm chứng

**Bản thử tiếp theo:** người sở hữu sản phẩm yêu cầu thử một JD HTML/CSS tĩnh và đo tốc độ/dung lượng, theo [ADR-0052](0052-local-static-jd-trial.md). Bản thử local có URL riêng, không thay toàn bộ cơ chế khung Lark trong ADR này.

Không migration hoặc chuyển dữ liệu. Public DTO giữ `jd_content` tương thích và thêm `jd_view_url` chỉ cho URL HTTPS `/docx/…` thuộc Lark, không userinfo/cổng tùy ý; loại query/fragment. Chỉ xuất URL nếu tài liệu vẫn company/chưa lưu trữ. Khung cross-origin sandbox không cho điều hướng trang cha, không gửi referrer hoặc dữ liệu ứng viên sang Lark. CV chỉ POST tới ERP. Không trả Document UUID, nội dung nội bộ hoặc đường dẫn lưu CV. Kiểm thử gửi chỉ Họ tên/CV/consent, dữ liệu thiếu hoặc file không hợp lệ, tin hết hạn/đóng, scope CV và không lộ Candidate UUID. Kiểm desktop/mobile, tài liệu gốc thật không đăng nhập, liên kết mở riêng và lỗi/thành công. Giữ image trước cập nhật để quay lui code.
