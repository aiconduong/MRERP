# Áp dụng JD tĩnh trên ERP 4173 — QA 26/10/2026

Theo [ADR-0053](../../decisions/0053-static-jd-on-erp-careers.md) và [runbook](../../operations/static-careers-local.md), tin Leader Truyền thông đã chuyển sang JD tĩnh ngay tại link ERP hiện hành. Không đổi nội dung/layout HR, slug, API nhận CV, database hoặc trạng thái tin. Tin chưa được cài snapshot không tự chuyển.

## Chức năng và bảo vệ dữ liệu

- Sáu Node tests server đạt: HTML/assets/HEAD hợp lệ, no-store/CSP/redaction; tin đóng/forbidden/nguồn ẩn hoặc thay đổi/wrong slug đều chặn; API lỗi/invalid JSON/mất kết nối trả 503; không chuyển cookie/Authorization; whitelist/traversal/method; checksum/registry hỏng không khởi động.
- Năm Playwright flows đạt bằng dữ liệu/API giả: đường link từ danh sách và reload canonical, desktop/mobile, form tối giản multipart, validation/thử lại giữ input/thành công, tin đóng/nguồn ẩn/API lỗi, không request ngoài origin. Không gửi CV giả vào DB thật.
- TypeScript và build image frontend đạt; cảnh báo bundle ERP >500 KB hiện hữu, trang JD tĩnh không tải bundle đó. Middleware và test lint đạt.
- QA container riêng kiểm canonical và bốn asset 200; `assets/index.html`, `assets/registry.json` 404; `/@fs/run/recruitment-static/...` 403 và không trả nội dung. Trang nội bộ `/` vẫn trả app hiện hành.
- Trên 4173 thực tế, kiểm mở từ danh sách → đúng JD tĩnh, nút Ứng tuyển → box Họ tên/CV/consent, quay về danh sách và mở lại. Desktop và mobile 390 px không tràn ngang. CSS/ảnh/JS giữ checksum từ bản thử; text JD khớp toàn bộ sau chuẩn hóa khoảng trắng. API public opening trước/sau giữ cùng body hash.
- Không migration/seed/reset/account change. Chỉ thay image frontend từ image đang chạy và thêm mount read-only snapshot. Image trước giữ để rollback.

## So sánh hiệu năng

Chromium headless, cùng máy và viewport 1280×900, context mới/cache tắt. Baseline ba lượt đo trước cập nhật; sau cập nhật ba lượt ở **chính URL 4173**, lấy trung vị. Mốc sẵn sàng gồm JD, hai ảnh hiển thị, form đã kiểm tin và hai frame vẽ; không gửi CV. Request/dung lượng được tính tới mốc này, không phải tổng request nền Lark vô hạn sau đó.

| Chỉ số | Trước: ERP + Lark | Sau: JD tĩnh trên 4173 |
|---|---:|---:|
| Sẵn sàng | 6.533 ms | **217 ms** |
| Khoảng ba lượt | 6.525–6.547 ms | 213–774 ms |
| Byte đã tải tại trình duyệt | 24.793.663 | **314.828** |
| Request trình duyệt | 412 | **6** |
| Request JavaScript | 298 | **1** |
| Byte từ Lark/nguồn ngoài | 18.278.455 | **0** |

Thời gian trung vị giảm khoảng 30 lần; dung lượng trình duyệt giảm khoảng 98,7%. File trang trên đĩa là 298.536 byte; số mạng lớn hơn vì gồm GET public opening và HTTP headers. Các GET kiểm tra nội bộ web server → ERP không nằm trong số request trình duyệt.

Sau cập nhật, mô phỏng 10 Mbps, latency 80 ms (ba context mới) có trung vị sẵn sàng **546 ms**, khoảng 532–547 ms. Đây là mô phỏng Chromium và số local, không phải đo VPS/Internet hay SLA. Lượt local đầu tiên 774 ms được giữ trong mẫu, không loại bỏ để làm đẹp kết quả. Chưa đo load nhiều người/INP hoặc thay đổi production topology.

Raw baseline, measurements, image metadata, ảnh desktop/mobile và receipt ở `tmp/static-careers-20261026/` (không Git). Bản cài source/registry thật ở `config-private/recruitment-static/` (không Git). Không dùng bản thử 4197 làm số “sau” trong bảng trên.
