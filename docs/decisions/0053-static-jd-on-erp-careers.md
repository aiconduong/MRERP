# ADR-0053: Áp dụng JD tĩnh vào link tuyển dụng ERP local

- Status: `Accepted` cho local
- Date: `2026-10-26`
- Deciders: Người sở hữu sản phẩm yêu cầu áp dụng bản JD tĩnh vào tin trên ERP cổng 4173, giữ layout/box ứng tuyển và đo lại.
- Supplements: [ADR-0050](0050-public-jd-and-minimal-application.md), [ADR-0052](0052-local-static-jd-trial.md).

## Quyết định

Chuyển riêng JD đã thử và được yêu cầu áp dụng sang HTML/CSS/ảnh tĩnh tại chính `/careers/{slug}`. Không đổi slug, nội dung HR, form Họ tên/CV/consent, API ứng tuyển hoặc trạng thái tuyển dụng. Không tải React/ERP, HMR hoặc Lark khi mở trang tĩnh này. Các tin chưa có snapshot vẫn dùng luồng hiện hành; không tự tạo thêm snapshot hoặc tin mới.

Web server local kiểm tra API public opening của chính MRERP trước khi trả HTML **và mỗi asset**. Không gửi cookie, token hoặc dùng tài khoản quản trị. API phải trả thành công, đúng slug và URL JD đã gắn snapshot; nguồn không còn company/chưa lưu trữ thì `jd_url` không khớp và bị từ chối. Tin đóng/hết hạn/mất điều kiện trả 404; API lỗi hoặc mất kết nối trả 503, không dùng snapshot cũ để bỏ qua kiểm tra và không fallback Lark. POST CV vẫn do backend kiểm tra lại toàn bộ điều kiện hiện hành. Không cache kết quả quyền/trạng thái tin.

Snapshot và registry checksum đặt ngoài public/frontend source, ở root riêng bị Git bỏ qua; chỉ bốn asset đã biết được phục vụ qua URL của tin. Không có route đọc registry, HTML gốc hoặc đường dẫn tùy ý; chặn truy cập trực tiếp qua Vite filesystem. Registry lỗi/checksum sai chặn khởi động cấu hình này. CSP chỉ tài nguyên/API cùng origin, chặn frame và không gửi referrer. Không gửi hoặc lưu thêm thông tin ứng viên trong snapshot.

MRERP giữ ownership Recruitment; web server chỉ dùng API public MRERP, không đọc database và không gọi product ngoài. Đây là routing của frontend local đang dùng Vite, không chọn web server/object storage/authentication/topology VPS production mới.

## Áp dụng và kiểm chứng

Không migration hoặc thay dữ liệu nghiệp vụ. Giữ image frontend trước cập nhật và bản snapshot đã thử để rollback. Đóng tin vẫn tác động tới cả trang/asset ngay ở lần tải tiếp theo, kiểm tra bằng API giả trong môi trường test, không đóng tin thật thay người dùng. CV thử chỉ gửi tới API giả.

Kiểm thử server gồm allowed/ẩn nguồn/đổi nguồn/đóng tin/API lỗi, asset whitelist, path traversal, cookie không chuyển tiếp và checksum. Kiểm tra giao diện desktop/mobile, form lỗi/thành công, đi từ danh sách vào cùng URL và reload trực tiếp. Đo ba lượt tải mới tại 4173 bằng cùng điều kiện baseline, báo rõ local và thời điểm JD/ảnh/form sẵn sàng.

Nội dung tĩnh vẫn cần xuất lại khi HR sửa JD nguồn. Phạm vi một tin ở ADR này được mở rộng bởi [ADR-0054](0054-static-jd-catalog-for-new-openings.md): chuẩn bị thư viện 26 JD và tự chọn template cho tin mới sau duyệt. Không tự public tài liệu hoặc mở luồng HR tự cập nhật nguồn.
