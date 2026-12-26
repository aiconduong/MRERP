# Thư viện JD tĩnh — QA 26/10/2026

Theo [ADR-0054](../../decisions/0054-static-jd-catalog-for-new-openings.md) và [runbook](../../operations/static-careers-local.md), 26 JD company đang hoạt động đã có template tĩnh. Hai tin công khai hiện có dùng đúng template theo nguồn; không tạo hoặc duyệt thêm tin từ thư viện.

## Nội dung và giao diện

Đối chiếu source token của clipboard rich/HTML với URL tài liệu, text rich/plain và toàn bộ text trước/sau sanitize cho cả 26 JD. Giữ ảnh bìa, crop, căn lề tiêu đề, logo, bảng, khung màu và nội dung HR. Tổng 52 bảng; số bảng mỗi tài liệu theo nguồn, không ép về cùng mẫu. Bản Leader Truyền thông giữ layout đã được áp dụng trước đó.

Kiểm 26 trang bằng browser test với API giả và dữ liệu thật ngoài Git: desktop 1280px/mobile 390px không tràn ngang; đủ hai ảnh đã giải mã, toàn văn khớp, đúng slug form và không iframe/request ngoài origin. Kiểm ảnh đại diện CTV, Kế toán viên và hai tin đang chạy. Box giữ Họ tên/CV/consent; trang xem trước chỉ hiện JD, không có form/script ứng tuyển.

## Kiểm thử chức năng và quyền

- 22 backend tests liên quan đạt trên cả SQLite và PostgreSQL tách biệt, gồm bảy test mới cho preview/catalog. Kiểm account/employment hợp lệ, capability tuyển dụng, scope/quyền Documents, response chỉ bốn field metadata, tài khoản khóa/nghỉ việc và path/checksum lỗi. Kiểm submit dùng catalog text, HR duyệt mới tạo tin, thiếu template rollback submit/approve, lưu trữ JD chặn public. Luồng nhận CV chỉ khóa Opening/Team/HiringRequest, tránh khóa phía nullable của join JD trên PostgreSQL.
- Chín Node tests đạt: slug mới tự chọn template theo nguồn, tương thích tin legacy, preview/từng asset dùng đúng phiên người xem, public không chuyển Cookie/Authorization; tin đóng/ẩn nguồn/API lỗi fail-closed, CSP/no-store/whitelist/traversal/checksum.
- Chín Playwright flows bằng API/session giả đạt: form lỗi/thử lại/thành công và multipart tối giản; static canonical/reload/desktop/mobile; slug mới tự render; nguồn ẩn/tin đóng/API lỗi; editor preview cùng origin không script, không iframe Lark.
- TypeScript/Vite build hai image overlay đạt. Schema generation/validation không lỗi; sáu cảnh báo enum lịch nghỉ hiện hữu. ERP bundle >500 KB là cảnh báo có sẵn, trang JD tĩnh không tải bundle đó.
- Trên 4173 thật: API và helper xác nhận 26/26 nguồn sẵn sàng, chế độ yêu cầu template đã bật. Hai tin public tải thành công cùng form; preview anonymous và asset đều trả 403. Không gửi CV hoặc tạo tin giả trên DB đang dùng.

## Phát hành và dữ liệu

Sao lưu toàn root v1 và kiểm checksum, giữ tag image trước. Deploy chỉ backend/frontend bằng overlay trên đúng image đang chạy; mount catalog read-only, không migrate/seed/reset DB hoặc đổi worker/beat. Hash toàn bộ HiringRequest (2), JobOpening (2), Candidate (0), Application (0), CandidateAttachment (0) và 26 JD giống nhau trước/sau. Catalog có 26 template, tổng 8.401.780 byte gồm bản tin cũ và plaintext tương thích, ngoài Git/public.

Đây là bản xuất có chủ đích: tin mới dùng một trong 26 JD tự chọn template sau duyệt; JD nguồn mới hoặc sửa layout cần xuất lại và restart, chưa tự đồng bộ Lark. Chưa triển khai VPS/Internet hoặc thay thế nghiệm thu của người sở hữu sản phẩm.

## Phép đo sau rollout trên 4173

Chromium headless, viewport 1280×900, ba context mới mỗi tin, cache tắt, không throttle. Mốc sẵn sàng gồm JD, hai ảnh, form kiểm tin xong và hai frame vẽ; không gửi CV. Dung lượng/request là tại trình duyệt, chưa gồm GET nội bộ web server → backend.

| Tin | Sẵn sàng trung vị | Khoảng ba lượt | Byte tải | Request |
|---|---:|---:|---:|---:|
| Kế toán viên | 211 ms | 193–222 ms | 263.291 | 6 |
| Leader Truyền thông | 185 ms | 181–217 ms | 314.936 | 6 |

Không có request Lark hoặc nguồn ngoài ở cả hai tin. Đây là số local, chưa phải phép đo mạng/VPS hoặc tải nhiều người. [Baseline trước/sau một JD](static-careers-qa-20261026.md) giữ báo cáo riêng, không trộn hai lần đo.

Raw capture, catalog, ảnh, test receipt và measurements ở `tmp/jd-catalog-20261026/`; backup tại `backups/jd-catalog-20261026/`; dữ liệu triển khai tại `config-private/recruitment-static/`. Các đường dẫn này bị Git bỏ qua, không đưa nội dung HR thật/URL ảnh có token vào fixture hoặc tài liệu công khai.
