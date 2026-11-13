# ADR-0054: Thư viện JD tĩnh cho các tin tuyển mới

- Status: `Accepted` cho local
- Date: `2026-10-26`
- Deciders: Người sở hữu sản phẩm yêu cầu áp dụng bản tĩnh cho các JD còn lại, giữ layout HR/box ứng tuyển và để tin mới không nhúng Lark.
- Supplements: [ADR-0053](0053-static-jd-on-erp-careers.md).

## Quyết định

Chuẩn bị bản tĩnh của 26 JD company đang hoạt động trong thư mục tuyển dụng, bằng bản copy định dạng và ảnh của HR. Registry v2 có thư viện theo URL JD, độc lập với slug của từng tin; tin mới sau duyệt tự chọn đúng template qua `jd_url` của API public ERP. Giữ bản đã áp dụng của tin đầu tiên và hỗ trợ registry v1 khi chuyển tiếp. Không tạo hoặc duyệt thêm tin, không sửa JD nguồn trên Lark.

Luồng yêu cầu/duyệt vẫn thuộc Recruitment. Ở môi trường bật yêu cầu JD tĩnh, gửi duyệt và duyệt tin gắn JD phải có bản tĩnh hợp lệ; API kiểm tra ở server, không chỉ khóa nút. JD mới chưa được chuẩn bị hiển thị trạng thái ngắn và không tự fallback Lark. Tin legacy không gắn JD giữ quy tắc nội dung/hạn hiện hành. Bản plaintext tương thích cho yêu cầu tạo mới ưu tiên content của catalog; không ghi đè snapshot tin cũ hoặc đổi dữ liệu Documents.

Public API tiếp tục chỉ trả tin approved/published/open, Team hoạt động; tin gắn JD phải có tài liệu company/chưa lưu trữ và nguồn hợp lệ. Public page/asset kiểm lại API cho từng request, không dùng cookie quản trị. Không nhúng Lark trong public Careers hoặc xem trước form tạo tin.

## Xem trước nội bộ

Thêm API metadata JD preview yêu cầu account/employment hợp lệ, capability tạo yêu cầu tuyển và quyền xem JD đó trong Documents. Chỉ trả UUID/title/URL nguồn/trạng thái sẵn sàng, không storage path/Candidate/CV. Trang preview tĩnh dùng API này qua phiên người đang xem; chỉ chuyển cookie tới API MRERP cùng cấu hình, không dùng tài khoản service/CEO hoặc đưa token vào URL. Trang và từng asset kiểm quyền; iframe cùng origin chỉ dành cho preview. Preview không có form gửi CV hoặc script ứng tuyển. Public page vẫn có box Họ tên/CV/consent và POST vào API hiện hành.

## Dữ liệu và vận hành

Catalog/checksum/ảnh vẫn là deployment data riêng của MRERP Recruitment, ngoài Git/public. Backend và web server đọc cùng root read-only; không đọc chéo database/product. Không có database migration, credential mới, IdP hay service authentication mới. Chuẩn bị và kiểm tra catalog tại staging; sao lưu registry/thư viện/image trước khi chuyển v2, giữ đường rollback cả data/image.

Đây là bản sao được xuất có chủ đích; không tự lấy Lark mỗi lượt xem hoặc tự đồng bộ sửa đổi nguồn. Thêm/sửa JD nguồn cần xuất lại catalog rồi restart thành phần đọc catalog. JD chưa có template không thể trở thành một tin JD mới dùng iframe. Không xây trình soạn JD hoặc dịch vụ đồng bộ Lark trong đợt này.

## Kiểm chứng

Đối chiếu đủ text và cấu trúc bảng/ảnh/khung màu cho cả 26; kiểm desktop/mobile và không request Lark. Kiểm tin mới bằng fixture sau duyệt tự dùng template đúng nguồn, không cài riêng theo slug, giữ box và API nhận CV. Kiểm preview allowed/thiếu capability/ngoài scope/field redaction/tài khoản khóa hoặc nghỉ việc; kiểm asset và API lỗi fail-closed. Không gửi CV hoặc tạo tin giả vào DB đang dùng.
