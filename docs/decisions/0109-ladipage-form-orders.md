# ADR-0109: Đơn form LadiPage vào CRM như Webcake, nằm trong Doanh số

- Status: `Accepted`
- Date: `2026-11-27`
- Deciders: Người dùng, 26–27/11/2026:
  - "các team hiện tại đang dùng cả webcake lẫn ladipage";
  - "ladipage phải nằm trong doanh số giống với webcake cho tất cả các team";
  - duyệt giao diện và kế hoạch ("Duyệt, làm tiếp").
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0094](0094-ads-units-by-platform.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0105](0105-webcake-delivery-rejection-log.md), [ADR-0108](0108-every-team-same-automation.md)
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Các Team dùng cả LadiPage, nhưng luồng nhận đơn của CRM chỉ hiểu dạng đơn Webcake. Đơn LadiPage không có số đơn, không có mã page, và không có API để đọc lại đơn sót. Tài liệu chính thức: [Lưu data về API](https://help.ladipage.vn/luu-data-ve-api).

## Decision

### 1. Cùng URL, cùng khóa Team
- LadiPage gửi đơn (Tích hợp → Tài khoản liên kết → API, POST) tới **đúng URL nhận đơn của Webcake**, với header `Authorization: Bearer <khóa Team>`. Gateway, buffer và Caddy không đổi.
- CRM nhận ra đơn LadiPage khi đơn có `ladi_form_id`, hoặc có cả `link` lẫn `message_time`, và không có `display_id`. Đơn Webcake không bao giờ bị hiểu nhầm thành đơn LadiPage.
- Nhận cả JSON lẫn `application/x-www-form-urlencoded`.
- Không có khóa Team, hoặc cấu hình không phải khóa Team, thì đơn bị từ chối (`ladipage_requires_team_key`).

### 2. Chuyển thành đơn dạng Webcake (`crm_domain/ladipage.py`)
- **Số đơn:** 19 chữ số, bắt đầu bằng 9, tính cố định từ `ladi_form_id` + page + SĐT + `message_time`.
  - LadiPage gửi lại cùng một lần gửi form thì vẫn ra đúng số cũ, nên không bị tính hai lần.
  - Phần tính số khuyết của Webcake (ADR-0105) chỉ xét số 1–18 chữ số, nên không bao giờ báo khuyết nhầm do đơn LadiPage.
- **Page:** mã UUID cố định lấy từ tên miền và đường dẫn của `link`, bỏ phần query, nên link có UTM vẫn là cùng một page. Page mới tự vào khóa Team và được đánh dấu `source_platform: ladipage`.
- **Giờ đặt:** đọc từ `message_time` (ISO, `dd/mm/yyyy HH:MM:SS`, epoch…), coi là giờ Việt Nam. Đọc không được thì lấy giờ CRM nhận.
- **Khách:** họ tên lấy từ `full_name` hoặc `name`, SĐT từ `phone_number` hoặc `phone`. Các ô thông tin khách (địa chỉ, ghi chú, IP, dữ liệu theo dõi) không bao giờ được đọc như mã Ads.
- **Mọi ô còn lại** đi vào chỗ CRM đọc mã Ads và lựa chọn mua, rồi theo đúng luật hiện có:
  - mã Ads quyết định người nhận đơn (ADR-0098);
  - chống trùng, blacklist, SĐT giả;
  - đọc giá theo cách chung cho mọi loại tiền, tỷ giá tháng (ADR-0108).
- **Loại tiền:** lấy từ ô `currency`. Không có thì lấy từ lựa chọn có giá, nếu chỉ có đúng một loại tiền.
- **Nền tảng FB hay GG:** đọc fbclid/gclid trong `link` (ADR-0094).

### 3. Nằm trong "Cấu hình kết nối → Doanh số" cho mọi Team
- Ô nguồn **LadiPage** đặt cạnh Webcake. API: `GET webcake/manage/ladipage/?team=&date=`.
  - Mỗi page có số đơn và doanh số của ngày, theo từng nhân sự.
  - Doanh số gồm tiền hàng và ship, đổi theo tỷ giá tháng của Team, rồi hiển thị 90% như Tổng hợp MKT.
  - Không trả tên hay SĐT khách.
  - Cùng quyền với trang page Webcake (`require_connections`, `require_team`).
- **Trạng thái page:**
  - "Đang nhận đơn": có đơn trong 3 ngày qua;
  - "Im lặng 3 ngày": từng có đơn nhưng 3 ngày nay không có;
  - "Cần kiểm tra": còn đơn chờ hoặc kết nối đã tắt.
- Page LadiPage không lẫn vào cây và số đếm page của Webcake.
- Nút "Cách gắn LadiPage" hiện 5 bước. Nút "Lấy khóa Team" dùng chung hộp lấy khóa của Webcake.

## Consequences
- Leader làm giống Webcake:
  1. Tạo tài khoản liên kết API trên LadiPage.
  2. Dán URL và Header lấy từ "Lấy khóa Team".
  3. Tick "Gửi API qua LadiPage".
  4. Khớp tên ô: `name`, `phone`, `ads`, `product`. Có `product` thì CRM mới tự loại đơn lặp (cùng khách, cùng sản phẩm, cùng ngày).
  5. Gắn cấu hình vào form từng page rồi xuất bản lại page.
- **LadiPage không có API đọc lại đơn.** Vì vậy không có "Tự đọc đơn" hay "Lấy về CRM" như Webcake. Trạng thái "Im lặng 3 ngày" là cách phát hiện page bị quên gắn hoặc quên xuất bản lại.
- **Chưa làm:**
  - Giai đoạn 2: webhook đơn hàng LadiSales, cần một đơn mẫu thật trước.
  - Giai đoạn 3: nhập đơn bù từ file Excel sao lưu 7 ngày của LadiPage.

## Kiểm chứng
- `crm_domain/test_ladipage.py`:
  - đơn hợp lệ vào đúng người, sai hoặc thiếu khóa bị từ chối;
  - LadiPage gửi lại vẫn chỉ tính một lần; nhận cả dạng form;
  - link có UTM vẫn là một page; nhận đúng nền tảng FB/GG;
  - ô thông tin khách không bị đọc như mã Ads;
  - đơn LadiPage không tạo số khuyết của Webcake;
  - API ô LadiPage: số liệu theo page và theo người, quyền, không lộ dữ liệu khách, tách khỏi Webcake, trạng thái im lặng.
- `crm_domain/sim_ladipage.py`: mô phỏng 3 page, 12 lượt gửi, cả JSON lẫn form. Kết quả 8 đơn được ghi nhận, 4 lượt không thành tiền.
- `apps/mrerp/frontend/e2e/ladipage-sales.spec.ts`: ở 1440px và 375px, Team chưa có đơn.
