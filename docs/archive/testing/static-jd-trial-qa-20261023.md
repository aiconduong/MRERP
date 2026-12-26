# Bản thử JD tĩnh local — 23/10/2026

Phạm vi được duyệt ở [ADR-0052](../../decisions/0052-local-static-jd-trial.md). Đây là một bản thử, chưa chuyển các JD khác hoặc thay quy trình xuất bản.

## Kết quả

- Trang local: `http://127.0.0.1:4197/`. Đọc được đầy đủ JD Leader Truyền thông, có ảnh bìa/logo, hai bảng, năm tiêu đề và sáu khung màu của HR; giữ chữ đậm/nghiêng và link liên hệ.
- Đối chiếu text HTML copy với phần JD đã làm sạch khớp toàn bộ sau chuẩn hóa khoảng trắng. Không diễn đạt lại nội dung. Chỉ bỏ metadata cộng tác và mã chạy nguồn.
- Desktop 1280/1440 và mobile 390 px không tràn ngang; form Họ tên/CV/consent dùng API ứng tuyển hiện hành. Form tự khóa nếu GET tin trả 404; POST vẫn do server quyết định.
- Không request Lark, CDN hoặc font ngoài. Sáu request tải mới: HTML, CSS, JS, hai ảnh và một GET public opening. Không tải bundle React/ERP.

## Dung lượng

| Thành phần | Byte |
|---|---:|
| HTML | 14.682 |
| CSS | 3.819 |
| JavaScript form | 3.446 |
| Ảnh bìa WebP | 269.408 |
| Logo WebP | 6.998 |
| Tổng file trang | **298.353** |

Ảnh bìa nguồn 5.374.991 byte được giảm chiều rộng còn 1.600 px, WebP quality 86; giảm khoảng 95% byte ảnh bìa. Chỉ lưu một bản trang, không nhân bản theo lượt xem. Tổng trên không gồm CV ứng viên hoặc overhead môi trường Docker; các layer ứng dụng hiện hành dùng chung. Lượt tải trình duyệt đo 299.197 byte gồm HTTP/API và nén do preview server, khác dung lượng file trên đĩa.

## Tốc độ

Chromium headless, viewport 1280×900, mỗi điều kiện năm context mới, tắt cache bằng CDP. Mốc “sẵn sàng” gồm tải HTML/CSS/JS/ảnh, kiểm tin còn nhận hồ sơ, ảnh giải mã được và hai frame vẽ. Không thao tác gửi CV. Số trong bảng là trung vị của lượt đo sau thay đổi cuối cùng.

| Điều kiện | HTML TTFB | Load event | Sẵn sàng đọc/ứng tuyển |
|---|---:|---:|---:|
| Local, không bóp mạng | 4 ms | 69 ms | **157 ms** |
| Mô phỏng 10 Mbps, latency 80 ms | — | 463 ms | **529 ms** |

Khoảng sẵn sàng local 147–236 ms; mô phỏng 517–550 ms. Số mô phỏng là kết quả Network.emulateNetworkConditions của Chromium; không phải đo Internet/VPS thực hoặc cam kết SLA. TTFB local không đại diện kết nối ứng viên tới VPS. Không đo/công bố tỷ lệ nhanh hơn Lark vì không có phép đo so sánh tương đương.

## Kiểm thử và lưu bằng chứng

- `python -m unittest discover -s scripts -p test_static_jd_trial.py`: 3 tests đạt; giữ text/khung màu, col ratio responsive, bỏ script/event/URL ảnh nguồn/metadata, từ chối ảnh chưa ánh xạ.
- `e2e/careers-static.spec.ts`: 3 flows đạt; multipart chỉ Họ tên/CV/consent, lỗi CV/thử lại giữ dữ liệu, trạng thái đóng/lỗi mạng, desktop/mobile, không request ngoài origin. API đều giả lập, không gửi CV thử vào DB đang dùng.
- Không thay backend, schema, credential hoặc dữ liệu tuyển dụng; không cần migration. Bản 4173 hiện hành giữ độc lập.
- Ảnh, clipboard và log phép đo thật ở `tmp/jd-static-trial/` (bỏ qua Git), đầu ra riêng ở `apps/mrerp/frontend/public/jd-static-trial/` (bỏ qua Git).
- Bản thử chạy container `mrerp-jd-static-trial-20261023`, port chỉ bind `127.0.0.1:4197`. Vite preview phục vụ file tĩnh, proxy duy nhất `/api/v1/public/recruitment/openings/` tới backend local. Không chọn topology production mới.

Tắt bản thử bằng `docker stop mrerp-jd-static-trial-20261023`; bật lại bằng `docker start mrerp-jd-static-trial-20261023`. Không ảnh hưởng container ERP. Template ở `apps/mrerp/frontend/jd-static/`, công cụ build ở `scripts/build_static_jd_trial.py`; nguồn thật và build context/container recipe nằm trong `tmp/jd-static-trial/preview/`. Công cụ nhận clipboard HTML, ảnh bìa/logo và slug tin đang công khai; không tự fetch nguồn hoặc thay quyền chia sẻ.

Khi HR sửa JD trên Lark, bản tĩnh này cần copy/xuất lại. Chưa có luồng HR tự cập nhật hoặc cơ chế dọn phiên bản production.
