# Webcake — landing sách thử, 06/11/2026

Phạm vi: trang thử bên ngoài Webcake; không đổi source of truth sản phẩm hoặc trạng thái nghiệm thu CRM. Đối chiếu [vận hành Webcake](../../operations/webcake-test.md) và [ADR-0068](../../decisions/0068-webcake-employee-connections.md).

Trang đã cập nhật: [preview sách thử](https://www.webcake.me/preview/a6605d11-3e17-4887-a620-ef219ded72fa). Layout mới dùng nền kem, màu xanh, typography và bìa sách minh họa, thay các phần quần áo đang hiển thị. Giữ popup và luồng sự kiện gốc của Webcake; CSS thu gọn form trên mobile. Không đổi `DESIGN` toàn cục hoặc link quảng cáo thật.

Ba lựa chọn nguồn:

| Lựa chọn | Tiền hàng | Phí ship | Tiền tệ |
|---|---:|---:|---|
| SALADS AND COLD DISHES | 699 | 80 | PHP |
| JUICE – GREEN JUICE FOR GOLDEN HEALTH | 699 | 80 | PHP |
| Combo hai sách trên | 1199 | 0 | PHP |

Nhãn combo nguồn: `Buy Combo 2 Books "SALADS AND COLD DISHES" + "JUICE – GREEN JUICE FOR GOLDEN HEALTH" = 1199 PHP + Freeship`.

Kiểm tra chuẩn hóa trên backend đang chạy cho cả ba lựa chọn trả đúng sản phẩm, tiền hàng, ship và PHP; lý do chờ rỗng. Parser tựa sách trong dấu ngoặc kép hiện có xử lý được nhãn combo; không cần sửa code hoặc cấu hình server. Quy đổi Thống kê hiện có vẫn là 404,1 VND/PHP theo nguồn tham chiếu trong runbook, không phải tỷ giá mới.

Bằng chứng local: `tmp/webcake-books-test.html`; ảnh desktop, mobile và form mobile tại `.impeccable/review/books-test/desktop.png`, `.impeccable/review/books-test/mobile.png`, `.impeccable/review/books-test/form-mobile.png`.

Không đặt đơn mới hoặc sửa receipt đang chờ trong đợt này. Kiểm tra giao diện và chuẩn hóa không phải bằng chứng kiểm thử webhook đầu cuối mới; không nâng trạng thái nghiệm thu POST thật.

Kiểm tra cuối: form có overflow-y:auto; tại 390x600, vùng form cao 540px và nội dung 621px cuộn được; scrollWidth bằng viewport 390px. Reviewer xác nhận các lỗi được nêu đã giải quyết. Không thay đổi mapping hoặc trạng thái đơn cũ.
