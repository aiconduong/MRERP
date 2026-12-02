# Khảo sát gắn API Webcake hàng loạt — 25/11/2026

Phạm vi: Bước 0 của kế hoạch "công cụ điền API cho nhiều trang". Chỉ đọc mã giao diện công khai của Webcake (`https://webcake.io/assets/*.js`, bản `main.01144191.js`). Chưa gọi API Webcake, chưa ghi gì, chưa dùng phiên đăng nhập nào.

## Kết quả

- Địa chỉ gốc API: `https://api.webcake.io/api/v1/`.
- Header mà giao diện gửi kèm mỗi lệnh:
  - `Authorization: Bearer <phiên>`;
  - `x-org-id` (workspace);
  - khi có: `x-team-id`, `x-session-id`.
- **Gắn một cấu hình vào một trang** (màn Trang → Kết nối, nút Thêm):
  - Lệnh: `POST pages/page/{page_id}/partner_service/select_partner_service`.
  - Thân lệnh mặc định của giao diện: `{is_botcake_connect:false, partner_service_id:<id cấu hình>, target_form_id:"all", target_form_name:"", trigger_type:"form_submitted"}`.
  - `trigger_type:"form_submitted"` tương ứng "Hoàn thành form"; `target_form_id:"all"` tương ứng "Tất cả form".
  - Mỗi trang chỉ cần **một** lệnh POST mang **một** ID cấu hình. Lệnh này đi qua API trang, không qua trình soạn thảo, nên mã giao diện cho thấy nó không xuất bản lại trang. Điều này chưa kiểm trên tài khoản thật.
- **Gỡ:** `POST pages/page/{page_id}/partner_service/delete_page_partner_service` với `{ids:[page_partner_service.id]}`.
- **Đọc các kết nối của một trang:** `GET pages/partner_service/all?page_id=…` (giao diện dùng lệnh này để vẽ bảng kết nối). Mỗi dòng có `partner_service` và `page_partner_service` (`trigger_type`, `target_form_id`).
- **Danh sách cấu hình đã lưu** (Tích hợp → Cấu hình form): `GET pages/partner_service/all`. Tài khoản liên kết: `GET pages/partner_service/partners/all`.
- Mỗi lần thêm, giao diện chỉ gắn một trang. Không có lệnh gắn nhiều trang trong mã giao diện.
- Có nhóm lệnh `external`: `api_keys/request`, `api_keys/all`, và `oauth/token` dùng header `x-landing-refresh-token`. Có thể Webcake có khóa API hoặc refresh token chính thức. **Chưa kiểm** khóa đó gọi được những lệnh nào.

## Còn phải kiểm, cần phiên của người quản trị, chỉ đọc

1. `GET pages/partner_service/all` → lấy `partner_service_id` của "CRM - Trend Ads".
2. `GET pages/partner_service/all?page_id=<trang cutting board>` → mẫu chuẩn của một trang đã gắn tay.
3. Lệnh liệt kê trang của workspace: số trang thấy được, phân trang, có người tạo hoặc thư mục không.
4. Khóa `external` có gọi được các lệnh trên không. Nếu được thì không cần dùng phiên đăng nhập.

## Rủi ro đã thấy

- Lệnh chưa được Webcake công bố, nên Webcake có thể đổi mà không báo trước. Công cụ phải tự dừng khi gặp lỗi lạ.
- Nếu một trang đã gắn cấu hình đó mà công cụ gửi `select_partner_service` lần nữa, chưa biết Webcake tạo bản trùng hay báo lỗi. Công cụ phải đọc trước, chỉ gắn trang chưa có.
- Chưa biết Webcake giới hạn tốc độ thế nào. Phải đo khi chạy thử.

## Kiểm chỉ đọc trên Webcake thật — 26/11/2026

Tài khoản chỉ đọc của người dùng, workspace 144218. Chỉ gửi lệnh GET, không ghi gì.

- `GET pages/all`: đọc được 19 trang (`total_entries` 19) trong 0,4 giây. Dòng trang **không có** `creator`, chỉ có `email` của chủ trang, `owner_id`, `total_submissions`.
- `GET pages/partner_service/all`: 4 cấu hình (CRM Trend Ads, CRM EDU VPS TEST, CRM EDU ADS SHARED TEST, CRM - LINHTX - Test).
- `GET pages/partner_service/all?page_id=…`: mỗi dòng **chính là cấu hình** (`id`, `name`) và có `page_partner_service` lồng bên trong (`id`, `partner_service_id`, `trigger_type`, `target_form_id`). Mẫu đoán từ mã giao diện là `{partner_service, page_partner_service}`, nên sai.
- Hậu quả nếu dùng bản cũ: tool không nhận ra trang đã gắn. Gắn thử sẽ ghi được nhưng khi đọc lại thì báo lỗi, và không gỡ được. Đã sửa `core.js` (`pageIntegrations` đọc `page_partner_service.partner_service_id` hoặc `id`; `pageView` dùng `email` khi không có `creator`) và thêm test theo đúng mẫu thật.
- Sau khi sửa, kết quả trên 19 trang với cấu hình "CRM EDU VPS TEST": 3 trang *Sẽ gắn*, 1 trang *Đã có*, 15 trang *Bỏ qua* (đang gửi về cấu hình CRM khác).
- Tốc độ đọc kết nối: khoảng 0,24 giây mỗi trang. Ước tính cho 3.000 trang: xem trước khoảng 6–7 phút, gắn khoảng 30 phút, nếu Webcake không báo 429.
- **Chưa kiểm:** lệnh ghi `select_partner_service` / `delete_page_partner_service`, và giới hạn tốc độ thật.

## Thử thật cửa sổ "Gán API" — 27/11/2026

Người dùng nhờ tự thử ("tôi muốn bạn tự thử"). Đoạn mã của cửa sổ (`app.js`, `api.js`, `core.js`) được chạy trong một iframe ngay trên webcake.io, dùng phiên đã đăng nhập trong trình duyệt của app.

- **Tài khoản:** phamthaihunghl1512, chủ cả 19 trang của workspace thử 144218.
- **Cấu hình thử:** "CRM - LINHTX - Test". Không dùng "CRM Trend Ads" vì đó là cấu hình đang chạy thật.
- **Kiểm tra (chỉ đọc), lọc trang có chữ "TEST":** 3 trang, gồm 1 sẽ gán, 2 đã có, 0 bỏ qua. Bước này không ghi gì.
- **Gán 1 trang:** gán vào "TESTLADIPAGE" (0 đơn, chưa có kết nối).
  - Cửa sổ báo "Gán xong 1 trang".
  - Một lệnh đọc riêng xác nhận trang có đúng "CRM - LINHTX - Test", điều kiện "form_submitted / all".
- **Gỡ:** cửa sổ báo "Đã gỡ". TESTLADIPAGE về 0 kết nối. Hai trang TEST còn lại giữ nguyên 3 và 1 kết nối như trước.
- **Chưa thử:**
  - phần vỏ tiện ích Chrome (`bg.js`, `launcher.js`, cách đọc cookie bằng `chrome.cookies`);
  - chạy hàng loạt trên nhiều trang thật;
  - tài khoản Leader Trend.
